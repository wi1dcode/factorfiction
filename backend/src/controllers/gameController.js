const config         = require('../config')
const roomService    = require('../services/roomService')
const playerService  = require('../services/playerService')
const storyService   = require('../services/storyService')
const voteService    = require('../services/voteService')
const roundService   = require('../services/roundService')
const reactionService = require('../services/reactionService')
const { shuffle, generateRoomCode, formatPlayers } = require('../utils/helpers')
const { Errors } = require('../utils/errors')
const logger = require('../utils/logger')

// ─── Bonus constants ─────────────────────────────────────────────────────────
const POINTS_CORRECT   = 1   // base: guessed truth
const POINTS_FIRST     = 2   // "Detective of the Round" — first correct guesser
const POINTS_STREAK    = 1   // bonus: 3+ streak

// ─── helpers ─────────────────────────────────────────────────────────────────

function emitError(socket, err) {
  socket.emit('gameError', { message: err.message, code: err.code || 'ERROR' })
}

// Track "first correct guesser" per round (in-memory, resets each round)
const firstCorrectGuessers = new Map() // roomCode → nickname|null

// ─── createRoom ──────────────────────────────────────────────────────────────

async function createRoom(data, socket, io) {
  try {
    const { creator, intervalSec = config.game.defaultWriteSec, voteSec = config.game.defaultVoteSec } = data
    if (!creator?.trim()) return emitError(socket, Errors.INVALID_NICKNAME)

    const nick   = creator.trim()
    const code   = generateRoomCode()
    const roomId = await roomService.create({ code, creator: nick, intervalSec, voteSec })
    await playerService.add(roomId, nick, socket.id, data.avatarIdx ?? 0, 'player')

    socket.join(code)
    logger.game(`Room ${code} created by ${nick}`)

    socket.emit('roomCreated', {
      code, creator: nick, intervalSec, voteSec, status: 'waiting',
      players: [{ nickname: nick, avatarIdx: data.avatarIdx ?? 0, status: 'connected', role: 'player' }],
    })
  } catch (err) {
    logger.error('createRoom:', err)
    emitError(socket, { message: 'Ошибка при создании комнаты' })
  }
}

// ─── joinRoom ────────────────────────────────────────────────────────────────

async function joinRoom(data, socket, io) {
  try {
    const { roomCode, nickname, avatarIdx = 0, spectator = false } = data
    if (!nickname?.trim()) return emitError(socket, Errors.INVALID_NICKNAME)

    const room = await roomService.findByCode(roomCode)
    if (!room)                      return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (room.status === 'finished') return emitError(socket, Errors.ROOM_FINISHED)

    const nick     = nickname.trim()
    const existing = await playerService.findInRoom(room.id, nick)
    const role     = spectator ? 'spectator' : 'player'

    if (existing) {
      // Reconnect — preserve existing role
      await playerService.reconnect(room.id, nick, socket.id, avatarIdx)
    } else {
      // Spectators can join at any time during an active game
      if (!spectator && room.status !== 'waiting') return emitError(socket, Errors.GAME_ALREADY_STARTED)
      if (!spectator) {
        const count = await playerService.countAll(room.id)
        if (count >= config.game.maxPlayers) return emitError(socket, Errors.ROOM_FULL)
      }
      await playerService.add(room.id, nick, socket.id, avatarIdx, role)
    }

    socket.join(roomCode)

    const allPlayers     = await playerService.getAll(room.id)
    const pp             = formatPlayers(allPlayers)
    const reconnectState = await buildReconnectState(room, nick, existing?.role || role)
    const isSpectator    = existing?.role === 'spectator' || role === 'spectator'

    socket.emit('joinedRoom', {
      players: pp, creator: room.creator,
      intervalSec: room.interval_sec, voteSec: room.vote_sec,
      code: room.code, status: room.status,
      reconnectState, isSpectator,
    })

    io.to(roomCode).emit('playerJoined', { players: pp })
    logger.game(`${nick} joined room ${roomCode} as ${role}`)
  } catch (err) {
    logger.error('joinRoom:', err)
    emitError(socket, { message: 'Ошибка при входе в комнату' })
  }
}

async function buildReconnectState(room, nickname, role) {
  if (room.status === 'writing') {
    const elapsed   = await roomService.getWritingElapsed(room.id)
    const remaining = Math.max(0, room.interval_sec - elapsed)
    const submitted = role === 'spectator' ? false : await storyService.hasSubmitted(room.id, nickname)

    // Spectators see all submitted stories
    let spectatorStories = null
    if (role === 'spectator') {
      spectatorStories = await storyService.getAllForRoom(room.id)
    }

    return {
      stage: submitted ? 'waitingStories' : 'writing',
      intervalSec: room.interval_sec,
      timeLeft: remaining,
      spectatorStories,
    }
  }
  if (room.status === 'voting') {
    const order  = await roundService.getOrder(room.id)
    const author = order[room.current_round_index]
    if (!author) return null
    const stories = await storyService.getByAuthor(room.id, author)
    const votes   = await voteService.getForAuthor(room.id, author)

    // Spectators see which story is truth
    const storiesPayload = role === 'spectator'
      ? stories.map(s => ({ id: s.id, text: s.text, truth: !!s.is_truth }))
      : shuffle(stories).map(s => ({ id: s.id, text: s.text }))

    return {
      stage: 'voting',
      currentRound: {
        author, roundIndex: room.current_round_index, totalRounds: order.length,
        stories: storiesPayload,
      },
      votes:   votes.map(v => ({ voter: v.voter, storyId: v.story_id })),
      voteSec: room.vote_sec,
    }
  }
  return null
}

// ─── startGame ───────────────────────────────────────────────────────────────

async function startGame(data, socket, io) {
  try {
    const { roomCode, creator } = data
    const room = await roomService.findByCode(roomCode)

    if (!room)                     return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (room.creator !== creator)  return emitError(socket, Errors.NOT_CREATOR)
    if (room.status !== 'waiting') return emitError(socket, Errors.GAME_ALREADY_STARTED)

    const players = await playerService.getActivePlayers(room.id)
    if (players.length < config.game.minPlayers) return emitError(socket, Errors.NOT_ENOUGH_PLAYERS)

    await roomService.clearGameData(room.id)
    await roomService.setWriting(room.id)   // sets writing_started_at = NOW()

    logger.game(`Game started in room ${roomCode} with ${players.length} players`)
    io.to(roomCode).emit('gameStarted', { intervalSec: room.interval_sec })

    // Auto-advance writing phase when server-side timer expires
    scheduleWritingTimeout(room, io)
  } catch (err) {
    logger.error('startGame:', err)
    emitError(socket, { message: 'Ошибка при старте игры' })
  }
}

// ─── Server-authoritative writing timer ──────────────────────────────────────
// Map of roomCode → timeout handle so we can clear on reconnect
const writingTimers = new Map()

function scheduleWritingTimeout(room, io) {
  // Clear any existing timer
  if (writingTimers.has(room.code)) clearTimeout(writingTimers.get(room.code))

  const handle = setTimeout(async () => {
    writingTimers.delete(room.code)
    try {
      const fresh = await roomService.findByCode(room.code)
      if (!fresh || fresh.status !== 'writing') return

      // Force-submit missing players with placeholder stories
      const active    = await playerService.getActivePlayers(fresh.id)
      const submitted = await storyService.getSubmittedNicknames(fresh.id)
      const missing   = active.filter(p => !submitted.includes(p.nickname))

      for (const p of missing) {
        await storyService.addPair(fresh.id, p.nickname, '…', '…')
        logger.game(`Auto-submitted for ${p.nickname} in ${room.code}`)
      }

      await startVotingPhase(fresh, io)
    } catch (err) {
      logger.error('scheduleWritingTimeout:', err)
    }
  }, room.interval_sec * 1000)

  writingTimers.set(room.code, handle)
}

// ─── submitStories ───────────────────────────────────────────────────────────

async function submitStories(data, socket, io) {
  try {
    const { roomCode, nickname, stories } = data
    const room = await roomService.findByCode(roomCode)

    if (!room || room.status !== 'writing') return emitError(socket, Errors.WRITING_NOT_ACTIVE)
    if (!Array.isArray(stories) || stories.length !== 2) return emitError(socket, Errors.INVALID_STORIES)

    // Spectators cannot submit
    const player = await playerService.findInRoom(room.id, nickname)
    if (player?.role === 'spectator') return emitError(socket, { message: 'Зрители не участвуют' })

    const alreadyDone = await storyService.hasSubmitted(room.id, nickname)
    if (alreadyDone) return emitError(socket, Errors.ALREADY_SUBMITTED)

    const truths = stories.filter(s => s.truth)
    const lies   = stories.filter(s => !s.truth)
    if (truths.length !== 1 || lies.length !== 1) return emitError(socket, Errors.INVALID_STORIES)

    await storyService.addPair(room.id, nickname, truths[0].text.trim(), lies[0].text.trim())

    const active         = await playerService.getActivePlayers(room.id)
    const submittedCount = await storyService.countSubmitted(room.id)
    const totalCount     = active.length

    logger.game(`${nickname} submitted (${submittedCount}/${totalCount}) in ${roomCode}`)

    // Broadcast to all — spectators see the submitted nickname too
    io.to(roomCode).emit('playerSubmittedStory', {
      nickname, submitted: submittedCount, total: totalCount,
    })

    if (submittedCount >= totalCount) {
      if (writingTimers.has(roomCode)) {
        clearTimeout(writingTimers.get(roomCode))
        writingTimers.delete(roomCode)
      }
      await startVotingPhase(room, io)
    }
  } catch (err) {
    logger.error('submitStories:', err)
    emitError(socket, { message: 'Ошибка при отправке историй' })
  }
}

// ─── startVotingPhase ────────────────────────────────────────────────────────

async function startVotingPhase(room, io) {
  const active = await playerService.getActivePlayers(room.id)
  const order  = shuffle(active.map(p => p.nickname))

  await roomService.setVoting(room.id)
  await roundService.saveOrder(room.id, order)
  firstCorrectGuessers.set(room.code, null) // reset first-guesser

  logger.game(`Voting started in ${room.code}: ${order.join(' → ')}`)
  await emitCurrentRound({ ...room, status: 'voting', current_round_index: 0 }, order, io)
}

// ─── emitCurrentRound ────────────────────────────────────────────────────────

async function emitCurrentRound(room, order, io) {
  if (!order?.length) order = await roundService.getOrder(room.id)

  const idx = room.current_round_index
  if (idx >= order.length) return finalizeGame(room, order, io)

  const author  = order[idx]
  const stories = await storyService.getByAuthor(room.id, author)

  if (stories.length < 2) {
    await roomService.incrementRound(room.id)
    return emitCurrentRound({ ...room, current_round_index: idx + 1 }, order, io)
  }

  firstCorrectGuessers.set(room.code, null) // reset for new round

  const allPlayers = await playerService.getAll(room.id)
  const shuffled   = shuffle(stories)

  logger.game(`Round ${idx + 1}/${order.length}: ${author} in ${room.code}`)

  // Send to each socket individually — spectators see truth flags
  const allSockets = await io.in(room.code).fetchSockets()
  for (const sock of allSockets) {
    const pl = allPlayers.find(p => p.socket_id === sock.id)
    const isSpectator = pl?.role === 'spectator'

    const storiesPayload = isSpectator
      ? shuffled.map(s => ({ id: s.id, text: s.text, truth: !!s.is_truth }))
      : shuffled.map(s => ({ id: s.id, text: s.text }))

    sock.emit('roundStarted', {
      author, roundIndex: idx, totalRounds: order.length,
      voteSec: room.vote_sec,
      stories: storiesPayload,
      isSpectator,
    })
  }
}

// ─── voteStory ───────────────────────────────────────────────────────────────

async function voteStory(data, socket, io) {
  try {
    const { roomCode, nickname } = data
    const storyId = Number(data.storyId)

    const room = await roomService.findByCode(roomCode)
    if (!room || room.status !== 'voting') return emitError(socket, Errors.VOTING_NOT_ACTIVE)

    // Spectators cannot vote
    const player = await playerService.findInRoom(room.id, nickname)
    if (player?.role === 'spectator') return emitError(socket, { message: 'Зрители не голосуют' })

    const order  = await roundService.getOrder(room.id)
    const author = order[room.current_round_index]
    if (!author) return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (author === nickname) return emitError(socket, Errors.CANNOT_VOTE_OWN)

    const story = await storyService.findById(storyId)
    if (!story || story.room_id !== room.id || story.author !== author) {
      return emitError(socket, Errors.STORY_NOT_FOUND)
    }

    const alreadyVoted = await voteService.hasVoted(room.id, author, nickname)
    if (alreadyVoted) return emitError(socket, Errors.ALREADY_VOTED)

    await voteService.add(room.id, author, nickname, storyId)
    io.to(roomCode).emit('voteReceived', { voter: nickname, storyId })

    const active   = await playerService.getActivePlayers(room.id)
    const eligible = active.filter(p => p.nickname !== author)
    const votes    = await voteService.getForAuthor(room.id, author)

    logger.game(`Vote ${roomCode}: ${nickname} → story ${storyId} (${votes.length}/${eligible.length})`)

    if (votes.length >= eligible.length) {
      await finalizeRound(room, author, order, io)
    }
  } catch (err) {
    logger.error('voteStory:', err)
    emitError(socket, { message: 'Ошибка при голосовании' })
  }
}

// ─── finalizeRound ───────────────────────────────────────────────────────────

async function finalizeRound(room, author, order, io) {
  const stories = await storyService.getByAuthor(room.id, author)
  const votes   = await voteService.getForAuthor(room.id, author)

  // Find truth story id
  const truthStory = stories.find(s => s.is_truth)

  // Build bonuses map
  const bonuses = {} // nickname → { points, reason }
  let firstClaimed = firstCorrectGuessers.get(room.code) // null means nobody yet

  for (const v of votes) {
    if (!v.is_truth) continue

    const isFirst = firstClaimed === null
    if (isFirst) {
      firstClaimed = v.voter
      firstCorrectGuessers.set(room.code, v.voter)
    }

    const streak = await playerService.incrementStreak(room.id, v.voter)
    const hasStreakBonus = streak >= 3

    const totalPoints = (isFirst ? POINTS_FIRST : POINTS_CORRECT) + (hasStreakBonus ? POINTS_STREAK : 0)

    bonuses[v.voter] = {
      points:       totalPoints,
      isFirst,
      streak,
      streakBonus:  hasStreakBonus,
    }
  }

  // Reset streak for wrong guessers
  for (const v of votes) {
    if (!v.is_truth) {
      await playerService.resetStreak(room.id, v.voter)
    }
  }

  io.to(room.code).emit('roundFinished', {
    author,
    roundIndex:  room.current_round_index,
    totalRounds: order.length,
    stories:     stories.map(s => ({ id: s.id, text: s.text, truth: !!s.is_truth })),
    votes:       votes.map(v => ({
      voter:   v.voter,
      storyId: v.story_id,
      correct: !!v.is_truth,
      bonus:   bonuses[v.voter] ?? null,
    })),
    truthStoryId: truthStory?.id ?? null,
  })
}

// ─── nextRound ───────────────────────────────────────────────────────────────

async function nextRound(data, socket, io) {
  try {
    const { roomCode, nickname } = data
    const room = await roomService.findByCode(roomCode)

    if (!room)                     return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (room.creator !== nickname) return emitError(socket, Errors.NOT_CREATOR)

    const nextIndex = room.current_round_index + 1
    const order     = await roundService.getOrder(room.id)
    await roomService.setRoundIndex(room.id, nextIndex)

    if (nextIndex >= order.length) {
      await finalizeGame({ ...room, current_round_index: nextIndex }, order, io)
    } else {
      await emitCurrentRound({ ...room, current_round_index: nextIndex }, order, io)
    }
  } catch (err) {
    logger.error('nextRound:', err)
    emitError(socket, { message: 'Ошибка при переходе к следующему раунду' })
  }
}

// ─── finalizeGame ────────────────────────────────────────────────────────────

async function finalizeGame(room, order, io) {
  const allVotes   = await voteService.getAllWithTruth(room.id)
  const allPlayers = await playerService.getAll(room.id)

  // Build scores using bonus data stored in DB (we re-compute from votes for simplicity)
  // More accurate: re-walk votes with bonus logic
  const scores = {}
  for (const p of allPlayers.filter(p => p.role === 'player')) scores[p.nickname] = 0

  // Group votes by round_author for first-guesser bonus
  const votesByAuthor = {}
  for (const v of allVotes) {
    if (!votesByAuthor[v.round_author]) votesByAuthor[v.round_author] = []
    votesByAuthor[v.round_author].push(v)
  }

  // Track streaks per player
  const playerStreaks = {}

  for (const [, votes] of Object.entries(votesByAuthor)) {
    let firstAssigned = false
    // Sort by voted_at to determine first
    const sorted = [...votes].sort((a, b) => new Date(a.voted_at) - new Date(b.voted_at))

    for (const v of sorted) {
      if (!v.is_truth) {
        playerStreaks[v.voter] = 0
        continue
      }
      playerStreaks[v.voter] = (playerStreaks[v.voter] ?? 0) + 1
      const streak = playerStreaks[v.voter]

      let pts = firstAssigned ? POINTS_CORRECT : POINTS_FIRST
      if (!firstAssigned) firstAssigned = true
      if (streak >= 3) pts += POINTS_STREAK

      scores[v.voter] = (scores[v.voter] ?? 0) + pts
    }
  }

  const results = Object.entries(scores)
    .map(([nickname, score]) => ({ nickname, score }))
    .sort((a, b) => b.score - a.score)

  await roomService.setFinished(room.id)
  await roundService.saveResults(room.id, results)
  await roundService.saveHistory(room.code, results[0]?.nickname || null, allPlayers.length)

  // Build per-player stats for share card
  const perPlayerStats = {}
  for (const v of allVotes) {
    if (!perPlayerStats[v.voter]) perPlayerStats[v.voter] = { correct: 0, total: 0 }
    perPlayerStats[v.voter].total++
    if (v.is_truth) perPlayerStats[v.voter].correct++
  }

  logger.game(`Game finished in ${room.code}. Winner: ${results[0]?.nickname}`)
  io.to(room.code).emit('gameEnded', {
    results,
    winner: results[0]?.nickname || null,
    perPlayerStats,
  })
}

// ─── handleDisconnect ────────────────────────────────────────────────────────

async function handleDisconnect(socketId, io) {
  try {
    const player = await playerService.findBySocket(socketId)
    if (!player) return

    await playerService.disconnect(socketId)
    const allPlayers = await playerService.getAll(player.room_id)

    io.to(player.room_code).emit('playerDisconnected', {
      nickname: player.nickname,
      players:  formatPlayers(allPlayers),
    })

    logger.game(`${player.nickname} disconnected from ${player.room_code}`)

    if (player.room_status === 'writing') {
      const room    = await roomService.findByCode(player.room_code)
      const active  = await playerService.getActivePlayers(room.id)
      const submitted = await storyService.countSubmitted(room.id)
      if (active.length > 0 && submitted >= active.length) {
        if (writingTimers.has(player.room_code)) {
          clearTimeout(writingTimers.get(player.room_code))
          writingTimers.delete(player.room_code)
        }
        await startVotingPhase(room, io)
      }
    }
  } catch (err) {
    logger.error('handleDisconnect:', err)
  }
}

// ─── sendEmoji ───────────────────────────────────────────────────────────────

function sendEmoji({ roomCode, nickname, emoji }, io) {
  io.to(roomCode).emit('emojiReceived', { nickname, emoji })
}

// ─── sendReaction ────────────────────────────────────────────────────────────

async function sendReaction(data, socket, io) {
  try {
    const { roomCode, nickname, storyId, emoji } = data
    const room = await roomService.findByCode(roomCode)
    if (!room) return

    await reactionService.set(room.id, Number(storyId), nickname, emoji)

    // Broadcast to room (author sees it in real time)
    io.to(roomCode).emit('reactionReceived', { nickname, storyId: Number(storyId), emoji })
  } catch (err) {
    logger.error('sendReaction:', err)
  }
}

// ─── syncTimer (client requests current time left) ───────────────────────────

async function syncTimer(data, socket) {
  try {
    const { roomCode } = data
    const room = await roomService.findByCode(roomCode)
    if (!room || room.status !== 'writing') return

    const elapsed   = await roomService.getWritingElapsed(room.id)
    const timeLeft  = Math.max(0, room.interval_sec - elapsed)
    socket.emit('timerSync', { timeLeft, intervalSec: room.interval_sec })
  } catch (err) {
    logger.error('syncTimer:', err)
  }
}

module.exports = {
  createRoom,
  joinRoom,
  startGame,
  submitStories,
  voteStory,
  nextRound,
  handleDisconnect,
  sendEmoji,
  sendReaction,
  syncTimer,
}

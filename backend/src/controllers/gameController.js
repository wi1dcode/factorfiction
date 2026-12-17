const config          = require('../config')
const roomService     = require('../services/roomService')
const playerService   = require('../services/playerService')
const storyService    = require('../services/storyService')
const voteService     = require('../services/voteService')
const roundService    = require('../services/roundService')
const reactionService = require('../services/reactionService')
const { shuffle, generateRoomCode, formatPlayers } = require('../utils/helpers')
const { computeScores, scoresToList } = require('../utils/scoring')
const { withRoomLock } = require('../utils/roomLock')
const { Errors } = require('../utils/errors')
const logger = require('../utils/logger')

// ─── Constants ───────────────────────────────────────────────────────────────
const VOTE_GRACE_MS  = 1000   // extra time after the visible vote timer ends
const HOST_GRACE_MS  = 15000  // how long a disconnected host keeps the role

// ─── In-memory runtime state per room ────────────────────────────────────────
// Lost on server restart; rebuilt lazily by recoverRuntime() on the next join.
//   writingTimer   — handle of the writing-phase timeout
//   voteTimer      — handle of the current round's vote timeout
//   voteDeadline   — ms timestamp when the current round's voting ends
//   roundIndex     — index of the round the runtime refers to
//   phase          — 'voting' (accepting votes) | 'result' (round revealed)
//   lastResult     — roundFinished payload of the revealed round (for reconnect)
//   hostTimer      — pending host transfer after the host disconnected
const runtime = new Map()

function rt(code) {
  if (!runtime.has(code)) runtime.set(code, {})
  return runtime.get(code)
}

function clearRuntime(code) {
  const r = runtime.get(code)
  if (!r) return
  clearTimeout(r.writingTimer)
  clearTimeout(r.voteTimer)
  clearTimeout(r.hostTimer)
  runtime.delete(code)
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function emitError(socket, err) {
  socket.emit('gameError', { message: err.message, code: err.code || 'ERROR' })
}

function normCode(code) {
  return String(code ?? '').trim().toUpperCase()
}

function locked(code, socket, label, fn) {
  return withRoomLock(code, fn).catch(err => {
    logger.error(`${label}:`, err)
    if (socket) emitError(socket, { message: 'Ошибка сервера' })
  })
}

async function playerNames(roomId) {
  const all = await playerService.getAll(roomId)
  return all.filter(p => p.role === 'player').map(p => p.nickname)
}

// Scores of all revealed rounds (indices < upTo)
async function scoresUpTo(room, order, upTo) {
  const votes = await voteService.getAllWithTruth(room.id)
  const names = await playerNames(room.id)
  return computeScores(order.slice(0, upTo), votes, names)
}

// ─── createRoom ──────────────────────────────────────────────────────────────

async function createRoom(data, socket) {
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

// ─── joinRoom (also used for reconnect) ──────────────────────────────────────

function joinRoom(data, socket, io) {
  const roomCode = normCode(data?.roomCode)
  return locked(roomCode, socket, 'joinRoom', async () => {
    const { nickname, avatarIdx = 0, spectator = false } = data
    if (!nickname?.trim()) return emitError(socket, Errors.INVALID_NICKNAME)

    const room = await roomService.findByCode(roomCode)
    if (!room) return emitError(socket, Errors.ROOM_NOT_FOUND)

    const nick     = nickname.trim()
    const existing = await playerService.findInRoom(room.id, nick)
    const role     = spectator ? 'spectator' : 'player'

    // Finished rooms: only former participants may come back to see the results
    if (room.status === 'finished' && !existing) return emitError(socket, Errors.ROOM_FINISHED)

    if (existing) {
      await playerService.reconnect(room.id, nick, socket.id, avatarIdx)
    } else {
      if (!spectator && room.status !== 'waiting') return emitError(socket, Errors.GAME_ALREADY_STARTED)
      if (!spectator) {
        const count = await playerService.countAll(room.id)
        if (count >= config.game.maxPlayers) return emitError(socket, Errors.ROOM_FULL)
      }
      await playerService.add(room.id, nick, socket.id, avatarIdx, role)
    }

    socket.join(room.code)

    // The host came back in time — cancel the pending host transfer
    if (nick === room.creator && runtime.get(room.code)?.hostTimer) {
      clearTimeout(rt(room.code).hostTimer)
      rt(room.code).hostTimer = null
    }

    await recoverRuntime(room, io)

    const actualRole     = existing?.role || role
    const allPlayers     = await playerService.getAll(room.id)
    const pp             = formatPlayers(allPlayers)
    const fresh          = await roomService.findByCode(room.code)
    const reconnectState = await buildReconnectState(fresh, nick, actualRole)

    socket.emit('joinedRoom', {
      players: pp, creator: fresh.creator,
      intervalSec: fresh.interval_sec, voteSec: fresh.vote_sec,
      code: fresh.code, status: fresh.status,
      reconnectState, isSpectator: actualRole === 'spectator',
    })

    io.to(room.code).emit('playerJoined', { players: pp })
    logger.game(`${nick} joined room ${room.code} as ${actualRole}`)
  })
}

// After a server restart the in-memory timers are gone: rebuild them.
// Must be called inside the room lock.
async function recoverRuntime(room, io) {
  const r = rt(room.code)

  if (room.status === 'writing' && !r.writingTimer) {
    const elapsed = await roomService.getWritingElapsed(room.id)
    const leftMs  = Math.max(0, room.interval_sec - elapsed) * 1000
    scheduleWritingTimeout(room, io, leftMs)
  }

  if (room.status === 'voting' && r.roundIndex !== room.current_round_index) {
    r.roundIndex = room.current_round_index
    r.phase      = 'voting'
    r.lastResult = null
    scheduleVoteTimeout(room, io)
    await checkVotingComplete(room, io)
  }
}

async function buildReconnectState(room, nickname, role) {
  if (room.status === 'writing') {
    const elapsed   = await roomService.getWritingElapsed(room.id)
    const remaining = Math.max(0, room.interval_sec - elapsed)
    const submitted = role === 'spectator' ? false : await storyService.hasSubmitted(room.id, nickname)

    const spectatorStories = role === 'spectator' ? await storyService.getAllForRoom(room.id) : null

    return {
      stage: submitted ? 'waitingStories' : 'writing',
      intervalSec: room.interval_sec,
      timeLeft: remaining,
      spectatorStories,
    }
  }

  if (room.status === 'voting') {
    const order  = await roundService.getOrder(room.id)
    const idx    = room.current_round_index
    const author = order[idx]
    if (!author) return null
    const r = rt(room.code)

    // Round already revealed — show the result screen, not the voting again
    if (r.phase === 'result' && r.roundIndex === idx && r.lastResult) {
      return { stage: 'roundResult', roundResult: r.lastResult, scores: r.lastResult.scores }
    }

    const stories = await storyService.getByAuthor(room.id, author)
    const votes   = await voteService.getForAuthor(room.id, author)
    const { scores } = await scoresUpTo(room, order, idx)

    const storiesPayload = role === 'spectator'
      ? stories.map(s => ({ id: s.id, text: s.text, truth: !!s.is_truth }))
      : shuffle(stories).map(s => ({ id: s.id, text: s.text }))

    const timeLeft = r.voteDeadline
      ? Math.max(0, Math.round((r.voteDeadline - Date.now()) / 1000))
      : room.vote_sec

    return {
      stage: 'voting',
      currentRound: {
        author, roundIndex: idx, totalRounds: order.length,
        stories: storiesPayload,
      },
      votes:   votes.map(v => ({ voter: v.voter, storyId: v.story_id })),
      voteSec: room.vote_sec,
      timeLeft,
      scores:  scoresToList(scores),
    }
  }

  if (room.status === 'finished') {
    return { stage: 'finished', ...(await computeFinal(room)) }
  }

  return null
}

// ─── leaveRoom (explicit exit, e.g. back to the home page) ───────────────────

async function leaveRoom(data, socket, io) {
  const player = await playerService.findBySocket(socket.id).catch(() => null)
  if (!player) return
  const code = player.room_code

  return locked(code, null, 'leaveRoom', async () => {
    socket.leave(code)
    const room = await roomService.findByCode(code)
    if (!room) return

    if (room.status === 'waiting') {
      // Free the slot entirely in the lobby
      await playerService.remove(room.id, player.nickname)
    } else {
      await playerService.disconnect(socket.id)
    }

    logger.game(`${player.nickname} left room ${code}`)
    await afterPlayerGone(room, player.nickname, io, { immediateHost: true })
  })
}

// ─── handleDisconnect ────────────────────────────────────────────────────────

async function handleDisconnect(socketId, io) {
  const player = await playerService.findBySocket(socketId).catch(() => null)
  if (!player) return
  const code = player.room_code

  return locked(code, null, 'handleDisconnect', async () => {
    // The player may have already reconnected with a new socket meanwhile
    const current = await playerService.findInRoom(player.room_id, player.nickname)
    if (!current || current.socket_id !== socketId) return

    await playerService.disconnect(socketId)
    const room = await roomService.findByCode(code)
    if (!room) return

    logger.game(`${player.nickname} disconnected from ${code}`)
    await afterPlayerGone(room, player.nickname, io, { immediateHost: false })
  })
}

// Shared follow-up after a player disconnected or left. Inside the room lock.
async function afterPlayerGone(room, nickname, io, { immediateHost }) {
  const allPlayers = await playerService.getAll(room.id)
  io.to(room.code).emit('playerDisconnected', {
    nickname,
    players: formatPlayers(allPlayers),
  })

  if (room.status === 'writing') {
    const active    = await playerService.getActivePlayers(room.id)
    const submitted = await storyService.getSubmittedNicknames(room.id)
    if (active.length > 0 && active.every(p => submitted.includes(p.nickname))) {
      await startVotingPhase(room, io)
    }
  } else if (room.status === 'voting') {
    await checkVotingComplete(room, io)
  }

  if (nickname === room.creator && room.status !== 'finished') {
    if (immediateHost) {
      await transferHost(room, io)
    } else {
      const r = rt(room.code)
      clearTimeout(r.hostTimer)
      r.hostTimer = setTimeout(() => {
        r.hostTimer = null
        withRoomLock(room.code, async () => {
          const fresh = await roomService.findByCode(room.code)
          if (fresh) await transferHost(fresh, io)
        }).catch(err => logger.error('hostTimer:', err))
      }, HOST_GRACE_MS)
    }
  }
}

// Give the host role to the longest-connected player if the host is gone.
async function transferHost(room, io) {
  if (room.status === 'finished') return
  const host = await playerService.findInRoom(room.id, room.creator)
  if (host && host.status === 'connected') return

  const candidates = await playerService.getActivePlayers(room.id)
  const next = candidates.find(p => p.nickname !== room.creator)
  if (!next) return

  await roomService.setCreator(room.id, next.nickname)
  logger.game(`Host of ${room.code}: ${room.creator} → ${next.nickname}`)
  io.to(room.code).emit('hostChanged', { creator: next.nickname })
}

// ─── startGame ───────────────────────────────────────────────────────────────

function startGame(data, socket, io) {
  const roomCode = normCode(data?.roomCode)
  return locked(roomCode, socket, 'startGame', async () => {
    const room = await roomService.findByCode(roomCode)

    if (!room)                         return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (room.creator !== data.creator) return emitError(socket, Errors.NOT_CREATOR)
    if (room.status !== 'waiting')     return emitError(socket, Errors.GAME_ALREADY_STARTED)

    const players = await playerService.getActivePlayers(room.id)
    if (players.length < config.game.minPlayers) return emitError(socket, Errors.NOT_ENOUGH_PLAYERS)

    clearRuntime(room.code)
    await roomService.clearGameData(room.id)
    await roomService.setWriting(room.id)

    logger.game(`Game started in room ${room.code} with ${players.length} players`)
    io.to(room.code).emit('gameStarted', { intervalSec: room.interval_sec })

    scheduleWritingTimeout(room, io, room.interval_sec * 1000)
  })
}

// ─── Writing timer (server-authoritative) ────────────────────────────────────

function scheduleWritingTimeout(room, io, delayMs) {
  const r = rt(room.code)
  clearTimeout(r.writingTimer)

  r.writingTimer = setTimeout(() => {
    r.writingTimer = null
    withRoomLock(room.code, async () => {
      const fresh = await roomService.findByCode(room.code)
      if (!fresh || fresh.status !== 'writing') return
      logger.game(`Writing time is up in ${room.code}`)
      await startVotingPhase(fresh, io)
    }).catch(err => logger.error('writingTimeout:', err))
  }, delayMs)
}

// ─── submitStories ───────────────────────────────────────────────────────────

function submitStories(data, socket, io) {
  const roomCode = normCode(data?.roomCode)
  return locked(roomCode, socket, 'submitStories', async () => {
    const { nickname, stories } = data
    const room = await roomService.findByCode(roomCode)

    if (!room || room.status !== 'writing') return emitError(socket, Errors.WRITING_NOT_ACTIVE)
    if (!Array.isArray(stories) || stories.length !== 2) return emitError(socket, Errors.INVALID_STORIES)

    const player = await playerService.findInRoom(room.id, nickname)
    if (!player) return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (player.role === 'spectator') return emitError(socket, { message: 'Зрители не участвуют' })

    if (await storyService.hasSubmitted(room.id, nickname)) return emitError(socket, Errors.ALREADY_SUBMITTED)

    const truths = stories.filter(s => s?.truth)
    const lies   = stories.filter(s => !s?.truth)
    if (truths.length !== 1 || lies.length !== 1) return emitError(socket, Errors.INVALID_STORIES)
    const truthText = String(truths[0].text ?? '').trim()
    const lieText   = String(lies[0].text ?? '').trim()
    if (!truthText || !lieText) return emitError(socket, Errors.INVALID_STORIES)

    await storyService.addPair(room.id, nickname, truthText, lieText)

    const active    = await playerService.getActivePlayers(room.id)
    const submitted = await storyService.getSubmittedNicknames(room.id)
    const submittedActive = active.filter(p => submitted.includes(p.nickname)).length

    logger.game(`${nickname} submitted (${submittedActive}/${active.length}) in ${room.code}`)

    io.to(room.code).emit('playerSubmittedStory', {
      nickname, submitted: submittedActive, total: active.length,
    })

    if (submittedActive >= active.length) await startVotingPhase(room, io)
  })
}

// ─── startVotingPhase ────────────────────────────────────────────────────────
// Inside the room lock. Only players who actually wrote stories get a round.

async function startVotingPhase(room, io) {
  const fresh = await roomService.findByCode(room.code)
  if (!fresh || fresh.status !== 'writing') return

  const r = rt(room.code)
  clearTimeout(r.writingTimer)
  r.writingTimer = null

  const order = shuffle(await storyService.getSubmittedNicknames(fresh.id))

  await roomService.setVoting(fresh.id)
  await roundService.saveOrder(fresh.id, order)

  logger.game(`Voting started in ${room.code}: ${order.join(' → ') || '(no stories)'}`)
  await emitCurrentRound({ ...fresh, status: 'voting', current_round_index: 0 }, order, io)
}

// ─── emitCurrentRound ────────────────────────────────────────────────────────

async function emitCurrentRound(room, order, io) {
  if (!order) order = await roundService.getOrder(room.id)

  const idx = room.current_round_index
  if (idx >= order.length) return finalizeGame(room, order, io)

  const author  = order[idx]
  const stories = await storyService.getByAuthor(room.id, author)

  if (stories.length < 2) {
    await roomService.setRoundIndex(room.id, idx + 1)
    return emitCurrentRound({ ...room, current_round_index: idx + 1 }, order, io)
  }

  const r = rt(room.code)
  r.roundIndex = idx
  r.phase      = 'voting'
  r.lastResult = null
  scheduleVoteTimeout(room, io)

  const allPlayers = await playerService.getAll(room.id)
  const shuffled   = shuffle(stories)

  logger.game(`Round ${idx + 1}/${order.length}: ${author} in ${room.code}`)

  // Sent per socket — spectators see the truth flags
  const allSockets = await io.in(room.code).fetchSockets()
  for (const sock of allSockets) {
    const pl = allPlayers.find(p => p.socket_id === sock.id)
    const isSpectator = pl?.role === 'spectator'

    sock.emit('roundStarted', {
      author, roundIndex: idx, totalRounds: order.length,
      voteSec: room.vote_sec,
      timeLeft: room.vote_sec,
      stories: isSpectator
        ? shuffled.map(s => ({ id: s.id, text: s.text, truth: !!s.is_truth }))
        : shuffled.map(s => ({ id: s.id, text: s.text })),
      isSpectator,
    })
  }
}

// ─── Vote timer (server-authoritative) ───────────────────────────────────────

function scheduleVoteTimeout(room, io) {
  const r   = rt(room.code)
  const idx = r.roundIndex
  clearTimeout(r.voteTimer)
  r.voteDeadline = Date.now() + room.vote_sec * 1000

  r.voteTimer = setTimeout(() => {
    r.voteTimer = null
    withRoomLock(room.code, async () => {
      const fresh = await roomService.findByCode(room.code)
      if (!fresh || fresh.status !== 'voting') return
      if (fresh.current_round_index !== idx || r.phase !== 'voting') return
      logger.game(`Vote time is up in ${room.code}, round ${idx + 1}`)
      const order = await roundService.getOrder(fresh.id)
      await finalizeRound(fresh, order, io)
    }).catch(err => logger.error('voteTimeout:', err))
  }, room.vote_sec * 1000 + VOTE_GRACE_MS)
}

// Finalize the round as soon as every connected player (except the author) voted.
// Inside the room lock.
async function checkVotingComplete(room, io) {
  const r = rt(room.code)
  if (r.phase !== 'voting' || r.roundIndex !== room.current_round_index) return

  const order  = await roundService.getOrder(room.id)
  const author = order[room.current_round_index]
  if (!author) return

  const active   = await playerService.getActivePlayers(room.id)
  const votes    = await voteService.getForAuthor(room.id, author)
  const voted    = new Set(votes.map(v => v.voter))
  const eligible = active.filter(p => p.nickname !== author)

  if (eligible.every(p => voted.has(p.nickname))) {
    await finalizeRound(room, order, io)
  }
}

// ─── voteStory ───────────────────────────────────────────────────────────────

function voteStory(data, socket, io) {
  const roomCode = normCode(data?.roomCode)
  return locked(roomCode, socket, 'voteStory', async () => {
    const { nickname } = data
    const storyId = Number(data.storyId)

    const room = await roomService.findByCode(roomCode)
    if (!room || room.status !== 'voting') return emitError(socket, Errors.VOTING_NOT_ACTIVE)

    const r = rt(room.code)
    if (r.phase !== 'voting' || r.roundIndex !== room.current_round_index) {
      return emitError(socket, Errors.VOTING_NOT_ACTIVE)
    }

    const player = await playerService.findInRoom(room.id, nickname)
    if (!player) return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (player.role === 'spectator') return emitError(socket, { message: 'Зрители не голосуют' })

    const order  = await roundService.getOrder(room.id)
    const author = order[room.current_round_index]
    if (!author) return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (author === nickname) return emitError(socket, Errors.CANNOT_VOTE_OWN)

    const story = await storyService.findById(storyId)
    if (!story || story.room_id !== room.id || story.author !== author) {
      return emitError(socket, Errors.STORY_NOT_FOUND)
    }

    if (await voteService.hasVoted(room.id, author, nickname)) return emitError(socket, Errors.ALREADY_VOTED)

    await voteService.add(room.id, author, nickname, storyId)
    io.to(room.code).emit('voteReceived', { voter: nickname, storyId })
    logger.game(`Vote ${room.code}: ${nickname} → story ${storyId}`)

    await checkVotingComplete(room, io)
  })
}

// ─── finalizeRound ───────────────────────────────────────────────────────────
// Inside the room lock. Idempotent: a second call for the same round is ignored.

async function finalizeRound(room, order, io) {
  const r   = rt(room.code)
  const idx = room.current_round_index
  if (r.phase === 'result' && r.roundIndex === idx) return

  clearTimeout(r.voteTimer)
  r.voteTimer    = null
  r.voteDeadline = null
  r.phase        = 'result'
  r.roundIndex   = idx

  const author  = order[idx]
  const stories = await storyService.getByAuthor(room.id, author)
  const votes   = await voteService.getForAuthor(room.id, author)

  const { scores, rounds } = await scoresUpTo(room, order, idx + 1)
  const bonuses    = rounds[idx]?.bonuses ?? {}
  const truthStory = stories.find(s => s.is_truth)

  const payload = {
    author,
    roundIndex:  idx,
    totalRounds: order.length,
    stories:     stories.map(s => ({ id: s.id, text: s.text, truth: !!s.is_truth })),
    votes:       votes.map(v => ({
      voter:   v.voter,
      storyId: v.story_id,
      correct: !!v.is_truth,
      bonus:   bonuses[v.voter] ?? null,
    })),
    truthStoryId: truthStory?.id ?? null,
    scores:       scoresToList(scores),
  }

  r.lastResult = payload
  io.to(room.code).emit('roundFinished', payload)
}

// ─── nextRound ───────────────────────────────────────────────────────────────

function nextRound(data, socket, io) {
  const roomCode = normCode(data?.roomCode)
  return locked(roomCode, socket, 'nextRound', async () => {
    const room = await roomService.findByCode(roomCode)

    if (!room)                          return emitError(socket, Errors.ROOM_NOT_FOUND)
    if (room.creator !== data.nickname) return emitError(socket, Errors.NOT_CREATOR)
    if (room.status !== 'voting')       return emitError(socket, Errors.VOTING_NOT_ACTIVE)

    // Only after the current round has been revealed (also stops double clicks)
    const r = rt(room.code)
    if (r.phase !== 'result' || r.roundIndex !== room.current_round_index) return

    const nextIndex = room.current_round_index + 1
    const order     = await roundService.getOrder(room.id)
    await roomService.setRoundIndex(room.id, nextIndex)

    await emitCurrentRound({ ...room, current_round_index: nextIndex }, order, io)
  })
}

// ─── finalizeGame ────────────────────────────────────────────────────────────

async function computeFinal(room) {
  const order    = await roundService.getOrder(room.id)
  const allVotes = await voteService.getAllWithTruth(room.id)
  const names    = await playerNames(room.id)

  const { scores } = computeScores(order, allVotes, names)
  const results    = scoresToList(scores)

  const perPlayerStats = {}
  for (const v of allVotes) {
    if (!perPlayerStats[v.voter]) perPlayerStats[v.voter] = { correct: 0, total: 0 }
    perPlayerStats[v.voter].total++
    if (v.is_truth) perPlayerStats[v.voter].correct++
  }

  return { results, winner: results[0]?.nickname || null, perPlayerStats }
}

async function finalizeGame(room, order, io) {
  const fresh = await roomService.findByCode(room.code)
  if (!fresh || fresh.status === 'finished') return

  const final      = await computeFinal(fresh)
  const allPlayers = await playerService.getAll(fresh.id)

  await roomService.setFinished(fresh.id)
  await roundService.saveResults(fresh.id, final.results)
  await roundService.saveHistory(fresh.code, final.winner, allPlayers.length)
  clearRuntime(fresh.code)

  logger.game(`Game finished in ${fresh.code}. Winner: ${final.winner}`)
  io.to(fresh.code).emit('gameEnded', final)
}

// ─── sendEmoji ───────────────────────────────────────────────────────────────

function sendEmoji({ roomCode, nickname, emoji } = {}, io) {
  io.to(normCode(roomCode)).emit('emojiReceived', { nickname, emoji })
}

// ─── sendReaction ────────────────────────────────────────────────────────────

async function sendReaction(data, socket, io) {
  try {
    const { nickname, storyId, emoji } = data
    const room = await roomService.findByCode(normCode(data.roomCode))
    if (!room) return

    await reactionService.set(room.id, Number(storyId), nickname, emoji)
    io.to(room.code).emit('reactionReceived', { nickname, storyId: Number(storyId), emoji })
  } catch (err) {
    logger.error('sendReaction:', err)
  }
}

// ─── syncTimer (client requests current time left) ───────────────────────────

async function syncTimer(data, socket) {
  try {
    const room = await roomService.findByCode(normCode(data?.roomCode))
    if (!room || room.status !== 'writing') return

    const elapsed  = await roomService.getWritingElapsed(room.id)
    const timeLeft = Math.max(0, room.interval_sec - elapsed)
    socket.emit('timerSync', { timeLeft, intervalSec: room.interval_sec })
  } catch (err) {
    logger.error('syncTimer:', err)
  }
}

module.exports = {
  createRoom,
  joinRoom,
  leaveRoom,
  startGame,
  submitStories,
  voteStory,
  nextRound,
  handleDisconnect,
  sendEmoji,
  sendReaction,
  syncTimer,
}

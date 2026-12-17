import React, { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import GameLayout from '../components/layout/GameLayout'
import EmojiBar from '../components/game/EmojiBar'
import WritingStage     from './game/WritingStage'
import VotingStage      from './game/VotingStage'
import RoundResultStage from './game/RoundResultStage'
import FinishedStage    from './game/FinishedStage'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { useSocket } from '../hooks/useSocket'
import { useToast } from '../components/ui/Toast'
import { useLang } from '../hooks/useLang'
import { joinRoom, submitStories, voteStory, nextRound, sendEmoji } from '../services/socket'
import { AudioProvider } from '../components/ui/AudioContext'
import { SOCKET_EVENTS as E, C } from '../utils/constants'

const STAGES = {
  WRITING:  'writing',
  WAITING:  'waitingStories',
  VOTING:   'voting',
  RESULT:   'roundResult',
  FINISHED: 'finished',
}

export default function Game() {
  const { code }  = useParams()
  const navigate  = useNavigate()
  const toast     = useToast()
  const { t }     = useLang()

  const [nickname]  = useLocalStorage('ff_nickname', 'Гость')
  const [avatarIdx] = useLocalStorage('ff_avatar', 0)

  // Spectator mode — set from URL param or reconnect state
  const urlParams   = new URLSearchParams(window.location.search)
  const [isSpectator, setIsSpectator] = useState(urlParams.get('spectate') === '1')

  const [creator, setCreator] = useState(() => localStorage.getItem(`ff_creator_${code}`) || '')
  const isCreator = nickname === creator && !isSpectator

  // ── State ──────────────────────────────────────────────────────────────────
  const [stage,           setStage]           = useState(null) // null = loading until the server answers
  const [intervalSec,     setIntervalSec]     = useState(60)
  const [serverTimeLeft,  setServerTimeLeft]  = useState(null)
  const [submitted,       setSubmitted]       = useState(false)
  const [submitInfo,      setSubmitInfo]      = useState(null)
  const [spectatorStories,setSpectatorStories]= useState(null)
  const [currentRound,    setCurrentRound]    = useState(null)
  const [myVote,          setMyVote]          = useState(null)
  const [votes,           setVotes]           = useState([])
  const [reactions,       setReactions]       = useState([]) // { voter, storyId, emoji }
  const [voteSec,         setVoteSec]         = useState(30)
  const [roundResult,     setRoundResult]     = useState(null)
  const [results,         setResults]         = useState([])
  const [perPlayerStats,  setPerPlayerStats]  = useState({})
  const [emojiFlash,      setEmojiFlash]      = useState(null)
  const [players,         setPlayers]         = useState([])
  const [roundAuthor,     setRoundAuthor]     = useState('')
  const [scores,          setScores]          = useState([])
  const [myBonus,         setMyBonus]         = useState(null)
  const [submittedNicks,  setSubmittedNicks]  = useState([]) // for sidebar status
  const [allRounds,       setAllRounds]       = useState([]) // for replay

  // ── Reconnect ──────────────────────────────────────────────────────────────
  useEffect(() => {
    joinRoom({
      roomCode: code,
      nickname,
      avatarIdx,
      spectator: isSpectator || urlParams.get('spectate') === '1',
    })
  }, [])

  // Keep known scores, add newcomers with 0 (never wipe scores mid-game)
  function mergePlayersIntoScores(ps) {
    setScores(prev => {
      const known = new Map(prev.map(s => [s.nickname, s.score]))
      return ps.map(p => ({ nickname: p.nickname, score: known.get(p.nickname) ?? 0 }))
    })
  }

  // ── Socket events ──────────────────────────────────────────────────────────
  useSocket({
    [E.JOINED_ROOM]: (room) => {
      if (room.creator)     { setCreator(room.creator); localStorage.setItem(`ff_creator_${code}`, room.creator) }
      if (room.isSpectator) setIsSpectator(true)
      if (room.players)     { setPlayers(room.players); mergePlayersIntoScores(room.players) }

      const sec = room.intervalSec || room.interval_sec
      if (sec) setIntervalSec(sec)

      const rs = room.reconnectState
      if (!rs) {
        // Game has not started yet — the lobby is the right place
        if (room.status === 'waiting') navigate(`/lobby/${code}`, { replace: true })
        return
      }
      if (rs.scores) setScores(rs.scores)

      if (rs.stage === STAGES.WRITING || rs.stage === STAGES.WAITING) {
        setIntervalSec(rs.intervalSec || 60)
        setServerTimeLeft(rs.timeLeft ?? null)
        setSpectatorStories(rs.spectatorStories ?? null)
        if (rs.stage === STAGES.WAITING) setSubmitted(true)
        setStage(rs.stage === STAGES.WAITING ? STAGES.WAITING : STAGES.WRITING)
      } else if (rs.stage === STAGES.VOTING && rs.currentRound) {
        setCurrentRound(rs.currentRound)
        setRoundAuthor(rs.currentRound.author)
        setVotes(rs.votes || [])
        setVoteSec(rs.voteSec || 30)
        setServerTimeLeft(rs.timeLeft ?? rs.voteSec ?? 30)
        setMyVote(rs.votes?.find(v => v.voter === nickname)?.storyId ?? null)
        setStage(STAGES.VOTING)
      } else if (rs.stage === STAGES.RESULT && rs.roundResult) {
        setRoundResult(rs.roundResult)
        setRoundAuthor(rs.roundResult.author)
        setStage(STAGES.RESULT)
      } else if (rs.stage === STAGES.FINISHED) {
        setResults(rs.results || [])
        setPerPlayerStats(rs.perPlayerStats ?? {})
        setScores((rs.results || []).map(x => ({ nickname: x.nickname, score: x.score })))
        setStage(STAGES.FINISHED)
      }
    },

    [E.GAME_STARTED]: ({ intervalSec: sec }) => {
      setIntervalSec(sec || 60)
      setServerTimeLeft(sec || 60)
      setSubmitted(false)
      setSpectatorStories(null)
      setScores([])
      setSubmittedNicks([])
      setStage(STAGES.WRITING)
    },

    [E.PLAYER_JOINED]: ({ players: ps }) => { setPlayers(ps); mergePlayersIntoScores(ps) },
    [E.PLAYER_LEFT]:   ({ players: ps }) => { setPlayers(ps); mergePlayersIntoScores(ps) },

    [E.HOST_CHANGED]: ({ creator: c }) => {
      setCreator(c)
      localStorage.setItem(`ff_creator_${code}`, c)
      toast(c === nickname ? t('youAreHost') : `${t('newHost')}: ${c}`, 'info')
    },

    [E.PLAYER_SUBMITTED]: (info) => {
      setSubmitInfo(info)
      // Track submitted nicknames for sidebar
      setSubmittedNicks(prev =>
        prev.includes(info.nickname) ? prev : [...prev, info.nickname]
      )
    },

    [E.ROUND_STARTED]: (payload) => {
      setCurrentRound(payload)
      setRoundAuthor(payload.author)
      setVotes([])
      setReactions([])
      setMyVote(null)
      setMyBonus(null)
      setRoundResult(null)
      setVoteSec(payload.voteSec || 30)
      setServerTimeLeft(payload.timeLeft ?? payload.voteSec ?? 30)
      setStage(STAGES.VOTING)
    },

    [E.VOTE_RECEIVED]: ({ voter, storyId }) => {
      setVotes(prev => prev.find(v => v.voter === voter) ? prev : [...prev, { voter, storyId }])
    },

    [E.REACTION_RECEIVED]: ({ nickname: voter, storyId, emoji }) => {
      setReactions(prev => {
        const filtered = prev.filter(r => !(r.voter === voter && r.storyId === storyId))
        return [...filtered, { voter, storyId, emoji }]
      })
    },

    [E.ROUND_FINISHED]: (payload) => {
      setRoundResult(payload)
      setStage(STAGES.RESULT)
      // Save round for replay
      setAllRounds(prev => [...prev, payload])

      // Scores are computed on the server; fall back to local accumulation
      if (payload.scores) setScores(payload.scores)
      else setScores(prev => {
        const next = prev.map(s => ({ ...s }))
        for (const v of payload.votes) {
          if (v.correct && v.bonus) {
            const entry = next.find(s => s.nickname === v.voter)
            if (entry) entry.score += v.bonus.points
          } else if (v.correct) {
            const entry = next.find(s => s.nickname === v.voter)
            if (entry) entry.score += 1
          }
        }
        return next
      })

      // Show bonus to this player
      const myVoteResult = payload.votes.find(v => v.voter === nickname)
      if (myVoteResult?.bonus) setMyBonus(myVoteResult.bonus)
    },

    [E.GAME_ENDED]: ({ results: r, perPlayerStats: stats }) => {
      setResults(r)
      setPerPlayerStats(stats ?? {})
      setScores(r.map(x => ({ nickname: x.nickname, score: x.score })))
      setStage(STAGES.FINISHED)
    },

    [E.EMOJI_RECEIVED]: ({ nickname: from, emoji }) => {
      setEmojiFlash({ from, emoji, key: Date.now() })
      setTimeout(() => setEmojiFlash(null), 2500)
    },

    [E.GAME_ERROR]: ({ message }) => toast(message, 'error'),
  })

  // ── Handlers ──────────────────────────────────────────────────────────────
  function handleSubmit(truthText, lieText) {
    submitStories({ roomCode: code, nickname, stories: [
      { text: truthText, truth: true },
      { text: lieText,   truth: false },
    ]})
    setSubmitted(true)
    setSubmittedNicks(prev => prev.includes(nickname) ? prev : [...prev, nickname])
    setStage(STAGES.WAITING)
  }

  function handleVote(storyId) {
    if (myVote || isSpectator) return
    setMyVote(storyId)
    voteStory({ roomCode: code, nickname, storyId })
  }

  const showEmoji = [STAGES.VOTING, STAGES.RESULT].includes(stage)

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <AudioProvider>
    <GameLayout
      showHome
      players={players}
      nickname={nickname}
      stage={stage}
      roundAuthor={roundAuthor}
      scores={scores}
      submittedNicknames={submittedNicks}
    >
      {(stage === STAGES.WRITING || stage === STAGES.WAITING) && (
        <WritingStage
          roomCode={code}
          nickname={nickname}
          intervalSec={intervalSec}
          serverTimeLeft={serverTimeLeft}
          submitted={submitted}
          submitInfo={submitInfo}
          onSubmit={handleSubmit}
          isSpectator={isSpectator}
          spectatorStories={spectatorStories}
        />
      )}

      {stage === STAGES.VOTING && currentRound && (
        <VotingStage
          roomCode={code}
          nickname={nickname}
          currentRound={currentRound}
          votes={votes}
          reactions={reactions}
          myVote={myVote}
          myBonus={myBonus}
          voteSec={voteSec}
          serverTimeLeft={serverTimeLeft}
          onVote={handleVote}
          isSpectator={isSpectator}
        />
      )}

      {stage === STAGES.RESULT && roundResult && (
        <RoundResultStage
          roundResult={roundResult}
          isCreator={isCreator}
          onNext={() => nextRound({ roomCode: code, nickname })}
          scores={scores}
          isSpectator={isSpectator}
        />
      )}

      {stage === STAGES.FINISHED && (
        <FinishedStage
          results={results}
          nickname={nickname}
          onHome={() => navigate('/')}
          perPlayerStats={perPlayerStats}
          allRounds={allRounds}
        />
      )}

      {/* Loading */}
      {![STAGES.WRITING, STAGES.WAITING, STAGES.VOTING, STAGES.RESULT, STAGES.FINISHED].includes(stage) && (
        <div className="flex flex-col items-center gap-4">
          <div className="w-14 h-14 rounded-full border-[3px] border-t-transparent animate-spin"
            style={{ borderColor: `${C.purple}55`, borderTopColor: C.purple }} />
          <p className="font-display font-black text-sm tracking-widest" style={{ color: C.muted }}>ЗАГРУЗКА…</p>
        </div>
      )}

      {showEmoji && (
        <EmojiBar
          onEmoji={emoji => sendEmoji({ roomCode: code, nickname, emoji })}
          flash={emojiFlash}
        />
      )}
    </GameLayout>
    </AudioProvider>
  )
}

// VotingStage — reactions, first-guesser badge, streak bonus, spectator
import React, { useState } from 'react'
import TimerBar from '../../components/ui/TimerBar'
import RoundBadge from '../../components/game/RoundBadge'
import { useLang } from '../../hooks/useLang'
import { useTimer } from '../../hooks/useTimer'
import { sendReaction } from '../../services/socket'
import { AVATARS, C } from '../../utils/constants'

const REACTION_EMOJIS = ['😂', '🤯', '😱', '🔥', '👏', '💀']

// ── Reaction bar (shown under each story tile) ────────────────────────────────
function ReactionBar({ storyId, roomCode, nickname, reactions, isAuthor }) {
  const myReaction = reactions.find(r => r.voter === nickname && r.storyId === storyId)

  function react(emoji) {
    sendReaction({ roomCode, nickname, storyId, emoji })
  }

  // Group counts
  const counts = {}
  for (const r of reactions.filter(r => r.storyId === storyId)) {
    counts[r.emoji] = (counts[r.emoji] ?? 0) + 1
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap mt-2">
      {/* Quick reaction buttons — hidden for author */}
      {!isAuthor && REACTION_EMOJIS.map(em => (
        <button key={em}
          onClick={() => react(em)}
          className="text-sm px-2 py-0.5 rounded-full transition-all hover:scale-125 active:scale-90"
          style={{
            background: myReaction?.emoji === em ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.07)',
            boxShadow: myReaction?.emoji === em ? '0 0 8px rgba(255,255,255,0.3)' : 'none',
          }}>
          {em}
          {counts[em] ? <span className="ml-0.5 text-xs font-bold" style={{ color: C.dim }}>{counts[em]}</span> : null}
        </button>
      ))}

      {/* Author sees all reactions as floating badges */}
      {isAuthor && Object.entries(counts).map(([em, cnt]) => (
        <span key={em} className="text-sm px-2 py-0.5 rounded-full animate-pop-in"
          style={{ background: 'rgba(255,255,255,0.1)', color: '#fff' }}>
          {em} {cnt}
        </span>
      ))}
    </div>
  )
}

// ── Bonus toast ───────────────────────────────────────────────────────────────
function BonusToast({ bonus, nickname }) {
  if (!bonus) return null
  return (
    <div className="flex flex-col items-center gap-1 py-2 animate-bounce-in text-center">
      {bonus.isFirst && (
        <div className="font-display font-black text-sm animate-tada" style={{ color: C.yellowL }}>
          🥇 ДЕТЕКТИВ РАУНДА! +{bonus.points} очков
        </div>
      )}
      {bonus.streakBonus && (
        <div className="font-display font-black text-sm animate-wiggle" style={{ color: C.orange }}>
          🔥 ДЕТЕКТИВ В УДАРЕ! (стрик {bonus.streak})
        </div>
      )}
    </div>
  )
}

// ── Vote tile ─────────────────────────────────────────────────────────────────
function VoteTile({ story, idx, chosen, disabled, voteCount, onVote, isSpectator,
                    storyId, roomCode, nickname, reactions, isAuthor }) {
  return (
    <div className="flex flex-col rounded-2xl overflow-hidden"
      style={chosen ? {
        background: 'rgba(253,224,71,0.12)',
        boxShadow: `0 0 24px rgba(253,224,71,0.4), 0 0 0 1px rgba(253,224,71,0.4)`,
      } : isSpectator && story.truth !== undefined ? {
        background: story.truth ? 'rgba(74,222,128,0.08)' : 'rgba(248,113,113,0.08)',
        boxShadow: `0 0 0 1px ${story.truth ? C.greenL + '44' : C.red + '44'}`,
      } : {
        background: 'rgba(255,255,255,0.05)',
        boxShadow: '0 0 0 1px rgba(255,255,255,0.07)',
      }}>
      <button
        onClick={() => !isSpectator && onVote(story.id)}
        disabled={disabled || isSpectator}
        className="w-full text-left flex items-start gap-3 p-4 transition-all duration-200"
        style={{ cursor: isSpectator ? 'default' : disabled ? 'not-allowed' : 'pointer',
                 opacity: disabled && !chosen ? 0.4 : 1 }}>
        <div className="w-9 h-9 rounded-xl flex items-center justify-center font-display font-black text-sm flex-shrink-0 mt-0.5"
          style={chosen
            ? { background: C.yellowL, color: '#1a0848' }
            : isSpectator && story.truth !== undefined
              ? { background: story.truth ? C.greenL + '33' : C.red + '33', color: story.truth ? C.greenL : C.red }
              : { background: `${C.purple}44`, boxShadow: `0 0 0 1px ${C.purple}55`, color: '#fff' }}>
          {isSpectator && story.truth !== undefined ? (story.truth ? '✓' : '✕') : (chosen ? '✓' : idx + 1)}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-display font-bold text-sm leading-relaxed" style={{ color: '#fff' }}>{story.text}</p>
          {voteCount > 0 && (
            <div className="flex items-center gap-1.5 mt-1.5">
              <span className="font-mono font-bold text-xs" style={{ color: C.yellowL }}>🗳 {voteCount}</span>
            </div>
          )}
        </div>
        {chosen && <span className="text-xl flex-shrink-0 mt-1" style={{ color: C.yellowL }}>✓</span>}
      </button>

      {/* Reaction bar */}
      <div className="px-4 pb-3">
        <ReactionBar
          storyId={story.id} roomCode={roomCode} nickname={nickname}
          reactions={reactions} isAuthor={isAuthor} />
      </div>
    </div>
  )
}

// ── VotingStage ───────────────────────────────────────────────────────────────
export default function VotingStage({
  roomCode, nickname, currentRound, votes, myVote, voteSec,
  onVote, isSpectator, reactions = [], myBonus, serverTimeLeft,
}) {
  const { t } = useLang()
  const isAuthor = currentRound.author === nickname
  const canVote  = !isAuthor && !isSpectator
  const { left, isUrgent } = useTimer(voteSec, serverTimeLeft ?? voteSec, canVote && !myVote, null)
  const authorAv = AVATARS[currentRound.roundIndex % AVATARS.length]

  return (
    <div className="w-full max-w-lg flex flex-col gap-5 animate-slide-up">

      {/* Spectator badge */}
      {isSpectator && (
        <div className="flex justify-center">
          <span className="pill text-white animate-pulse-soft"
            style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', boxShadow: '0 4px 16px rgba(99,102,241,0.5)' }}>
            👁️ ЗРИТЕЛЬ — видишь всё
          </span>
        </div>
      )}

      <div className="flex items-center justify-between">
        <RoundBadge index={currentRound.roundIndex} total={currentRound.totalRounds} />
        {isUrgent && !isSpectator && <span className="font-display font-black text-xs animate-pulse" style={{ color: C.red }}>⚡ {t('voteUrgent')}</span>}
      </div>

      {/* Author avatar */}
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="relative">
          <div className="absolute inset-0 rounded-full animate-glow-pulse"
            style={{ background: `${authorAv.color}44`, transform: 'scale(1.5)', filter: 'blur(16px)' }} />
          <div className="relative w-20 h-20 rounded-full flex items-center justify-center"
            style={{ background: `radial-gradient(circle at 35% 30%,${authorAv.color},${authorAv.color}99)`,
                     border: `4px solid ${authorAv.color}88`, boxShadow: `0 8px 24px ${authorAv.color}55` }}>
            <span className="text-4xl">{authorAv.emoji}</span>
          </div>
        </div>
        <p className="font-display font-black text-lg text-shadow">{t('storiesOf')}</p>
        <p className="font-display font-black text-2xl text-shadow" style={{ color: C.yellowL }}>{currentRound.author}</p>
      </div>

      {/* Timer — shared server time */}
      {!isSpectator && <TimerBar left={left} total={voteSec} label={t('voteTime')} />}

      {/* Bonus notification */}
      {myBonus && <BonusToast bonus={myBonus} nickname={nickname} />}

      {/* Stories */}
      <div className="flex flex-col gap-3">
        {isAuthor ? (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <div className="text-6xl animate-pulse-soft">👀</div>
            <div className="font-display font-black text-lg">{t('yourStories')}</div>
            <p className="font-body text-sm" style={{ color: C.muted }}>{t('watchOthers')}</p>
            {/* Show stories with reaction bars for author */}
            {currentRound.stories.map(s => (
              <div key={s.id} className="w-full p-4 rounded-2xl text-left" style={{ background: 'rgba(255,255,255,0.05)' }}>
                <p className="font-body text-sm" style={{ color: '#fff' }}>{s.text}</p>
                <ReactionBar storyId={s.id} roomCode={roomCode} nickname={nickname}
                  reactions={reactions} isAuthor={true} />
              </div>
            ))}
            {votes.length > 0 && (
              <div className="flex flex-wrap gap-2 justify-center mt-2">
                {votes.map(v => (
                  <span key={v.voter} className="pill animate-scale-in"
                    style={{ background: `${C.green}22`, color: C.greenL, boxShadow: `0 0 0 1px ${C.green}44` }}>
                    ✓ {v.voter}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            <p className="font-body text-sm text-center" style={{ color: C.muted }}>
              {isSpectator ? 'Наблюдаешь за голосованием — ты видишь правду' :
                <>Какая история — <span className="font-black" style={{ color: C.greenL }}>правда</span>?</>}
            </p>
            {currentRound.stories.map((s, idx) => (
              <VoteTile key={s.id} story={s} idx={idx}
                chosen={myVote === s.id}
                disabled={!!myVote && myVote !== s.id}
                voteCount={votes.filter(v => v.storyId === s.id).length}
                onVote={onVote} isSpectator={isSpectator}
                storyId={s.id} roomCode={roomCode} nickname={nickname}
                reactions={reactions} isAuthor={false} />
            ))}

            {votes.length > 0 && (
              <div className="flex flex-wrap gap-2 items-center pt-1">
                <span className="font-display font-black text-xs tracking-wider uppercase" style={{ color: C.dim }}>{t('voted')}:</span>
                {votes.map(v => (
                  <span key={v.voter} className="pill animate-scale-in text-xs"
                    style={{ background: `${C.purple}25`, boxShadow: `0 0 0 1px ${C.purple}44`, color: '#d8b4fe' }}>
                    {v.voter}
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

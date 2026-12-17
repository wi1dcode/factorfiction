// FinishedStage — confetti + win audio + share + round replay
import React, { useEffect, useState } from 'react'
import { useLang } from '../../hooks/useLang'
import { useAudio } from '../../components/ui/AudioContext'
import { useConfetti } from '../../hooks/useConfetti'
import { C, AVATARS, MEDALS } from '../../utils/constants'

// ── Share button ──────────────────────────────────────────────────────────────
function ShareButton({ results, nickname, myStats }) {
  const [copied, setCopied] = useState(false)
  const rank = results.findIndex(r => r.nickname === nickname) + 1

  function buildText() {
    const correct = myStats?.correct ?? 0
    const total   = myStats?.total   ?? 0
    return (
      `🎭 FactorFiction — Правда или Ложь?\n\n` +
      `Я угадал ${correct} из ${total} историй!\n` +
      `Место: ${rank} из ${results.length} ${MEDALS[rank - 1] || ''}\n` +
      `Очки: ${results.find(r => r.nickname === nickname)?.score ?? 0}\n\n` +
      `Попробуй сам: ${window.location.origin}`
    )
  }

  async function handle() {
    const text = buildText()
    if (navigator.share) {
      try { await navigator.share({ title: 'FactorFiction', text }); return } catch {}
    }
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2500)
    }).catch(() => {})
  }

  return (
    <button onClick={handle} className="btn-purple w-full py-3 text-base rounded-2xl gap-2">
      {copied ? '✅ Скопировано!' : '📤 Поделиться результатом'}
    </button>
  )
}

// ── Round Replay viewer ───────────────────────────────────────────────────────
function RoundReplay({ allRounds }) {
  const [open, setOpen]   = useState(false)
  const [round, setRound] = useState(0)

  if (!allRounds?.length) return null
  const r = allRounds[round]

  return (
    <div>
      <button onClick={() => setOpen(o => !o)}
        className="btn-ghost w-full py-3 text-sm rounded-2xl gap-2">
        {open ? '▲ Скрыть реплей' : '📜 Реплей раунда'}
      </button>

      {open && (
        <div className="mt-3 flex flex-col gap-3 animate-slide-down">
          {/* Round selector */}
          <div className="flex gap-2 flex-wrap justify-center">
            {allRounds.map((_, i) => (
              <button key={i} onClick={() => setRound(i)}
                className="px-3 py-1.5 rounded-xl font-display font-black text-xs transition-all"
                style={i === round ? {
                  background: `linear-gradient(135deg,${C.purple},${C.pink})`,
                  color: '#fff',
                } : { background: 'rgba(255,255,255,0.07)', color: C.muted }}>
                {r.author ? `Раунд ${i + 1}` : `#${i + 1}`}
              </button>
            ))}
          </div>

          {/* Stories for this round */}
          <div className="p-4 rounded-2xl flex flex-col gap-3"
            style={{ background: 'rgba(255,255,255,0.04)' }}>
            <p className="font-display font-black text-sm" style={{ color: C.yellowL }}>
              Истории: {r.author}
            </p>
            {r.stories?.map(s => (
              <div key={s.id} className="flex flex-col gap-2 p-3 rounded-xl"
                style={{
                  background: s.truth ? 'rgba(52,211,153,0.09)' : 'rgba(239,68,68,0.09)',
                  boxShadow: `0 0 0 1px ${s.truth ? C.greenL : C.red}22`,
                }}>
                <div className="flex items-center gap-2">
                  <span className="pill text-xs font-black"
                    style={{ background: s.truth ? `${C.greenL}25` : `${C.red}25`, color: s.truth ? C.greenL : C.red }}>
                    {s.truth ? '✓ ПРАВДА' : '✕ ЛОЖЬ'}
                  </span>
                </div>
                <p className="font-body text-sm" style={{ color: '#fff' }}>{s.text}</p>
                {/* Votes */}
                <div className="flex flex-wrap gap-1.5">
                  {r.votes?.filter(v => v.storyId === s.id).map(v => (
                    <span key={v.voter} className="pill text-xs"
                      style={v.correct
                        ? { background: `${C.green}18`, color: C.greenL }
                        : { background: `${C.red}18`,   color: C.red }}>
                      {v.voter} {v.correct ? '✅' : '❌'}
                      {v.bonus?.isFirst    && ' 🥇'}
                      {v.bonus?.streakBonus && ' 🔥'}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function FinishedStage({ results, nickname, onHome, perPlayerStats, allRounds }) {
  const { t }    = useLang()
  const audio    = useAudio()
  const confetti = useConfetti()

  const sorted  = [...results].sort((a, b) => b.score - a.score)
  const myStats = perPlayerStats?.[nickname]
  const myRank  = sorted.findIndex(r => r.nickname === nickname)
  const isWinner = myRank === 0

  const [displayed, setDisplayed] = useState(sorted.map(() => 0))

  useEffect(() => {
    // Win audio + confetti
    audio.win()
    if (isWinner) {
      setTimeout(() => confetti.fire({ burst: true, count: 180 }), 400)
    } else {
      confetti.fire({ count: 80 })
    }

    // Tally animation
    let frame = 0
    const id = setInterval(() => {
      frame++
      const ease = 1 - Math.pow(1 - Math.min(frame / 60, 1), 3)
      setDisplayed(sorted.map(r => Math.round(r.score * ease)))
      if (frame >= 60) clearInterval(id)
    }, 30)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="w-full max-w-md flex flex-col gap-6 animate-slide-up">

      <div className="text-center">
        <div className="text-7xl mb-3 animate-tada">🏆</div>
        <h2 className="font-display font-black text-3xl text-shadow">{t('gameOver')}</h2>
        <p className="font-body text-sm mt-1" style={{ color: C.muted }}>{t('bestDetective')}</p>
      </div>

      {/* My mini stats */}
      {myStats && (
        <div className="flex items-center justify-around px-5 py-4 rounded-2xl animate-bounce-in"
          style={{ background: 'rgba(139,92,246,0.15)', boxShadow: '0 0 0 1px rgba(139,92,246,0.3)' }}>
          <div className="text-center">
            <div className="font-mono font-black text-3xl" style={{ color: C.yellowL }}>
              {myStats.correct}/{myStats.total}
            </div>
            <div className="font-display text-xs" style={{ color: C.muted }}>угадано</div>
          </div>
          <div className="text-center">
            <div className="font-mono font-black text-3xl" style={{ color: C.greenL }}>
              {myRank === 0 ? '🥇' : myRank === 1 ? '🥈' : myRank === 2 ? '🥉' : `#${myRank + 1}`}
            </div>
            <div className="font-display text-xs" style={{ color: C.muted }}>место</div>
          </div>
          <div className="text-center">
            <div className="font-mono font-black text-3xl" style={{ color: C.purple }}>
              {sorted[myRank]?.score ?? 0}
            </div>
            <div className="font-display text-xs" style={{ color: C.muted }}>очков</div>
          </div>
        </div>
      )}

      {/* Winner highlight */}
      {sorted[0] && (
        <div className="flex flex-col items-center gap-3 py-2">
          <div className="relative">
            <div className="absolute inset-0 rounded-full animate-glow-pulse"
              style={{ background: `${C.yellowL}44`, transform: 'scale(1.6)', filter: 'blur(20px)' }} />
            <div className="relative w-24 h-24 rounded-full flex items-center justify-center text-5xl"
              style={{ background: `radial-gradient(circle at 35% 30%,${AVATARS[0].color},${AVATARS[0].color}99)`,
                       border: `4px solid ${AVATARS[0].color}88`, boxShadow: `0 8px 32px ${AVATARS[0].color}66` }}>
              {AVATARS[0].emoji}
            </div>
          </div>
          <div className="text-center">
            <div className="text-5xl mb-1">🥇</div>
            <p className="font-display font-black text-2xl text-gradient-gold">{sorted[0].nickname}</p>
            <p className="font-body text-sm" style={{ color: C.muted }}>{sorted[0].score} {t('points')}</p>
          </div>
          {sorted[0].nickname === nickname && (
            <span className="pill animate-wiggle font-black" style={{ background: C.yellowL, color: '#1a0848' }}>
              {t('itsYou')}
            </span>
          )}
        </div>
      )}

      {/* Leaderboard */}
      <div className="flex flex-col gap-2">
        {sorted.map((r, i) => {
          const isMe     = r.nickname === nickname
          const isLeader = i === 0
          const av       = AVATARS[i % AVATARS.length]
          const stats    = perPlayerStats?.[r.nickname]
          return (
            <div key={r.nickname}
              className="flex items-center gap-3 px-3 py-3 rounded-2xl transition-all animate-slide-up"
              style={{
                animationDelay: `${i * 0.06}s`,
                background: isMe ? 'rgba(139,92,246,0.18)' : isLeader ? 'rgba(253,224,71,0.1)' : 'rgba(255,255,255,0.04)',
                boxShadow: isMe ? '0 0 20px rgba(139,92,246,0.2)' : 'none',
              }}>
              <span className="text-2xl w-8 text-center flex-shrink-0">{MEDALS[i] || `${i + 1}`}</span>
              <div className="w-10 h-10 rounded-full flex items-center justify-center text-xl flex-shrink-0"
                style={{ background: `radial-gradient(circle at 35% 30%,${av.color},${av.color}99)`, border: `2px solid ${av.color}66` }}>
                {av.emoji}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-display font-bold text-sm truncate"
                  style={{ color: isMe ? '#c4b5fd' : isLeader ? C.yellowL : '#fff' }}>
                  {r.nickname}{isMe ? ` (${t('you')})` : ''}
                </p>
                {stats && (
                  <p className="font-display text-xs" style={{ color: C.dim }}>
                    {stats.correct}/{stats.total} угаданий
                  </p>
                )}
              </div>
              <div className="font-mono font-bold text-lg tabular-nums flex-shrink-0" style={{ color: isLeader ? C.yellowL : '#fff' }}>
                {displayed[i]}
                <span className="font-display text-xs ml-1" style={{ color: C.muted }}>{t('pts')}</span>
              </div>
            </div>
          )
        })}
      </div>

      {/* Round replay */}
      <RoundReplay allRounds={allRounds} />

      {/* Actions */}
      <div className="flex flex-col gap-3">
        <ShareButton results={sorted} nickname={nickname} myStats={myStats} />
        <button onClick={onHome} className="btn-ghost w-full py-4 text-xl rounded-2xl">
          {t('goHome')}
        </button>
      </div>
    </div>
  )
}

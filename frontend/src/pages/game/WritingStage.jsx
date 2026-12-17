// WritingStage — server-authoritative timer + typing indicator + audio
import React, { useState, useEffect, useRef } from 'react'
import TimerBar from '../../components/ui/TimerBar'
import { useLang } from '../../hooks/useLang'
import { useTimer } from '../../hooks/useTimer'
import { useSocket } from '../../hooks/useSocket'
import { useAudio } from '../../components/ui/AudioContext'
import { syncTimer, getSocket } from '../../services/socket'
import { SOCKET_EVENTS as E, C } from '../../utils/constants'

// ── Typing dots animation ─────────────────────────────────────────────────────
function TypingDots() {
  return (
    <span className="inline-flex items-end gap-[3px] h-4">
      {[0, 1, 2].map(i => (
        <span key={i} className="w-1.5 h-1.5 rounded-full animate-bounce"
          style={{ background: C.muted, animationDelay: `${i * 0.15}s` }} />
      ))}
    </span>
  )
}

// ── Typing indicator bar ──────────────────────────────────────────────────────
function TypingIndicator({ typing, myNickname }) {
  const names = [...typing].filter(n => n !== myNickname)
  if (!names.length) return null
  return (
    <div className="flex items-center gap-2 text-xs font-display" style={{ color: C.dim }}>
      <TypingDots />
      <span>{names.slice(0, 3).join(', ')} печатает{names.length > 1 ? 'ют' : ''}…</span>
    </div>
  )
}

// ── Main stage ────────────────────────────────────────────────────────────────
export default function WritingStage({
  roomCode, nickname, intervalSec, submitted, submitInfo,
  onSubmit, isSpectator, spectatorStories, serverTimeLeft,
}) {
  const [truth, setTruth] = useState('')
  const [lie,   setLie]   = useState('')
  const [error, setError] = useState('')
  const [syncedLeft, setSyncedLeft] = useState(serverTimeLeft ?? intervalSec)
  const [typing, setTyping] = useState(new Set()) // nicknames currently typing

  const { t }   = useLang()
  const audio   = useAudio()
  const prevLeft = useRef(syncedLeft)
  const typingTimers = useRef({})
  const emitTypingRef = useRef(null)

  // Sync timer from server
  useEffect(() => { syncTimer({ roomCode }) }, [roomCode])

  useSocket({
    [E.TIMER_SYNC]: ({ timeLeft }) => setSyncedLeft(timeLeft),
    [E.PLAYER_TYPING]: ({ nickname: n }) => {
      if (n === nickname) return
      setTyping(prev => new Set([...prev, n]))
      // Auto-remove after 2.5s
      clearTimeout(typingTimers.current[n])
      typingTimers.current[n] = setTimeout(() => {
        setTyping(prev => { const s = new Set(prev); s.delete(n); return s })
      }, 2500)
    },
  })

  // Timer — always active, plays tick sounds
  const { left, isUrgent } = useTimer(intervalSec, syncedLeft, true, () => {
    if (!submitted && !isSpectator && truth.trim() && lie.trim()) {
      onSubmit(truth.trim(), lie.trim())
    }
  })

  // Tick sounds
  useEffect(() => {
    if (left === prevLeft.current) return
    prevLeft.current = left
    if (isUrgent && left > 0) audio.urgentTick()
    else if (left > 0 && left % 10 === 0) audio.tick()
  }, [left])

  // Debounced typing emit
  function emitTyping() {
    clearTimeout(emitTypingRef.current)
    emitTypingRef.current = setTimeout(() => {
      getSocket().emit('typing', { roomCode, nickname })
    }, 200)
  }

  function handleSubmit() {
    if (!truth.trim() || !lie.trim()) { setError(t('errBothFields')); return }
    setError('')
    onSubmit(truth.trim(), lie.trim())
  }

  // ── Spectator ───────────────────────────────────────────────────────────────
  if (isSpectator) {
    const grouped = {}
    if (spectatorStories) {
      for (const s of spectatorStories) {
        if (!grouped[s.author]) grouped[s.author] = []
        grouped[s.author].push(s)
      }
    }
    return (
      <div className="w-full max-w-lg flex flex-col gap-6 animate-slide-up">
        <div className="flex justify-center">
          <span className="pill text-white animate-pulse-soft"
            style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', boxShadow: '0 4px 16px rgba(99,102,241,0.5)' }}>
            👁️ ЗРИТЕЛЬ
          </span>
        </div>
        <div className="text-center">
          <div className="text-5xl mb-2 animate-float">👁️</div>
          <h2 className="font-display font-black text-2xl text-shadow">{t('writingPhase')}</h2>
          <p className="font-body text-sm mt-1" style={{ color: C.muted }}>Игроки пишут истории</p>
        </div>
        <TimerBar left={left} total={intervalSec} label={t('timeLeft')} />
        <SubmitProgress submitInfo={submitInfo} />
        {Object.keys(grouped).length > 0 && (
          <div className="flex flex-col gap-3">
            {Object.entries(grouped).map(([author, stories]) => (
              <div key={author} className="p-4 rounded-2xl" style={{ background: 'rgba(255,255,255,0.05)' }}>
                <p className="font-display font-black text-sm mb-2" style={{ color: C.yellowL }}>{author}</p>
                {stories.map(s => (
                  <div key={s.id} className="flex items-start gap-2 mb-1">
                    <span className="text-sm flex-shrink-0" style={{ color: s.is_truth ? C.greenL : C.red }}>
                      {s.is_truth ? '✓' : '✕'}
                    </span>
                    <p className="font-body text-sm" style={{ color: C.muted }}>{s.text}</p>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        <TypingIndicator typing={typing} myNickname={nickname} />
      </div>
    )
  }

  // ── Player ──────────────────────────────────────────────────────────────────
  return (
    <div className="w-full max-w-lg flex flex-col gap-6 animate-slide-up">
      <div className="text-center">
        <div className="text-6xl mb-3 animate-float">✍️</div>
        <h2 className="font-display font-black text-3xl text-shadow">{t('writingPhase')}</h2>
        <p className="font-body text-sm mt-1.5" style={{ color: C.muted }}>
          {t('hiNick')} <span className="font-black" style={{ color: C.yellowL }}>{nickname}</span>!
        </p>
      </div>

      {/* Single timer — always running */}
      <TimerBar left={left} total={intervalSec} label={isUrgent ? t('hurry') : t('timeLeft')} />

      {!submitted ? (
        <div className="flex flex-col gap-5">
          <p className="font-body text-sm text-center leading-relaxed" style={{ color: C.muted }}>
            Напиши одну{' '}
            <span className="font-black" style={{ color: C.greenL }}>правду</span> и одну{' '}
            <span className="font-black" style={{ color: C.red }}>ложь</span> о себе
          </p>

          {error && (
            <div className="px-4 py-3 rounded-2xl font-display font-black text-sm text-center animate-shake"
              style={{ background: `${C.red}18`, boxShadow: `0 0 0 1px ${C.red}44`, color: '#fca5a5' }}>
              {error}
            </div>
          )}

          <div>
            <label className="font-display font-black text-xs tracking-wider uppercase mb-2 block"
              style={{ color: C.greenL }}>{t('truthLabel')}</label>
            <textarea className="inp resize-none" rows={3}
              placeholder={t('truthPlaceholder')} value={truth}
              style={{ boxShadow: truth ? `0 0 0 1px ${C.greenL}44, inset 0 2px 8px rgba(0,0,0,0.3)` : undefined }}
              onChange={e => { setTruth(e.target.value); setError(''); emitTyping() }} />
          </div>

          <div>
            <label className="font-display font-black text-xs tracking-wider uppercase mb-2 block"
              style={{ color: C.red }}>{t('lieLabel')}</label>
            <textarea className="inp resize-none" rows={3}
              placeholder={t('liePlaceholder')} value={lie}
              style={{ boxShadow: lie ? `0 0 0 1px ${C.red}44, inset 0 2px 8px rgba(0,0,0,0.3)` : undefined }}
              onChange={e => { setLie(e.target.value); setError(''); emitTyping() }} />
          </div>

          {/* Typing indicator */}
          <TypingIndicator typing={typing} myNickname={nickname} />

          <button onClick={handleSubmit} disabled={!truth.trim() || !lie.trim()}
            className="btn-green w-full py-4 text-xl rounded-2xl">
            {t('ready2')}
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-5 text-center py-4">
          <div className="text-6xl animate-scale-in">⏳</div>
          <div className="font-display font-black text-xl">{t('storiesSent')}</div>
          <p className="font-body text-sm" style={{ color: C.muted }}>{t('waitOthers')}</p>
          <SubmitProgress submitInfo={submitInfo} />
          <TypingIndicator typing={typing} myNickname={nickname} />
        </div>
      )}
    </div>
  )
}

function SubmitProgress({ submitInfo }) {
  if (!submitInfo) return null
  return (
    <>
      <div className="flex gap-3 justify-center">
        {Array.from({ length: submitInfo.total }).map((_, i) => (
          <div key={i} className="w-5 h-5 rounded-full transition-all duration-500"
            style={{
              background: i < submitInfo.submitted ? C.greenL : 'rgba(255,255,255,0.12)',
              boxShadow:  i < submitInfo.submitted ? `0 0 12px ${C.greenL}` : 'none',
              transform:  i < submitInfo.submitted ? 'scale(1.3)' : 'scale(1)',
            }} />
        ))}
      </div>
      <div className="font-mono font-bold text-lg" style={{ color: C.yellowL }}>
        {submitInfo.submitted} / {submitInfo.total}
      </div>
    </>
  )
}

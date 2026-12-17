import React, { useState, useEffect, useRef } from 'react'
import { EMOJIS, C } from '../../utils/constants'

// ── Floating emoji — random position across entire screen ────────────────────
function FloatingEmoji({ emoji, id, from, onDone }) {
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    // Spread across the whole screen width
    const startX = 10 + Math.random() * 80   // 10%–90% of screen
    const drift  = (Math.random() - 0.5) * 200  // ±100px horizontal drift

    el.style.left = `${startX}vw`
    el.style.top  = '100vh'

    const anim = el.animate([
      { transform: 'translateY(0) scale(0)',   opacity: 0 },
      { transform: 'translateY(-25vh) scale(1.4)', opacity: 1,  offset: 0.15 },
      { transform: `translateY(-70vh) translateX(${drift * 0.5}px) scale(1)`, opacity: 0.9, offset: 0.7 },
      { transform: `translateY(-100vh) translateX(${drift}px) scale(0.6)`, opacity: 0 },
    ], {
      duration: 2600 + Math.random() * 600,
      easing: 'cubic-bezier(0.25,0.46,0.45,0.94)',
      fill: 'forwards',
    })

    anim.onfinish = onDone
  }, [])

  return (
    <div ref={ref}
      className="fixed z-[100] pointer-events-none select-none flex flex-col items-center gap-0.5"
      style={{ position: 'fixed', bottom: 0 }}>
      <span className="text-5xl" style={{ filter: 'drop-shadow(0 4px 12px rgba(0,0,0,0.5))' }}>
        {emoji}
      </span>
      {from && (
        <span className="font-display font-black text-xs px-2 py-0.5 rounded-full text-white"
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)', fontSize: 10 }}>
          {from}
        </span>
      )}
    </div>
  )
}

export default function EmojiBar({ onEmoji, flash }) {
  const [open, setOpen]         = useState(false)
  const [floating, setFloating] = useState([])  // { id, emoji, from }

  // Add floating emoji for self + others (via flash)
  function spawnFloat(emoji, from) {
    const count = 3 + Math.floor(Math.random() * 3)   // 3–5 copies
    const newOnes = Array.from({ length: count }, (_, k) => ({
      id: `${Date.now()}-${k}`,
      emoji,
      from: k === 0 ? from : null,  // only show name on first one
    }))
    setFloating(prev => [...prev, ...newOnes])
  }

  function removeFloat(id) {
    setFloating(prev => prev.filter(p => p.id !== id))
  }

  function handleEmoji(em) {
    onEmoji(em)
    setOpen(false)
    spawnFloat(em, null)  // own emoji — no label
  }

  // When others send emoji (flash) — spawn on screen for everyone
  useEffect(() => {
    if (!flash) return
    spawnFloat(flash.emoji, flash.from)
  }, [flash?.key])

  return (
    <>
      {/* Full-screen floating emojis */}
      {floating.map(f => (
        <FloatingEmoji key={f.id} id={f.id} emoji={f.emoji} from={f.from}
          onDone={() => removeFloat(f.id)} />
      ))}

      {/* Emoji picker + button — right, above footer (~72px) */}
      <div className="fixed bottom-[72px] right-4 z-40 flex flex-col items-end gap-2">
        {open && (
          <div className="glass animate-slide-up p-3 grid grid-cols-4 gap-1.5" style={{ minWidth: 200 }}>
            {EMOJIS.map(em => (
              <button key={em} onClick={() => handleEmoji(em)}
                className="w-12 h-12 text-2xl rounded-xl flex items-center justify-center transition-all hover:scale-125 active:scale-90 hover:bg-white/10">
                {em}
              </button>
            ))}
          </div>
        )}

        <button onClick={() => setOpen(o => !o)}
          className="w-14 h-14 rounded-full text-2xl transition-all hover:scale-110 active:scale-90 animate-pulse-soft"
          style={{
            background: `linear-gradient(135deg,${C.purple},${C.purpleD})`,
            boxShadow: `0 4px 20px ${C.purple}66, 0 0 0 1px rgba(255,255,255,0.15)`,
            zIndex: 41,
          }}>
          {open ? '✕' : '😀'}
        </button>
      </div>
    </>
  )
}

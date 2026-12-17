/**
 * useGameAudio — Web Audio API sound engine.
 * No external deps, synthesizes all sounds programmatically.
 * Call once at root, pass the returned object down via context or props.
 *
 * Sounds:
 *   tick()          — timer tick (soft click)
 *   urgentTick()    — last 5s loud tick
 *   correct()       — right answer fanfare
 *   wrong()         — wrong answer buzz
 *   drumroll(onEnd) — 2s drum roll → ta-daa (call before reveal)
 *   reveal()        — card flip reveal
 *   win()           — victory jingle
 *   pop()           — emoji pop
 *   join()          — player joined ping
 */

import { useRef, useCallback, useEffect } from 'react'

function getCtx(ctxRef) {
  if (!ctxRef.current) {
    ctxRef.current = new (window.AudioContext || window.webkitAudioContext)()
  }
  // Resume if suspended (browser autoplay policy)
  if (ctxRef.current.state === 'suspended') ctxRef.current.resume()
  return ctxRef.current
}

// ── primitive builders ────────────────────────────────────────────────────────
function playTone(ctx, freq, type, startTime, duration, gainVal = 0.18, fadeOut = true) {
  const osc  = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.type      = type
  osc.frequency.setValueAtTime(freq, startTime)
  gain.gain.setValueAtTime(gainVal, startTime)
  if (fadeOut) gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration)
  osc.start(startTime)
  osc.stop(startTime + duration + 0.01)
}

function playNoise(ctx, startTime, duration, gainVal = 0.06) {
  const bufSize = ctx.sampleRate * duration
  const buf     = ctx.createBuffer(1, bufSize, ctx.sampleRate)
  const data    = buf.getChannelData(0)
  for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1

  const src    = ctx.createBufferSource()
  const filter = ctx.createBiquadFilter()
  const gain   = ctx.createGain()

  src.buffer = buf
  filter.type = 'bandpass'
  filter.frequency.value = 150
  filter.Q.value = 0.5

  src.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)

  gain.gain.setValueAtTime(gainVal, startTime)
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration)
  src.start(startTime)
  src.stop(startTime + duration + 0.01)
}

// ── exported hook ─────────────────────────────────────────────────────────────
export function useGameAudio() {
  const ctxRef     = useRef(null)
  const mutedRef   = useRef(false)
  const volumeRef  = useRef(1.0)

  // Resume context on first user interaction
  useEffect(() => {
    const resume = () => {
      if (ctxRef.current?.state === 'suspended') ctxRef.current.resume()
    }
    window.addEventListener('click', resume, { once: true })
    window.addEventListener('keydown', resume, { once: true })
    return () => {
      window.removeEventListener('click', resume)
      window.removeEventListener('keydown', resume)
    }
  }, [])

  function safe(fn) {
    if (mutedRef.current) return
    try {
      const ctx = getCtx(ctxRef)
      fn(ctx, ctx.currentTime)
    } catch {}
  }

  const tick = useCallback(() => safe((ctx, t) => {
    playTone(ctx, 880, 'sine', t, 0.04, 0.06 * volumeRef.current)
  }), [])

  const urgentTick = useCallback(() => safe((ctx, t) => {
    playTone(ctx, 1100, 'square', t, 0.06, 0.12 * volumeRef.current)
  }), [])

  const correct = useCallback(() => safe((ctx, t) => {
    // Major chord arpeggio: C5 E5 G5
    [[523, 0], [659, 0.1], [784, 0.2], [1047, 0.32]].forEach(([f, dt]) => {
      playTone(ctx, f, 'sine', t + dt, 0.25, 0.22 * volumeRef.current)
    })
  }), [])

  const wrong = useCallback(() => safe((ctx, t) => {
    playTone(ctx, 180, 'sawtooth', t,      0.15, 0.15 * volumeRef.current)
    playTone(ctx, 150, 'sawtooth', t + 0.1, 0.2, 0.12 * volumeRef.current)
  }), [])

  const drumroll = useCallback((onEnd) => safe((ctx, t) => {
    // Rapid snare rolls
    const DURATION = 2.0
    const END      = t + DURATION
    let   now      = t
    let   interval = 0.12

    while (now < END) {
      playNoise(ctx, now, 0.04, 0.08 * volumeRef.current)
      interval = Math.max(0.025, interval * 0.96) // accelerate
      now += interval
    }

    // Ta-daa at the end
    setTimeout(() => {
      safe((c, t2) => {
        [[392, 0], [494, 0.1], [587, 0.2], [784, 0.32]].forEach(([f, dt]) => {
          playTone(c, f, 'sine', t2 + dt, 0.4, 0.25 * volumeRef.current)
        })
      })
      onEnd?.()
    }, DURATION * 1000)
  }), [])

  const reveal = useCallback(() => safe((ctx, t) => {
    // Whoosh + pop
    playTone(ctx, 300, 'sine', t,       0.05, 0.08 * volumeRef.current, false)
    playTone(ctx, 600, 'sine', t + 0.05, 0.12, 0.14 * volumeRef.current)
  }), [])

  const win = useCallback(() => safe((ctx, t) => {
    // Victory fanfare
    const notes = [523, 659, 784, 1047, 1175, 1318]
    notes.forEach((f, i) => {
      playTone(ctx, f, 'sine', t + i * 0.1, 0.35, 0.2 * volumeRef.current)
    })
  }), [])

  const pop = useCallback(() => safe((ctx, t) => {
    playTone(ctx, 700, 'sine', t,       0.05, 0.12 * volumeRef.current)
    playTone(ctx, 900, 'sine', t + 0.04, 0.08, 0.08 * volumeRef.current)
  }), [])

  const join = useCallback(() => safe((ctx, t) => {
    playTone(ctx, 660, 'sine', t,       0.1, 0.10 * volumeRef.current)
    playTone(ctx, 880, 'sine', t + 0.1, 0.1, 0.10 * volumeRef.current)
  }), [])

  const setMuted  = useCallback((v) => { mutedRef.current = v }, [])
  const setVolume = useCallback((v) => { volumeRef.current = Math.max(0, Math.min(1, v)) }, [])

  return { tick, urgentTick, correct, wrong, drumroll, reveal, win, pop, join, setMuted, setVolume }
}

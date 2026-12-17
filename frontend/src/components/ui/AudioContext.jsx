/**
 * AudioContext — provides audio engine to entire game tree.
 * Wrap <Game> with <AudioProvider>, consume with useAudio().
 */
import React, { createContext, useContext } from 'react'
import { useGameAudio } from '../../hooks/useGameAudio'

const Ctx = createContext(null)

export function AudioProvider({ children }) {
  const audio = useGameAudio()
  return <Ctx.Provider value={audio}>{children}</Ctx.Provider>
}

// Returns noop functions if used outside provider (safe fallback)
const NOOP = () => {}
const NOOP_ENGINE = {
  tick: NOOP, urgentTick: NOOP, correct: NOOP, wrong: NOOP,
  drumroll: NOOP, reveal: NOOP, win: NOOP, pop: NOOP, join: NOOP,
  setMuted: NOOP, setVolume: NOOP,
}

export function useAudio() {
  return useContext(Ctx) ?? NOOP_ENGINE
}

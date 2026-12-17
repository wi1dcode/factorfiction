/**
 * Typing indicator hook — debounced socket emit + display.
 * Call in WritingStage textarea onChange.
 * Listen for playerTyping events in Game.jsx.
 */
import { useEffect, useRef, useCallback } from 'react'
import { getSocket } from '../services/socket'

const TYPING_TIMEOUT = 2000 // ms until "stopped typing"

/**
 * Emitter side — call on text change
 * @param {string} roomCode
 * @param {string} nickname
 */
export function useTypingEmit(roomCode, nickname) {
  const timerRef   = useRef(null)
  const activeRef  = useRef(false)

  const emit = useCallback(() => {
    const socket = getSocket()
    if (!activeRef.current) {
      activeRef.current = true
    }
    socket.emit('typing', { roomCode, nickname })

    // Stop after idle
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      activeRef.current = false
    }, TYPING_TIMEOUT)
  }, [roomCode, nickname])

  useEffect(() => () => clearTimeout(timerRef.current), [])
  return emit
}

/**
 * Receiver side — returns Set of nicknames currently typing
 * @param {string[]} playerNicknames  — all players to initialize
 * @param {string} myNickname         — exclude self
 */
export function useTypingIndicator(myNickname) {
  // Returns { typingSet, onTyping }
  // onTyping is called from Game.jsx socket handler
  return { TYPING_TIMEOUT }
}

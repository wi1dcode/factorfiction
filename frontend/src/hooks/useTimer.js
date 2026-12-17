import { useState, useEffect, useRef } from 'react'

/**
 * Server-authoritative timer.
 * totalSec  — total duration from server
 * initialLeft — time remaining when we got the event (server-synced)
 * active    — run only when true
 * onEnd     — called once when reaches 0
 */
export function useTimer(totalSec, initialLeft, active, onEnd) {
  const [left, setLeft] = useState(initialLeft ?? totalSec)
  const onEndRef  = useRef(onEnd)
  const firedRef  = useRef(false)
  const intervalRef = useRef(null)

  // Update callback ref without resetting timer
  useEffect(() => { onEndRef.current = onEnd }, [onEnd])

  // When initialLeft changes (new round / timer sync), reset
  useEffect(() => {
    setLeft(initialLeft ?? totalSec)
    firedRef.current = false
  }, [initialLeft, totalSec])

  useEffect(() => {
    clearInterval(intervalRef.current)
    if (!active) return

    intervalRef.current = setInterval(() => {
      setLeft(prev => {
        if (prev <= 1) {
          clearInterval(intervalRef.current)
          if (!firedRef.current) {
            firedRef.current = true
            onEndRef.current?.()
          }
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => clearInterval(intervalRef.current)
  }, [active, initialLeft])

  const pct      = Math.max(0, Math.min(100, (left / (totalSec || 1)) * 100))
  const isUrgent = pct < 20

  return { left, pct, isUrgent }
}

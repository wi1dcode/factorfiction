/**
 * In-memory rate limiter for socket events.
 * Prevents spam: each socket gets a token bucket per event type.
 *
 * Usage:
 *   const limiter = createRateLimiter({ windowMs: 1000, max: 5 })
 *   if (!limiter.check(socket.id, 'voteStory')) return // drop
 */

function createRateLimiter(rules) {
  // rules: { eventName: { windowMs, max }, ... }
  // OR a single default { windowMs, max }
  const buckets = new Map() // socketId → { eventName → { count, resetAt } }

  return {
    check(socketId, eventName) {
      const rule = rules[eventName] || rules._default || { windowMs: 1000, max: 10 }
      const now  = Date.now()

      if (!buckets.has(socketId)) buckets.set(socketId, {})
      const events = buckets.get(socketId)

      if (!events[eventName] || now > events[eventName].resetAt) {
        events[eventName] = { count: 1, resetAt: now + rule.windowMs }
        return true
      }

      events[eventName].count++
      return events[eventName].count <= rule.max
    },

    // Call on socket disconnect to free memory
    clear(socketId) {
      buckets.delete(socketId)
    },

    // Periodic GC — remove stale entries older than 60s
    gc() {
      const now = Date.now()
      for (const [sid, events] of buckets) {
        let allStale = true
        for (const key of Object.keys(events)) {
          if (events[key].resetAt > now - 60_000) { allStale = false; break }
        }
        if (allStale) buckets.delete(sid)
      }
    },
  }
}

// Game-specific rules (per event, per socket)
const gameLimiter = createRateLimiter({
  _default:      { windowMs: 1000,  max: 10  }, // fallback
  createRoom:    { windowMs: 5000,  max: 3   }, // 3 rooms per 5s
  joinRoom:      { windowMs: 2000,  max: 5   },
  startGame:     { windowMs: 3000,  max: 2   },
  submitStories: { windowMs: 5000,  max: 2   }, // prevent double-submit spam
  voteStory:     { windowMs: 2000,  max: 3   },
  nextRound:     { windowMs: 2000,  max: 2   },
  sendEmoji:     { windowMs: 1000,  max: 4   }, // 4 emojis/sec max
  sendReaction:  { windowMs: 500,   max: 5   },
  syncTimer:     { windowMs: 2000,  max: 3   },
})

// Run GC every 5 minutes
setInterval(() => gameLimiter.gc(), 5 * 60_000)

module.exports = { gameLimiter }

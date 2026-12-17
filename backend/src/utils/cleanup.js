/**
 * Room cleanup cron.
 * Deletes finished rooms older than 2h and stale waiting rooms older than 6h.
 * Runs every 30 minutes.
 */
const db     = require('../db/pool')
const logger = require('../utils/logger')

async function cleanupRooms() {
  try {
    // 1. Finished rooms older than 2 hours
    const [r1] = await db.query(`
      DELETE FROM rooms
      WHERE status = 'finished'
        AND updated_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)
    `)

    // 2. Waiting rooms older than 6 hours (host never started)
    const [r2] = await db.query(`
      DELETE FROM rooms
      WHERE status = 'waiting'
        AND created_at < DATE_SUB(NOW(), INTERVAL 6 HOUR)
    `)

    // 3. Stuck writing/voting rooms older than 4 hours
    const [r3] = await db.query(`
      DELETE FROM rooms
      WHERE status IN ('writing','voting')
        AND updated_at < DATE_SUB(NOW(), INTERVAL 4 HOUR)
    `)

    const total = (r1.affectedRows || 0) + (r2.affectedRows || 0) + (r3.affectedRows || 0)
    if (total > 0) logger.ok(`Cleanup: removed ${total} stale room(s)`)
  } catch (err) {
    logger.error('Room cleanup error:', err.message)
  }
}

function startCleanupCron() {
  // Run immediately on start, then every 30 min
  cleanupRooms()
  const INTERVAL_MS = 30 * 60 * 1000
  const timer = setInterval(cleanupRooms, INTERVAL_MS)
  // Don't block process exit
  if (timer.unref) timer.unref()
  logger.ok('Room cleanup cron started (every 30 min)')
}

module.exports = { startCleanupCron, cleanupRooms }

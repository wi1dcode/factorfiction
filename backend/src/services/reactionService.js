const db = require('../db/pool')

const reactionService = {
  // Save or update reaction (one per voter per story)
  async set(roomId, storyId, voter, emoji) {
    await db.query(
      `INSERT INTO story_reactions (room_id, story_id, voter, emoji)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE emoji = VALUES(emoji), created_at = NOW()`,
      [roomId, storyId, voter, emoji]
    )
  },

  // Get all reactions for current round author's stories
  async getForAuthorStories(roomId, storyIds) {
    if (!storyIds.length) return []
    const placeholders = storyIds.map(() => '?').join(',')
    const [rows] = await db.query(
      `SELECT story_id, voter, emoji FROM story_reactions
       WHERE room_id = ? AND story_id IN (${placeholders})`,
      [roomId, ...storyIds]
    )
    return rows
  },
}

module.exports = reactionService

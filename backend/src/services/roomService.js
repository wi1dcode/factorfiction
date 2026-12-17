const db = require('../db/pool')

const roomService = {
  async findByCode(code) {
    const [rows] = await db.query('SELECT * FROM rooms WHERE code = ?', [code])
    return rows[0] || null
  },

  async create({ code, creator, intervalSec, voteSec }) {
    const [res] = await db.query(
      'INSERT INTO rooms (code, creator, interval_sec, vote_sec) VALUES (?, ?, ?, ?)',
      [code, creator, intervalSec, voteSec]
    )
    return res.insertId
  },

  async setStatus(roomId, status) {
    await db.query('UPDATE rooms SET status = ? WHERE id = ?', [status, roomId])
  },

  async setWriting(roomId) {
    await db.query(
      "UPDATE rooms SET status = 'writing', current_round_index = 0, writing_started_at = NOW() WHERE id = ?",
      [roomId]
    )
  },

  async setVoting(roomId) {
    await db.query(
      "UPDATE rooms SET status = 'voting', current_round_index = 0 WHERE id = ?",
      [roomId]
    )
  },

  async setCreator(roomId, nickname) {
    await db.query('UPDATE rooms SET creator = ? WHERE id = ?', [nickname, roomId])
  },

  async setFinished(roomId) {
    await db.query("UPDATE rooms SET status = 'finished' WHERE id = ?", [roomId])
  },

  async incrementRound(roomId) {
    await db.query(
      'UPDATE rooms SET current_round_index = current_round_index + 1 WHERE id = ?',
      [roomId]
    )
  },

  async setRoundIndex(roomId, idx) {
    await db.query('UPDATE rooms SET current_round_index = ? WHERE id = ?', [idx, roomId])
  },

  async clearGameData(roomId) {
    await db.query('DELETE FROM stories     WHERE room_id = ?', [roomId])
    await db.query('DELETE FROM votes       WHERE room_id = ?', [roomId])
    await db.query('DELETE FROM results     WHERE room_id = ?', [roomId])
    await db.query('DELETE FROM round_order WHERE room_id = ?', [roomId])
    // Reset streaks
    await db.query('UPDATE room_players SET correct_streak = 0 WHERE room_id = ?', [roomId])
  },

  // Returns seconds elapsed since writing started (for timer sync)
  async getWritingElapsed(roomId) {
    const [rows] = await db.query(
      'SELECT TIMESTAMPDIFF(SECOND, writing_started_at, NOW()) AS elapsed FROM rooms WHERE id = ?',
      [roomId]
    )
    return rows[0]?.elapsed ?? 0
  },
}

module.exports = roomService

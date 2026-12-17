-- Run this to add new columns to existing tables
-- Safe to run multiple times (uses IF NOT EXISTS pattern)

USE factorfiction;

-- Spectator mode
ALTER TABLE room_players
  ADD COLUMN IF NOT EXISTS role ENUM('player','spectator') NOT NULL DEFAULT 'player';

-- Per-player streak tracking (in-memory on server is enough, but persist for reconnect)
ALTER TABLE room_players
  ADD COLUMN IF NOT EXISTS correct_streak TINYINT UNSIGNED NOT NULL DEFAULT 0;

-- Timer sync: writing phase started_at for server-authoritative timer
ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS writing_started_at DATETIME NULL;

-- Reaction emoji on stories (room-level broadcast, no need to persist)
-- story_reactions table for audit if desired
CREATE TABLE IF NOT EXISTS story_reactions (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_id    INT UNSIGNED NOT NULL,
  story_id   INT UNSIGNED NOT NULL,
  voter      VARCHAR(64)  NOT NULL,
  emoji      VARCHAR(8)   NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reaction (room_id, story_id, voter),
  FOREIGN KEY (room_id)  REFERENCES rooms(id)   ON DELETE CASCADE,
  FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE
);

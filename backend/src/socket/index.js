const gameController = require('../controllers/gameController')
const { gameLimiter } = require('../middlewares/rateLimiter')
const logger = require('../utils/logger')

module.exports = function initSocket(io) {
  io.on('connection', (socket) => {
    logger.info(`Socket connected: ${socket.id}`)

    // ── Middleware: per-event rate limiting ───────────────────────────────────
    function handle(eventName, fn) {
      socket.on(eventName, (data) => {
        if (!gameLimiter.check(socket.id, eventName)) {
          logger.warn(`Rate limit hit: ${socket.id} → ${eventName}`)
          socket.emit('gameError', { message: 'Слишком много запросов', code: 'RATE_LIMIT' })
          return
        }
        fn(data)
      })
    }

    handle('createRoom',    (d) => gameController.createRoom(d, socket, io))
    handle('joinRoom',      (d) => gameController.joinRoom(d, socket, io))
    handle('leaveRoom',     (d) => gameController.leaveRoom(d, socket, io))
    handle('startGame',     (d) => gameController.startGame(d, socket, io))
    handle('submitStories', (d) => gameController.submitStories(d, socket, io))
    handle('voteStory',     (d) => gameController.voteStory(d, socket, io))
    handle('nextRound',     (d) => gameController.nextRound(d, socket, io))
    handle('sendEmoji',     (d) => gameController.sendEmoji(d, io))
    handle('sendReaction',  (d) => gameController.sendReaction(d, socket, io))
    handle('syncTimer',     (d) => gameController.syncTimer(d, socket))

    // Typing indicator — lightweight, not rate-limited per event (has own debounce on client)
    socket.on('typing', ({ roomCode, nickname } = {}) => {
      socket.to(String(roomCode ?? '').trim().toUpperCase()).emit('playerTyping', { nickname })
    })

    socket.on('disconnect', () => {
      logger.info(`Socket disconnected: ${socket.id}`)
      gameLimiter.clear(socket.id)
      gameController.handleDisconnect(socket.id, io)
    })

    socket.on('error', (err) => {
      logger.error(`Socket error on ${socket.id}:`, err)
    })
  })
}

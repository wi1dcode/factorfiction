import { io } from 'socket.io-client'
import { SOCKET_EVENTS as E } from '../utils/constants'

let _socket = null
// Room we are currently in — re-joined automatically after a reconnect
let _currentRoom = null

export function getSocket() {
  if (!_socket) {
    _socket = io(import.meta.env.VITE_BACKEND_URL || '', {
      transports: ['websocket'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
    })
    // A reconnect gives a new socket id: tell the server who we are again,
    // otherwise we stay "disconnected" and miss every room event.
    _socket.io.on('reconnect', () => {
      if (_currentRoom) _socket.emit(E.JOIN_ROOM, _currentRoom)
    })
  }
  return _socket
}

// ── emit helpers ──────────────────────────────────────────────────────────────
export const createRoom    = (data) => getSocket().emit(E.CREATE_ROOM, data)
export const joinRoom      = (data) => { _currentRoom = { ...data }; getSocket().emit(E.JOIN_ROOM, data) }
export const leaveRoom     = () => {
  if (!_currentRoom) return
  getSocket().emit(E.LEAVE_ROOM, { roomCode: _currentRoom.roomCode })
  _currentRoom = null
}
export const startGame     = (data) => getSocket().emit(E.START_GAME, data)
export const submitStories = (data) => getSocket().emit(E.SUBMIT_STORIES, data)
export const voteStory     = (data) => getSocket().emit(E.VOTE_STORY, data)
export const nextRound     = (data) => getSocket().emit(E.NEXT_ROUND, data)
export const sendEmoji     = (data) => getSocket().emit(E.SEND_EMOJI, data)
export const sendReaction  = (data) => getSocket().emit(E.SEND_REACTION, data)
export const syncTimer     = (data) => getSocket().emit(E.SYNC_TIMER, data)

// ── listener helpers ──────────────────────────────────────────────────────────
export const on  = (event, cb) => { getSocket().on(event, cb); return () => getSocket().off(event, cb) }
export const off = (event, cb) => cb ? getSocket().off(event, cb) : getSocket().off(event)

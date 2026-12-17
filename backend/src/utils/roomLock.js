/**
 * Per-room async mutex. Every state-changing handler of a room runs inside
 * withRoomLock(code, fn), so two simultaneous events (e.g. the last two votes,
 * a double-clicked "next round", a timer firing while a vote arrives) are
 * processed one after another and cannot both trigger the same transition.
 *
 * Never call withRoomLock from inside another withRoomLock callback for the
 * same room: that would wait on itself.
 */
const locks = new Map()

function withRoomLock(code, fn) {
  const prev = locks.get(code) || Promise.resolve()
  const run  = prev.then(() => fn())
  const tail = run.catch(() => {})
  locks.set(code, tail)
  tail.then(() => { if (locks.get(code) === tail) locks.delete(code) })
  return run
}

module.exports = { withRoomLock }

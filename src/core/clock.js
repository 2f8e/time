// Stamps and the hybrid clock (spec 7.2, rules R2 to R4).
// A stamp is 15 characters: 9 base36 digits of ms, 2 base36 digits of a counter, 4 characters of client id.

const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz'
const pad = (n, len) => n.toString(36).padStart(len, '0')

/** Time zero, counter zero, client `0bld`: the stamp of build-time seed records. */
export const SEED_STAMP = '000000000' + '00' + '0bld'
export const CLIENT_EXTERNAL = '0ext'
export const CLIENT_MIGRATION = '0mig'
export const DAY_MS = 86400000

export function makeStamp(ms, counter, client) {
  return pad(ms, 9) + pad(counter, 2) + client
}
export function isStamp(x) {
  return typeof x === 'string' && /^[0-9a-z]{15}$/.test(x)
}
export function stampTime(stamp) {
  return parseInt(stamp.slice(0, 9), 36)
}
export function stampCounter(stamp) {
  return parseInt(stamp.slice(9, 11), 36)
}
export function stampClient(stamp) {
  return stamp.slice(11)
}
/** The same instant, attributed to another client. */
export function withClient(stamp, client) {
  return stamp.slice(0, 11) + client
}
/** R4: is this stamp more than 24 hours ahead of the given wall-clock time (ms)? */
export function isSkewed(stamp, nowMs) {
  return stampTime(stamp) > nowMs + DAY_MS
}
/** R3: four characters from [0-9a-z], never starting with the reserved `0`. */
export function randomClient(rand) {
  let s = ALPHA[1 + Math.floor(rand() * 35)]
  for (let i = 0; i < 3; i++) s += ALPHA[Math.floor(rand() * 36)]
  return s
}

/**
 * R2. `now` is a function returning ms. `tick(client?)` returns a stamp greater than every stamp
 * issued or observed so far; an optional client overrides the clock's own for that one stamp.
 */
export function createClock({ now, client }) {
  let ms = 0
  let counter = -1
  let high = SEED_STAMP
  return {
    client,
    tick(as) {
      const wall = Math.floor(now())
      if (wall > ms) {
        ms = wall
        counter = 0
      } else {
        counter++
        if (counter > 1295) {
          ms++
          counter = 0
        }
      }
      const s = makeStamp(ms, counter, as || client)
      if (s > high) high = s
      return s
    },
    observe(stamp) {
      if (!isStamp(stamp)) return
      const t = stampTime(stamp)
      const c = stampCounter(stamp)
      if (t > ms || (t === ms && c > counter)) {
        ms = t
        counter = c
      }
      if (stamp > high) high = stamp
    },
    /** The highest stamp issued or observed (the header's `hlc`). */
    peek() {
      return high
    },
  }
}

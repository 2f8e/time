// Record ids (spec 7.1).
const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz'

export const ID_RE = /^[A-Za-z0-9_-]{1,40}$/

export function isId(x) {
  return typeof x === 'string' && ID_RE.test(x)
}

/** `<prefix>_<9 base36 digits of now() in ms><5 random base36 characters>`. `now` and `rand` are functions. */
export function makeId(prefix, now, rand) {
  let tail = ''
  for (let i = 0; i < 5; i++) tail += ALPHA[Math.floor(rand() * 36)]
  return prefix + '_' + Math.floor(now()).toString(36).padStart(9, '0') + tail
}

// Ordering keys (spec 7.3, rules R5 and R6): fractional indexing in base 62.
//
// A key is an integer part followed by an optional fraction. Keys compare as plain strings.
//   integer part  a head letter that fixes its length, then digits. Upwards: a0 … az, b00 … bzz,
//                 c000 … Downwards: Zz … Z0, Yzz … Y00, Xzzz … The heads `z` and `A` carry 26 digits.
//   fraction      digits after the integer part, never ending in `0`, so a position has one spelling.
// The lowest integer part (`A` and 26 zeros) is a key only with a fraction after it. That keeps room
// below every key, so a prepend never fails.
import { PlanfileError } from './errors.js'

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BASE = 62
const BIG_BASE = 62n
const KEY_RE = /^[0-9A-Za-z]+$/
const MOST_DIGITS = 26
const FIRST_KEY = 'a0'
const HALF = 'V'
const FLOOR = 'A' + '0'.repeat(MOST_DIGITS)

const POWERS = [1n]

/** 62 to the power d, as a BigInt. */
function pow(d) {
  while (POWERS.length <= d) POWERS.push(POWERS[POWERS.length - 1] * BIG_BASE)
  return POWERS[d]
}

/** STEPS[k] = 62 + 62^2 + … + 62^(k-1): how many integer parts on one side of `a0` have fewer than k digits. */
function ladder() {
  const steps = [0n, 0n]
  for (let k = 2; k <= MOST_DIGITS + 1; k++) steps.push(steps[k - 1] + pow(k - 1))
  return steps
}

// Integer parts are numbered: a0 is 0, a1 is 1, az is 61, b00 is 62; Zz is -1, Z0 is -62, Yzz is -63.
const STEPS = ladder()
const TOP_ORD = STEPS[MOST_DIGITS + 1] - 1n
const FLOOR_ORD = -STEPS[MOST_DIGITS + 1]

function fail(message, info) {
  return new PlanfileError('E_ORDER', message, info)
}

/** Value of one digit, given its character code. Only for characters that passed KEY_RE. */
function digitValue(code) {
  if (code <= 57) return code - 48
  if (code <= 90) return code - 55
  return code - 61
}

/** Split a key into `{ int, frac }`. Throws E_ORDER when the text is not a key of this scheme. */
function parse(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw fail('not an ordering key: ' + (typeof key === 'string' ? JSON.stringify(key.slice(0, 80)) : typeof key), { key })
  }
  const head = key.charCodeAt(0)
  // a → 2 characters … z → 27; Z → 2 … A → 27; a digit cannot start a key
  const len = head >= 97 ? head - 95 : head >= 65 ? 92 - head : 0
  const frac = key.slice(len)
  if (len === 0 || key.length < len || frac.endsWith('0') || key === FLOOR) {
    throw fail('not an ordering key: ' + JSON.stringify(key.slice(0, 80)), { key })
  }
  return { int: key.slice(0, len), frac }
}

/** Digits of `s` from index `from` on, read as a base 62 number. */
function toBig(s, from) {
  let v = 0n
  for (let i = from; i < s.length; i++) v = v * BIG_BASE + BigInt(digitValue(s.charCodeAt(i)))
  return v
}

/** `v` (0 or more, below 62^width) written as exactly `width` digits. */
function toDigits(v, width) {
  let s = ''
  let rest = v
  for (let i = 0; i < width; i++) {
    s = DIGITS[Number(rest % BIG_BASE)] + s
    rest /= BIG_BASE
  }
  return s
}

/** Number of an integer part. */
function ordOf(int) {
  const k = int.length - 1
  const v = toBig(int, 1)
  return int.charCodeAt(0) >= 97 ? STEPS[k] + v : v - STEPS[k + 1]
}

/** The integer part with this number, or null outside the range of the scheme. */
function intOf(ord) {
  for (let k = 1; k <= MOST_DIGITS; k++) {
    if (ord >= 0n && ord < STEPS[k + 1]) return String.fromCharCode(96 + k) + toDigits(ord - STEPS[k], k)
    if (ord < 0n && ord >= -STEPS[k + 1]) return String.fromCharCode(91 - k) + toDigits(ord + STEPS[k + 1], k)
  }
  return null
}

/**
 * The shortest fraction strictly between `lo` and `hi`. `hi === null` is the end of the unit interval.
 * Needs lo < hi and no trailing `0` on either; the result has none.
 */
function fracBetween(lo, hi) {
  let out = ''
  let open = hi === null
  for (let i = 0; ; i++) {
    if (!open && i >= hi.length) throw fail('no fraction between ' + lo + ' and ' + hi, { lo, hi })
    const x = i < lo.length ? digitValue(lo.charCodeAt(i)) : 0
    const y = open ? BASE : digitValue(hi.charCodeAt(i))
    if (y - x > 1) return out + DIGITS[(x + y + 1) >> 1]
    if (y - x === 1 && !open) {
      // hi is one step up at this digit. With more digits behind it, the digit alone is below hi.
      if (i + 1 < hi.length) return out + DIGITS[y]
      // Otherwise keep lo's digit and go above the rest of lo.
      open = true
    }
    out += DIGITS[x]
  }
}

/**
 * A key strictly between `a` and `b`; null is an open end. Rules R5 and R6.
 * Throws E_ORDER when a >= b or when either one is not a key of this scheme.
 */
export function keyBetween(a, b) {
  const lo = a == null ? null : parse(a)
  const hi = b == null ? null : parse(b)
  if (lo === null && hi === null) return FIRST_KEY
  if (lo === null) {
    const ord = ordOf(hi.int)
    if (ord === FLOOR_ORD) return hi.int + fracBetween('', hi.frac)
    if (hi.frac !== '') return hi.int
    return ord - 1n === FLOOR_ORD ? FLOOR + HALF : intOf(ord - 1n)
  }
  const next = intOf(ordOf(lo.int) + 1n)
  if (hi === null) return next === null ? lo.int + fracBetween(lo.frac, null) : next
  if (a >= b) throw fail('no key between ' + a.slice(0, 80) + ' and ' + b.slice(0, 80) + ': they are not in order', { a, b })
  if (lo.int === hi.int) return lo.int + fracBetween(lo.frac, hi.frac)
  return next !== null && next < b ? next : lo.int + fracBetween(lo.frac, null)
}

/** A parsed key as an exact number: `num / 62^digits`. */
function pointOf(parts) {
  return { num: ordOf(parts.int) * pow(parts.frac.length) + toBig(parts.frac, 0), digits: parts.frac.length }
}

/** A point on the grid of `d` fraction digits, rounded up or down to it. */
function onGrid(point, d, up) {
  if (d >= point.digits) return point.num * pow(d - point.digits)
  const unit = pow(point.digits - d)
  const q = point.num / unit
  const r = point.num % unit
  if (r === 0n) return q
  if (up) return r > 0n ? q + 1n : q
  return r < 0n ? q - 1n : q
}

/** `n` keys evenly spaced strictly between two points, with the fewest fraction digits that fit them. */
function spread(lo, hi, n) {
  if (lo.num * pow(hi.digits) >= hi.num * pow(lo.digits)) throw fail('no room for keys: the ends are not in order')
  const count = BigInt(n)
  let d = 0
  let first = 0n
  let room = 0n
  for (; ; d++) {
    first = onGrid(lo, d, false) + 1n
    room = onGrid(hi, d, true) - first
    if (room >= count) break
  }
  const unit = pow(d)
  const out = []
  for (let i = 0n; i < count; i++) {
    const g = first + ((2n * i + 1n) * room) / (2n * count)
    const ord = g % unit < 0n ? g / unit - 1n : g / unit
    out.push(intOf(ord) + toDigits(g - ord * unit, d).replace(/0+$/, ''))
  }
  return out
}

/**
 * `n` ascending keys strictly between `a` and `b`, short and evenly spread; null is an open end.
 * With an open end the keys are the ones `n` appends (or prepends) would give, so
 * `keysBetween(null, null, n)` is `a0`, `a1`, … and is what a rebalance uses (R7).
 * Throws E_ORDER like `keyBetween`, and when `n` is not a whole number of 0 or more.
 */
export function keysBetween(a, b, n) {
  const lo = a == null ? null : parse(a)
  const hi = b == null ? null : parse(b)
  if (lo !== null && hi !== null && a >= b) {
    throw fail('no keys between ' + a.slice(0, 80) + ' and ' + b.slice(0, 80) + ': they are not in order', { a, b })
  }
  if (!Number.isInteger(n) || n < 0) throw fail('the number of keys must be a whole number, 0 or more', { n })
  if (n === 0) return []
  const count = BigInt(n)
  if (lo === null || hi === null) {
    let from = 0n
    if (lo !== null) from = ordOf(lo.int) + 1n
    else if (hi !== null) from = ordOf(hi.int) - count + (hi.frac === '' ? 0n : 1n)
    if (from > FLOOR_ORD && from + count - 1n <= TOP_ORD) {
      const out = []
      for (let i = 0n; i < count; i++) out.push(intOf(from + i))
      return out
    }
  }
  // Two given ends, or an open end with too few whole integer parts left before the edge of the scheme.
  return spread(lo === null ? { num: FLOOR_ORD, digits: 0 } : pointOf(lo), hi === null ? { num: TOP_ORD + 1n, digits: 0 } : pointOf(hi), n)
}

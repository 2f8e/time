// Lengths, times of day, days and amounts as people write them, and back. Pure: `now` is handed in, and the zone is
// that of the device.
//
// Reading never guesses. What can mean two things is refused, with the reason and a way to write it that cannot:
// { ok: false, reason }.
import { dayOf } from './time-count.js'

const no = (reason) => ({ ok: false, reason })
const two = (n) => String(n).padStart(2, '0')
const SIGNS = { USD: '$', EUR: '\u20ac', GBP: '\u00a3', CAD: 'CA$', AUD: 'A$' }

// ---- writing ----

/** Seconds as hours and minutes: '1:30'. Rounded here and nowhere before. */
export function hours(seconds) {
  const minutes = Math.round(seconds / 60)
  return Math.floor(minutes / 60) + ':' + two(minutes % 60)
}

/** A number of cents without a sign: '1234.50'. */
export function plainMoney(cents) {
  const all = Math.abs(cents)
  return (cents < 0 ? '-' : '') + Math.floor(all / 100) + '.' + two(all % 100)
}
/** Cents with the sign of the currency in front: '$1,234.50'. */
export function money(cents, currency) {
  const code = currency || 'USD'
  const text = plainMoney(Math.abs(cents)).replace(/\B(?=(\d{3})+\.)/g, ',')
  return (cents < 0 ? '-' : '') + (Object.hasOwn(SIGNS, code) ? SIGNS[code] : code + ' ') + text
}
/** The time of day of an instant on this device: '14:05'. */
export function clock(instant) {
  const d = new Date(Date.parse(instant))
  return two(d.getHours()) + ':' + two(d.getMinutes())
}

// ---- reading ----

/** An amount: 90, 90.50, 1,250.00, $90 → { ok, cents }. */
export function readMoney(text) {
  const m = /^[$\u20ac\u00a3]?\s*(\d{1,9}|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(String(text).trim())
  if (!m) return no('not an amount: ' + JSON.stringify(text) + ' (90, 90.50 or 1,250.00)')
  return { ok: true, cents: Number(m[1].replace(/,/g, '')) * 100 + Number((m[2] || '0').padEnd(2, '0')) }
}

/** An amount in short: "$4,800", "$90.50". */
export const amount = (cents, currency) => money(cents, currency).replace(/\.00$/, '')
/** An amount as it is typed, with or without the sign of the currency → { value: cents } or { problem }. */
export function readAmount(text) {
  const got = readMoney(String(text).trim().replace(/^(?:CA\$|A\$|[A-Za-z]{3} )\s*/, ''))
  return got.ok ? { value: got.cents } : { problem: 'Not an amount. Try \u201c90\u201d or \u201c1,250.50\u201d.' }
}

/** A day: 2027-01-15, today, yesterday, -3d → { ok, day }. */
export function readDay(text, now) {
  const word = String(text).trim().toLowerCase()
  const at = new Date(now)
  const back = word === 'today' ? 0 : word === 'yesterday' ? 1 : /^-\d{1,4}d$/.test(word) ? Number(word.slice(1, -1)) : null
  if (back !== null) return { ok: true, day: dayOf(new Date(at.getFullYear(), at.getMonth(), at.getDate() - back)) }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word)
  if (m && dayOf(new Date(+m[1], +m[2] - 1, +m[3])) === word) return { ok: true, day: word }
  return no('not a day: ' + JSON.stringify(text) + ' (2027-01-15, today, yesterday or -3d)')
}

/** A time of day: 9, 9:30, 17:30, 9am, 5:30pm → minutes after midnight, or null. */
function minuteOf(text) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text)
  if (!m) return null
  let hour = Number(m[1])
  const minute = Number(m[2] || 0)
  if (minute > 59 || hour > 23 || (m[3] && (hour < 1 || hour > 12))) return null
  if (m[3]) hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0)
  return hour * 60 + minute
}
/** The moment a clock on the wall shows `minute` on `day`. Later days: `ahead`. */
function momentOf(day, minute, ahead = 0) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + ahead, Math.floor(minute / 60), minute % 60).getTime()
}

/**
 * A moment that has passed: 9:00, 5:30pm, 2027-01-15T17:30 → { ok, at }. A time of day means today, or yesterday
 * when today's is still to come. With `since`, it has to lie after that, and is refused when two days fit.
 */
export function readMoment(text, now, since = null) {
  const word = String(text).trim().toLowerCase()
  const full = /^(\d{4}-\d{2}-\d{2})[t ](.+)$/.exec(word)
  const minute = minuteOf(full ? full[2] : word)
  if (minute === null || (full && !readDay(full[1], now).ok)) return no('not a time: ' + JSON.stringify(text) + ' (9:00, 5:30pm or 2027-01-15T17:30)')
  if (full) {
    const at = momentOf(full[1], minute)
    if (at > now) return no(JSON.stringify(text) + ' is still to come')
    return since !== null && at < since ? no(JSON.stringify(text) + ' is before the start') : { ok: true, at }
  }
  const fits = [0, -1].map((ahead) => momentOf(dayOf(now), minute, ahead)).filter((at) => at <= now && (since === null || at >= since))
  if (fits.length === 0) return no(JSON.stringify(text) + (since === null ? ' is still to come' : ' is not between the start and now'))
  if (since !== null && fits.length > 1) return no(JSON.stringify(text) + ' can be today or yesterday: write the day too, as in ' + dayOf(now) + 'T' + two(Math.floor(minute / 60)) + ':' + two(minute % 60))
  return { ok: true, at: fits[0] }
}

/**
 * A length, or a stretch of the day → { ok, minutes } or { ok, from, till } (moments on `day`).
 * 1:30, 90m, 1.5h, 1h30, 1h 30m; 9-10:30, 9 to 10:30, 9am-1pm, 22:00-1:30. What it comes to may stand behind a stretch, as this
 * app writes it: "9:00 to 10:30, 1:30 h". `plain`: what a number alone means, 'h' or nothing.
 */
export function readLength(text, day, plain = '') {
  const word = String(text).trim().toLowerCase().replace(/\s+/g, ' ')
  const ends = word.replace(/^(.+ to .+), \d+:\d\d h$/, '$1').split(/ ?[-\u2013] ?| to /)
  if (ends.length === 2 && ends[0] !== '') {
    const [from, till] = ends.map(minuteOf)
    if (from === null || till === null) return no('not a stretch of time: ' + JSON.stringify(text) + ' (9-10:30, 9am-1pm)')
    const over = till < from ? 1 : 0
    // "9-5" is said for nine to five in the afternoon. Taken as written it would be twenty hours.
    if (from === till || (over && till + 1440 - from >= 720)) return no(JSON.stringify(text) + ' ends before it begins: write 9-17 or 9am-5pm')
    return { ok: true, from: momentOf(day, from), till: momentOf(day, till, over) }
  }
  let minutes = null
  let m = /^(\d{1,4}):([0-5]\d)(?: ?h)?$/.exec(word)
  if (m) minutes = Number(m[1]) * 60 + Number(m[2])
  m = minutes === null && /^(\d{1,4}(?:[.,]\d{1,4})?) ?h$/.exec(word)
  if (m) minutes = Math.round(Number(m[1].replace(',', '.')) * 60)
  m = minutes === null && /^(\d{1,3}) ?h ?([0-5]?\d) ?m?$/.exec(word)
  if (m) minutes = Number(m[1]) * 60 + Number(m[2])
  m = minutes === null && /^(\d{1,5}) ?m(?:in)?$/.exec(word)
  if (m) minutes = Number(m[1])
  m = minutes === null && plain === 'h' && /^\d{1,4}(?:[.,]\d{1,4})?$/.exec(word)
  if (m) minutes = Math.round(Number(m[0].replace(',', '.')) * 60)
  if (minutes === null) return no('not a length: ' + JSON.stringify(text) + ' (1:30, 90m, 1.5h or 9-10:30)')
  return minutes > 0 ? { ok: true, minutes } : no('a length of nothing')
}

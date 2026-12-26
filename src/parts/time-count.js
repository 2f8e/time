// How long and how much (time-app-spec, section 5). Pure: `now` is handed in, and only dayOf() asks which zone this
// device is in. Everything here takes an entry as it may come out of a merge or a hand edit, with any of its fields
// missing or in contradiction, and never gives a negative number or none at all.
//
// A length is in whole seconds, an amount in whole cents.

export const FORGOTTEN = 12 * 3600 // seconds after which a running entry is thought to be forgotten

const has = (value) => value !== null && value !== undefined
const ms = (instant) => (has(instant) ? Date.parse(instant) : NaN)
const two = (n) => String(n).padStart(2, '0')

/** The day a point in time falls on, where this device is: '2027-01-15'. */
export function dayOf(at) {
  const d = new Date(at)
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate())
}
/** The first moment of the day after `at`, where this device is. */
export function midnightAfter(at) {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
}

export const isRunning = (entry) => has(entry.start) && !has(entry.end)

/** Seconds of an entry. With a start, that and the end count and `minutes` does not. A running one counts to `now`. */
export function secondsOf(entry, now) {
  if (has(entry.start)) {
    const till = has(entry.end) ? ms(entry.end) : now
    return Math.max(0, Math.floor((till - ms(entry.start)) / 1000)) || 0
  }
  return has(entry.minutes) ? Math.max(0, Math.round(entry.minutes * 60)) : 0
}

/** The day an entry counts for: the one written down, else that of its start. null: it has neither. */
export function dayOfEntry(entry) {
  if (has(entry.day)) return entry.day.slice(0, 10)
  return has(entry.start) ? dayOf(ms(entry.start)) : null
}

/** What an entry is worth in cents by the rate it was made with. null: it has none, or is not billable. */
export function worthOf(entry, now) {
  if (entry.billable !== true || !has(entry.rate) || entry.rate < 0) return null
  return Math.round((secondsOf(entry, now) * entry.rate) / 3600)
}

/**
 * What is odd about an entry, for a mark beside it; nothing is ever corrected. 'backwards': it ends before it starts.
 * 'both': it has a length beside its start, or an end without one. 'future': it runs, and starts later than now: a
 * clock is wrong. 'forgotten': it has run for longer than `limit` seconds. 'midnight': it goes past midnight.
 */
export function oddities(entry, now, limit = FORGOTTEN) {
  const out = []
  const start = ms(entry.start)
  if (has(entry.start) ? has(entry.minutes) : has(entry.end)) out.push('both')
  if (!has(entry.start)) return out
  if (has(entry.end) && ms(entry.end) < start) out.push('backwards')
  if (isRunning(entry)) {
    if (start > now) out.push('future')
    else if (now - start > limit * 1000) out.push('forgotten')
  }
  if ((has(entry.end) ? ms(entry.end) : now) > midnightAfter(start)) out.push('midnight')
  return out
}

const owner = (entry) => entry.member || ''

/** Entries of one person that lie over each other: [{ a, b, seconds }] by id, the earlier one first. */
export function overlaps(entries, now) {
  const spans = entries
    .filter((entry) => has(entry.start))
    .map((entry) => ({ id: entry.id, who: owner(entry), from: ms(entry.start), till: has(entry.end) ? ms(entry.end) : now }))
    .filter((span) => span.till > span.from)
    .sort((x, y) => x.from - y.from || (x.id < y.id ? -1 : 1))
  const out = []
  let open = []
  for (const span of spans) {
    open = open.filter((one) => one.till > span.from)
    for (const one of open) {
      const seconds = Math.floor((Math.min(one.till, span.till) - span.from) / 1000)
      if (one.who === span.who && seconds > 0) out.push({ a: one.id, b: span.id, seconds })
    }
    open.push(span)
  }
  return out
}

/** Typed entries that say the same: one person, day, project, task and length. Lists of two or more ids. */
export function twins(entries) {
  const found = new Map()
  for (const entry of entries) {
    if (has(entry.start) || !secondsOf(entry, 0)) continue
    const key = JSON.stringify([owner(entry), dayOfEntry(entry), entry.project || entry.projectName || '', entry.task || entry.taskName || '', secondsOf(entry, 0)])
    found.set(key, (found.get(key) || []).concat(entry.id))
  }
  return Array.from(found.values()).filter((ids) => ids.length > 1)
}

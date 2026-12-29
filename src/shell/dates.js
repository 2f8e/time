// How a day or a time in the data reads (a `date` of src/core/registry.js). Pure.

const DAY_MS = 86400000
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/**
 * How a due date reads at the time `now` (milliseconds), in local time. `due` is `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`.
 * → { state, date, timed, days } or null when there is no usable date. `state` is 'done' (the card is done),
 * 'overdue', 'soon' (today or tomorrow) or 'later'; `date` is a Date; `days` counts calendar days from today.
 *
 * The date is the day the text names, or none: a text that names no day of the calendar or no minute of a day (the
 * 31st of February, a 13th month, 25 o'clock, the year 0000) is no date, as for `isDate` of actions-dates.js.
 * `new Date` would make another day of it, and the year 1901 of the year 1.
 */
export function dueInfo(due, done, now) {
  const m = typeof due === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(due) : null
  if (!m) return null
  const timed = m[4] !== undefined
  const year = +m[1]
  const month = +m[2]
  const nth = +m[3]
  const hour = timed ? +m[4] : 0
  const minute = timed ? +m[5] : 0
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  if (year < 1 || month < 1 || month > 12 || nth < 1 || nth > (month === 2 && leap ? 29 : MONTH_DAYS[month - 1]) || hour > 23 || minute > 59) return null
  const date = new Date(year, month - 1, nth, hour, minute)
  const day = new Date(year, month - 1, nth)
  if (year < 100) {
    // (`new Date(99, …)` means 1999: a year below 100 is set by name, and the time of day after it.)
    date.setFullYear(year, month - 1, nth)
    date.setHours(hour, minute, 0, 0)
    day.setFullYear(year, month - 1, nth)
    day.setHours(0, 0, 0, 0)
  }
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const days = Math.round((day.getTime() - today.getTime()) / DAY_MS)
  const late = timed ? date.getTime() < now : days < 0
  return { state: done ? 'done' : late ? 'overdue' : days <= 1 ? 'soon' : 'later', date, timed, days }
}

// ---- days as YYYY-MM-DD, counted without a clock or a zone ----

const parts = (day) => day.split('-').map(Number)
const two = (n) => String(n).padStart(2, '0')
/** The day with that year, month (from 1) and number; both may lie outside, and run on into the next or the last. */
export function dayFrom(year, month, nth) {
  const at = new Date(Date.UTC(year, month - 1, nth))
  return String(at.getUTCFullYear()).padStart(4, '0') + '-' + two(at.getUTCMonth() + 1) + '-' + two(at.getUTCDate())
}
/** The day it is on this device at `ms`. */
export function dayAt(ms) {
  const at = new Date(ms)
  return String(at.getFullYear()).padStart(4, '0') + '-' + two(at.getMonth() + 1) + '-' + two(at.getDate())
}
/** `n` days after `day`. */
export function dayPlus(day, n) {
  const [y, m, d] = parts(day)
  return dayFrom(y, m, d + n)
}
/** `n` months after `day`: the same number, or the last day of a month that is shorter. */
export function monthPlus(day, n) {
  const [y, m, d] = parts(day)
  const last = parts(dayFrom(y, m + n + 1, 0))[2]
  return dayFrom(y, m + n, Math.min(d, last))
}
/** The weekday, 0 for Sunday. */
export function weekdayOf(day) {
  const [y, m, d] = parts(day)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
/** The 42 days a calendar shows for the month of `day`: six weeks that begin with the weekday `first`. */
export function monthGrid(day, first = 0) {
  const begin = day.slice(0, 8) + '01'
  const from = dayPlus(begin, -((weekdayOf(begin) - first + 7) % 7))
  return Array.from({ length: 42 }, (_, n) => dayPlus(from, n))
}

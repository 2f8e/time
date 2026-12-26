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

// Days as the pages show them, and as people type them. Pure: the day of today is handed in. What can be shown can be
// read back, so a field that is left as it was does not change. The command line reads days with readDay (time-words.js).

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const two = (n) => String(n).padStart(2, '0')
const cap = (word) => word[0].toUpperCase() + word.slice(1, 3)
const parse = (day) => day.split('-').map(Number)
const dayFrom = (y, m, d) => {
  const at = new Date(Date.UTC(y, m, d))
  return at.getUTCFullYear() + '-' + two(at.getUTCMonth() + 1) + '-' + two(at.getUTCDate())
}
const real = (y, m, d) => dayFrom(y, m, d) === y + '-' + two(m + 1) + '-' + two(d)

/** The day `n` days after `day`. */
export function addDays(day, n) {
  const [y, m, d] = parse(day)
  return dayFrom(y, m - 1, d + n)
}
/** How many days `day` lies after `from`; below zero when before. */
export function daysBetween(from, day) {
  const [a, b] = [parse(from), parse(day)]
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000)
}

/** A day with its weekday: "Fri, Jan 8". The year stands with it unless it is a day of this year that is still to come. */
export function dayWords(day, today) {
  const [y, m, d] = parse(day)
  const week = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return cap(DAYS[week]) + ', ' + cap(MONTHS[m - 1]) + ' ' + d + (day >= today && day.slice(0, 4) === today.slice(0, 4) ? '' : ', ' + y)
}
/** A day that is over: the year only when it was another one. It is shown and never read back. */
export const pastWords = (day, today) => dayWords(day, day.slice(0, 4) + '-01-01').concat(day.slice(0, 4) === today.slice(0, 4) ? '' : ', ' + day.slice(0, 4))
/** The same in the words of today: "today", "tomorrow", "yesterday", "3 days late", else the day. */
export function dueWords(day, today) {
  const n = daysBetween(today, day)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n < 0) return n === -1 ? '1 day late' : -n + ' days late'
  return dayWords(day, today)
}
/** How long ago a day was: "today", "yesterday", "12 days ago". */
export function agoWords(day, today) {
  const n = daysBetween(day, today)
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'
}

/** The day of the week, 0 for Sunday. */
export function weekdayOf(day) {
  const [y, m, d] = parse(day)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
/** The seven days of the week `day` lies in. `first`: the weekday it begins with, 0 for Sunday. */
export function weekOf(day, first = 0) {
  const start = addDays(day, -((weekdayOf(day) - first + 7) % 7))
  return [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(start, n))
}
/** The first and the last day of the month `n` months from that of `day`. */
export function monthOf(day, n = 0) {
  const [y, m] = parse(day)
  return [dayFrom(y, m - 1 + n, 1), dayFrom(y, m + n, 0)]
}
/** The short name of a weekday, "Mon", and of a day without it, "Jan 8". */
export const weekdayWords = (day) => cap(DAYS[weekdayOf(day)])
export const shortDay = (day) => cap(MONTHS[parse(day)[1] - 1]) + ' ' + parse(day)[2]
/** From one day to another: "Jan 4 \u2013 10", "Dec 28 \u2013 Jan 3", with the year when it is not that of today. */
export function spanWords(first, last, today) {
  const year = last.slice(0, 4) === today.slice(0, 4) && first.slice(0, 4) === last.slice(0, 4) ? '' : ', ' + last.slice(0, 4)
  if (first === last) return shortDay(first) + year
  const from = shortDay(first) + (first.slice(0, 4) === last.slice(0, 4) ? '' : ', ' + first.slice(0, 4))
  return from + ' \u2013 ' + (first.slice(0, 7) === last.slice(0, 7) ? String(parse(last)[2]) : shortDay(last)) + year
}
/** A piece of time as overTime() of time-report.js cuts it, in words: `short` below a drawing, `name` where there is room. */
export function pieceWords(unit, first, last, today) {
  const [y, m] = parse(first)
  if (unit === 'day') return { short: weekdayWords(first), name: pastWords(first, today) }
  if (unit === 'week') return { short: shortDay(first), name: spanWords(first, last, today) }
  if (unit === 'month') return { short: cap(MONTHS[m - 1]), name: cap(MONTHS[m - 1]) + ' ' + y }
  if (unit === 'quarter') return { short: 'Q' + Math.ceil(m / 3), name: 'Q' + Math.ceil(m / 3) + ' ' + y }
  return { short: String(y), name: String(y) }
}

const cleaned = (text) => String(text).trim().toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ')
const named = (list, part) => (part.length < 3 ? -1 : list.findIndex((one) => one.startsWith(part)))
/** What a day can be written as whichever way one looks: 2027-01-08, jan 8 2027, and jan 8, for which `yearOf` finds the year. */
function readDate(word, yearOf) {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(word)
  if (m) return real(+m[1], +m[2] - 1, +m[3]) ? dayFrom(+m[1], +m[2] - 1, +m[3]) : null
  const parts = word.split(' ')
  if (parts.length > 2 && named(DAYS, parts[0]) >= 0) parts.shift()
  const month = parts.findIndex((part) => named(MONTHS, part) >= 0)
  const numbers = parts.filter((part, i) => i !== month)
  if (month < 0 || month > 1 || numbers.length < 1 || numbers.length > 2 || !numbers.every((part) => /^\d{1,4}$/.test(part)) || numbers[0].length > 2 || (numbers[1] && numbers[1].length !== 4)) return null
  const [mm, dd] = [named(MONTHS, parts[month]), Number(numbers[0])]
  if (numbers[1]) return real(+numbers[1], mm, dd) ? dayFrom(+numbers[1], mm, dd) : null
  return yearOf((year) => (real(year, mm, dd) ? dayFrom(year, mm, dd) : null))
}
const first = (all) => (all.length ? all[0] : null)

/** A day that is to come: today, tomorrow, fri, in 3 days, +2w, jan 8, 8 jan 2028, 2027-01-08 → { value } or { problem }. */
export function readDue(text, today) {
  const word = cleaned(text)
  const [y] = parse(today)
  if (word === 'today') return { value: today }
  if (word === 'tomorrow') return { value: addDays(today, 1) }
  if (word === 'next week') return { value: addDays(today, 7) }
  const m = /^(?:in |\+) ?(\d{1,3}) ?(d|days?|w|weeks?)$/.exec(word)
  if (m) return { value: addDays(today, Number(m[1]) * (m[2][0] === 'w' ? 7 : 1)) }
  const week = named(DAYS, word)
  if (week >= 0) return { value: addDays(today, (week - weekdayOf(today) + 7) % 7 || 7) } // "friday", said on a Friday, is the next one
  const day = readDate(word, (of) => first([y, y + 1].map(of).filter((one) => one !== null && one >= today)))
  return day === null ? { problem: 'Not a day. Try \u201ctomorrow\u201d, \u201cfri\u201d, \u201cjan 8\u201d or \u201c2027-01-08\u201d.' } : { value: day }
}
/** A day that has been: today, yesterday, fri, 3 days ago, -3d, jan 8. One with its year may lie ahead → { value } or { problem }. */
export function readPast(text, today) {
  const word = cleaned(text)
  const [y] = parse(today)
  if (word === 'today') return { value: today }
  if (word === 'yesterday') return { value: addDays(today, -1) }
  const m = /^(?:- ?(\d{1,3}) ?d|(\d{1,3}) days? ago)$/.exec(word)
  if (m) return { value: addDays(today, -Number(m[1] || m[2])) }
  const week = named(DAYS, word)
  if (week >= 0) return { value: addDays(today, -((weekdayOf(today) - week + 7) % 7)) } // said on a Friday, "friday" is today
  const day = readDate(word, (of) => first([y, y - 1].map(of).filter((one) => one !== null && one <= today)))
  return day === null ? { problem: 'Not a day. Try \u201cyesterday\u201d, \u201cfri\u201d, \u201cjan 8\u201d or \u201c2027-01-08\u201d.' } : { value: day }
}
/**
 * A month or a year, for what is not said to the day: march, mar 2026, 2026-03, 3/2026, 2026, last month; and a day, when somebody knows
 * it. Without a year it is the last one there was, or with `ahead` the next one. → { value: '2026-03', '2026' or '2026-03-08' } or { problem }
 */
export function readMonth(text, today, ahead = false) {
  const word = cleaned(text)
  const [y, m] = parse(today)
  const step = { last: -1, this: 0, next: 1 }
  let got = /^(last|this|next) (month|year)$/.exec(word)
  if (got) return { value: got[2] === 'year' ? String(y + step[got[1]]) : monthOf(today, step[got[1]])[0].slice(0, 7) }
  const asMonth = (year, n) => (n >= 1 && n <= 12 && Number(year) >= 1000 ? { value: year + '-' + two(n) } : null)
  if (/^[12]\d{3}$/.test(word)) return { value: word }
  got = /^(\d{4})-(\d{1,2})$/.exec(word) || /^()(\d{1,2})\/(\d{4})$/.exec(word)
  if (got) return asMonth(got[1] || got[3], Number(got[2])) || { problem: NO_MONTH }
  const parts = word.split(' ')
  const at = parts.findIndex((part) => named(MONTHS, part) >= 0)
  if (at >= 0 && parts.length === 1) {
    const n = named(MONTHS, word) + 1
    return asMonth(String(y + (ahead ? (n < m ? 1 : 0) : n > m ? -1 : 0)), n)
  }
  if (at >= 0 && parts.length === 2 && /^[12]\d{3}$/.test(parts[1 - at])) return asMonth(parts[1 - at], named(MONTHS, parts[at]) + 1)
  const day = ahead ? readDue(text, today) : readPast(text, today)
  return day.problem ? { problem: NO_MONTH } : day
}
const NO_MONTH = 'Not a month. Try \u201cmarch\u201d, \u201cmar 2026\u201d or \u201c2026\u201d.'
/** The first and the last day of such a month, year or day. */
export const roughSpan = (value) => (value.length === 4 ? [value + '-01-01', value + '-12-31'] : value.length === 7 ? monthOf(value + '-01') : [value, value])
/** The month or the year that goes from one day to another, or null. */
export const roughOf = (first, last) => (first && last && [first.slice(0, 4), first.slice(0, 7)].find((one) => roughSpan(one)[0] === first && roughSpan(one)[1] === last)) || null
/** In words that readMonth reads as the same: "March 2026", "2026", or a day as beenWords has it. */
export function roughWords(value, today) {
  const month = MONTHS[Number(value.slice(5, 7)) - 1]
  return value.length === 4 ? value : value.length === 7 ? month[0].toUpperCase() + month.slice(1) + ' ' + value.slice(0, 4) : beenWords(value, today)
}
/** The words for a day that readPast reads as the same one: "Fri, Jan 8", with the year when it is another, or ahead. */
export const beenWords = (day, today) => pastWords(day, today) + (day > today && day.slice(0, 4) === today.slice(0, 4) ? ', ' + day.slice(0, 4) : '')

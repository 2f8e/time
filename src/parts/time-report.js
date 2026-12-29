// Time added up, and as a CSV file (time-app-spec, sections 5, 8 and 9). Pure.
import { dayOf, dayOfEntry, isRunning, oddities, secondsOf, worthOf } from './time-count.js'
import { addDays, daysBetween, monthOf, weekOf } from './time-days.js'
import { clock, hours, plainMoney } from './time-words.js'

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** An entry with everything a list of them shows. A project that is gone keeps the names the entry was made with. */
export function entryView(store, entry, now) {
  const value = (field) => store.value(entry, field)
  const project = value('project') === null ? undefined : store.get(value('project'))
  const task = value('task') === null ? undefined : store.get(value('task'))
  const card = value('card') === null ? undefined : store.get(value('card'))
  const customer = project && store.value(project, 'customer') !== null ? store.get(store.value(project, 'customer')) : undefined
  return {
    id: entry.id, day: dayOfEntry(entry), start: value('start'), end: value('end'), running: isRunning(entry), seconds: secondsOf(entry, now), made: entry.c || '',
    project: value('project'), projectName: (project ? store.value(project, 'name') : value('projectName')) || '', gone: value('project') !== null && !project,
    task: value('task'), taskName: (task ? store.value(task, 'name') : value('taskName')) || '',
    card: card ? card.id : null, cardTitle: (card ? store.value(card, 'title') : value('cardTitle')) || '',
    customer: customer ? customer.id : null, customerName: (customer ? store.value(customer, 'name') : project ? '' : value('customerName')) || '',
    note: value('note') || '', billable: value('billable'), rate: value('rate'), worth: worthOf(entry, now), odd: oddities(entry, now),
  }
}

/** What was done: what somebody wrote, or else the card they worked on. */
export const doneWords = (one) => one.note || one.cardTitle

/** The entries that fit, oldest first; those of one day without a time of day as they were written in. `first`, `last`: days, both included. An entry without any day fits no limit. */
export function entriesOf(store, { first = null, last = null, project = null, customer = null, billable = null } = {}, now) {
  return store
    .list('time')
    .map((entry) => entryView(store, entry, now))
    .filter((one) => (first === null || (one.day !== null && one.day >= first)) && (last === null || (one.day !== null && one.day <= last)))
    .filter((one) => (project === null || one.project === project) && (customer === null || one.customer === customer) && (billable === null || one.billable === billable))
    .sort((a, b) => byText(a.day || '', b.day || '') || byText(a.start || '', b.start || '') || byText(a.made, b.made) || byText(a.id, b.id))
}

const GROUPS = {
  project: (one) => [one.project || one.projectName, one.projectName],
  task: (one) => [JSON.stringify([one.project || one.projectName, one.task || one.taskName]), one.projectName + (one.taskName ? ' / ' + one.taskName : '')],
  day: (one) => [one.day || '', one.day || ''],
}

/**
 * Entries added up: { groups: [{ key, name, gone, project, seconds, billable, worth, count }], total, running }.
 * `billable`: the seconds that are. `worth`: the sum of amounts that were rounded one by one, so that a list adds up
 * when somebody checks it. What still runs is left out and counted in `running`. Days in their order, the rest by name.
 */
export function addUp(entries, by) {
  const empty = () => ({ seconds: 0, billable: 0, worth: 0, count: 0 })
  const add = (sum, one) => {
    sum.seconds += one.seconds
    if (one.billable) sum.billable += one.seconds
    sum.worth += one.worth || 0
    sum.count++
  }
  const total = empty()
  const groups = new Map()
  for (const one of entries) {
    if (one.running) continue
    const [key, name] = GROUPS[by](one)
    if (!groups.has(key)) groups.set(key, { key, name, gone: one.gone && by !== 'day', project: by === 'day' ? null : one.project, ...empty() })
    add(groups.get(key), one)
    add(total, one)
  }
  const order = by === 'day' ? (a, b) => byText(a.key, b.key) : (a, b) => byText(a.name.toLowerCase(), b.name.toLowerCase()) || byText(a.key, b.key)
  return { groups: Array.from(groups.values()).sort(order), total, running: entries.filter((one) => one.running).length }
}

const MOST = 30 // years: a day that was typed wrong is no reason to draw a thousand of them
const monthNo = (day) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1
/**
 * How it went from the day `first` to `last`, both included (null: from the first entry, to the last), cut into pieces few
 * enough to be drawn: { unit: 'day', 'week', 'month', 'quarter' or 'year', marks: [{ first, last, seconds, billable }] }.
 * `week`: the weekday a week begins with. What still runs is left out.
 */
export function overTime(entries, first, last, week = 0) {
  const done = entries.filter((one) => !one.running && one.day)
  const days = done.map((one) => one.day).sort()
  const from = first || days[0]
  const until = last || days[days.length - 1]
  if (!done.length || from > until) return { unit: 'day', marks: [] }
  const months = monthNo(until) - monthNo(from) + 1
  const many = daysBetween(from, until) + 1
  const unit = many <= 14 ? 'day' : many <= 42 ? 'week' : months <= 13 ? 'month' : months <= 39 ? 'quarter' : 'year'
  if (months > MOST * 12) return { unit, marks: [] }
  const ends = {
    day: (day) => day,
    week: (day) => weekOf(day, week)[6],
    month: (day) => monthOf(day)[1],
    quarter: (day) => monthOf(day, 2 - (monthNo(day) % 3))[1],
    year: (day) => day.slice(0, 4) + '-12-31',
  }
  const marks = []
  for (let at = from; at <= until; at = addDays(marks[marks.length - 1].last, 1)) {
    const end = ends[unit](at)
    marks.push({ first: at, last: end < until ? end : until, seconds: 0, billable: 0 })
  }
  for (const one of done) {
    const mark = marks.find((each) => one.day >= each.first && one.day <= each.last)
    if (!mark) continue
    mark.seconds += one.seconds
    if (one.billable) mark.billable += one.seconds
  }
  return { unit, marks }
}

const counts = new WeakMap() // store → { version, of }: counted once for each state of the workspace, since lists ask for every project
/** Seconds by the id of a project or of a task. What still runs is not among them. */
export function spent(store) {
  const known = counts.get(store)
  if (known && known.version === store.version) return known.of
  const of = new Map()
  for (const entry of store.list('time')) {
    if (isRunning(entry)) continue
    const seconds = secondsOf(entry, 0)
    for (const id of [entry.project, entry.task]) if (id) of.set(id, (of.get(id) || 0) + seconds)
  }
  counts.set(store, { version: store.version, of })
  return of
}

/**
 * Entries as a table of projects by `days`: { rows: [{ key, project, name, customerName, gone, cells, seconds }], days:
 * [seconds], total }. A cell is { seconds, count }. What still runs is left out. `also`: ids of projects that get a row
 * without any time.
 */
export function weekTable(store, entries, days, also = []) {
  const rows = new Map()
  const row = (key, make) => {
    if (!rows.has(key)) rows.set(key, { key, ...make(), cells: days.map(() => ({ seconds: 0, count: 0 })), seconds: 0 })
    return rows.get(key)
  }
  const sums = days.map(() => 0)
  for (const one of entries) {
    const i = days.indexOf(one.day)
    if (i < 0 || one.running) continue
    const into = row(one.project || one.projectName, () => ({ project: one.gone ? null : one.project, name: one.projectName, customerName: one.customerName, gone: one.gone }))
    into.cells[i].seconds += one.seconds
    into.cells[i].count++
    into.seconds += one.seconds
    sums[i] += one.seconds
  }
  for (const id of also) {
    const project = store.get(id)
    if (!project) continue
    const customer = store.value(project, 'customer') === null ? undefined : store.get(store.value(project, 'customer'))
    row(id, () => ({ project: id, name: store.value(project, 'name') || '', customerName: (customer && store.value(customer, 'name')) || '', gone: false }))
  }
  return { rows: Array.from(rows.values()).sort((a, b) => byText(a.name.toLowerCase(), b.name.toLowerCase()) || byText(a.key, b.key)), days: sums, total: sums.reduce((a, b) => a + b, 0) }
}

/**
 * How a project stands, over all its time and not a stretch of it: { seconds, budget (seconds, or null), fixed, price,
 * hourly }. `hourly`: what an hour of a fixed price comes to so far, in cents; null without a price or before any time.
 */
export function standing(store, project, now) {
  const seconds = spent(store).get(project.id) || 0
  const fixed = store.value(project, 'billing') === 'fixed'
  const price = fixed ? store.value(project, 'price') : null
  const budget = store.value(project, 'budget')
  return { seconds, budget: budget === null ? null : budget * 60, fixed, price, hourly: price === null || seconds === 0 ? null : Math.round((price * 3600) / seconds) }
}

// ---- CSV ----

/** One field. A text that a spreadsheet would run as a formula gets an apostrophe in front: notes may be a stranger's. */
export function csvField(text, isText = true) {
  let s = String(text)
  if (isText && /^[=+\-@\t\r]/.test(s)) s = "'" + s
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** A moment as a spreadsheet reads it, on the clock of this device: '2027-01-15 14:05'. */
const stamp = (instant) => (instant === null ? '' : dayOf(Date.parse(instant)) + ' ' + clock(instant))

export const CSV_COLUMNS = Object.freeze(['date', 'start', 'end', 'hours', 'minutes', 'customer', 'project', 'task', 'card', 'note', 'billable', 'rate', 'amount', 'currency', 'id'])

/** The entries as a CSV file, without those that still run. It begins with a mark by which Excel knows it is UTF-8. */
export function csvOf(entries, currency) {
  const lines = entries
    .filter((one) => !one.running)
    .map((one) =>
      [
        csvField(one.day || '', false), stamp(one.start), stamp(one.end), (one.seconds / 3600).toFixed(2), (one.seconds / 60).toFixed(2),
        csvField(one.customerName), csvField(one.projectName), csvField(one.taskName), csvField(one.cardTitle), csvField(one.note), one.billable ? 'yes' : 'no',
        one.rate === null ? '' : plainMoney(one.rate), one.worth === null ? '' : plainMoney(one.worth), csvField(currency), csvField(one.id, false),
      ].join(','),
    )
  return '\ufeff' + [CSV_COLUMNS.join(','), ...lines].join('\r\n') + '\r\n'
}

/** A line about an entry, for lists on the command line. */
export const entryLine = (one) => [one.day || 'no day', hours(one.seconds), one.projectName || '(no project)', one.taskName && '/ ' + one.taskName, doneWords(one) && '\u2013 ' + doneWords(one)].filter(Boolean).join('  ')

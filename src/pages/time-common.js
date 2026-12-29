// What the screens of Time share. The files src/pages/time-*.js are a part that other apps use unchanged (docs/PARTS.md,
// "Parts from other apps"), so they import from src/shell, src/core, src/parts/time-* and each other, and nothing else.
//
// They lead to pages that an app with them has: 'project/<id>', 'time/week', 'time/entries', 'time/report'. What they ask
// the app around them stands in ctx.hooks, and all of it is optional:
//   timeProjects()        the projects time can be booked on. Without it, those that are not archived
//   timeProjectLine(rec)  what stands beside the name of a project in a list to choose from. Without it, its customer
//   timeNewProject(id)    fields that a project made on the spot begins with; `id`: its customer, or null
//   timeHeld(id)          null, or where an entry is counted already: { mark, firm, why, label, run }. `mark` stands beside it
//                         in lists. With `firm` it is neither changed nor deleted here: `why` says so, and `label` and `run`
//                         are the button that leads there
//   timeOpenCard(id)      show the card an entry was spent on. Without it, only the name of the card is there
import { TYPE_WORDS } from '../core/registry.js'
import { dayOf, FORGOTTEN, overlaps, twins } from '../parts/time-count.js'
import { colourOf } from '../parts/time-colour.js'
import { beenWords, readMonth, readPast, roughWords } from '../parts/time-days.js'
import { entryView } from '../parts/time-report.js'
import { amount, clock, hours, readAmount, readLength, readMoment } from '../parts/time-words.js'
import { dayPick, monthPick } from '../shell/calendar.js'
import { momentPick, stretchPick } from '../shell/clockpick.js'
import { initials } from '../shell/pieces.js'

const ws = (ctx, field) => {
  const rec = ctx.store.get('ws')
  return rec ? ctx.store.value(rec, field) : null
}
export const todayOf = (ctx) => dayOf(ctx.now())
export const currencyOf = (ctx) => ws(ctx, 'currency') || 'USD'
/** The weekday a week begins with, 0 for Sunday. */
export const weekStartOf = (ctx) => (Number.isInteger(ws(ctx, 'weekStart')) ? ((ws(ctx, 'weekStart') % 7) + 7) % 7 : 0)
/** Seconds after which a timer is thought to be forgotten. */
export const forgottenAfter = (ctx) => (ws(ctx, 'timerHours') > 0 ? ws(ctx, 'timerHours') * 3600 : FORGOTTEN)
export const count = (n, one, many) => n + ' ' + (n === 1 ? one : many)
export const cap = (word) => word.charAt(0).toUpperCase() + word.slice(1)
/** What this app calls who the work is for: "Client", "Customer". */
export const customerWord = () => cap(TYPE_WORDS.customer.one)

// ---- fields ----

/** A day that has been, for openForm and recordField: typed, or chosen on a calendar. */
export const pastSmart = (ctx) => ({
  placeholder: 'today, mon, jan 8\u2026',
  read: (text) => readPast(text, todayOf(ctx)),
  show: (day) => beenWords(day, todayOf(ctx)),
  pick: dayPick(ctx, { first: () => weekStartOf(ctx), quick: [{ label: 'Today', days: 0 }, { label: 'Yesterday', days: -1 }] }),
})
/** A month or a year that has been, or a day: '2026-03', '2026' or '2026-03-08' (roughSpan of time-days.js has its days). */
export const monthSmart = (ctx) => ({
  placeholder: 'march, mar 2026, 2026\u2026',
  read: (text) => readMonth(text, todayOf(ctx)),
  show: (value) => roughWords(value, todayOf(ctx)),
  pick: monthPick(ctx, { first: () => weekStartOf(ctx) }),
})
/** A moment that has passed. Its value is the instant. `since`: it lies after that. */
export const momentSmart = (ctx, since = null) => {
  const dayIn = (iso) => dayOf(Date.parse(iso))
  // a time alone means the last time it was that late: where it could mean an earlier day as well, the day stands with it
  const alone = (iso) => dayIn(iso) === todayOf(ctx) && (since === null || dayOf(since) === todayOf(ctx))
  return {
    placeholder: '9:00, 5:30pm\u2026',
    read(text) {
      const got = readMoment(text, ctx.now(), since)
      return got.ok ? { value: new Date(got.at).toISOString() } : { problem: 'Not a time that fits: ' + got.reason + '.' }
    },
    show: (iso) => (alone(iso) ? '' : dayIn(iso) + ' ') + clock(iso),
    said: (iso) => beenWords(dayIn(iso), todayOf(ctx)) + ', ' + clock(iso),
    pick: momentPick(ctx, { since }),
  }
}
export const moneySmart = (ctx) => ({ mode: 'decimal', read: readAmount, show: (cents) => amount(cents, currencyOf(ctx)) })
/** A number of hours that something may take. */
export const budgetSmart = (ctx) => ({
  placeholder: '40h, 12:30',
  read(text) {
    const got = readLength(text, todayOf(ctx), 'h')
    return got.ok && got.minutes ? { value: got.minutes } : { problem: 'Not a length. Try \u201c40h\u201d or \u201c12:30\u201d.' }
  },
  show: (minutes) => hours(minutes * 60) + ' h',
})
/** What was typed as a length, understood for `day` \u2192 what readLength gives. A number alone is hours, as long as it can be. */
export function lengthOf(text, day) {
  const bare = /^\d+$/.test(String(text).trim()) && Number(text) > 24
  return bare ? { ok: false, reason: 'is that minutes? Write \u201c' + String(text).trim() + 'm\u201d' } : readLength(text, day, 'h')
}
/** A length, or a stretch of the day. Its value is the text, since what it means depends on the day it is for. */
export const spentSmart = (ctx) => {
  const read = (text) => {
    const got = lengthOf(text, todayOf(ctx))
    if (got.ok) return { value: String(text).trim() }
    return { problem: /^is that|ends before/.test(got.reason) ? cap(got.reason) + '.' : 'Not a length. Try \u201c1:30\u201d, \u201c45m\u201d or \u201c9-10:30\u201d.' }
  }
  const show = (text) => lengthWords(lengthOf(text, todayOf(ctx)))
  const minuteOf = (ms) => new Date(ms).getHours() * 60 + new Date(ms).getMinutes()
  const stretch = (text) => {
    const got = lengthOf(text, todayOf(ctx))
    return !got.ok ? null : got.minutes ? { minutes: got.minutes } : { from: minuteOf(got.from), till: minuteOf(got.till) }
  }
  return { placeholder: '1:30, 45m, 9-10:30', read, show, pick: stretchPick(ctx, { read, show, stretch }) }
}
/** What was understood: "1:30 h", "9:00 to 10:30, 1:30 h". */
export function lengthWords(got) {
  if (!got.ok) return ''
  return got.minutes ? hours(got.minutes * 60) + ' h' : clock(new Date(got.from).toISOString()) + ' to ' + clock(new Date(got.till).toISOString()) + ', ' + hours((got.till - got.from) / 1000) + ' h'
}

// ---- projects and tasks to choose from ----

const nameOf = (store, rec) => (rec && store.value(rec, 'name')) || 'No name'
export const customerOf = (store, project) => {
  const id = project && store.value(project, 'customer')
  return (id && store.get(id)) || null
}
/** The projects time can be booked on, those worked on last first. */
export function projectOptions(ctx) {
  const { store, hooks } = ctx
  const all = hooks.timeProjects ? hooks.timeProjects() : store.list('project').filter((rec) => store.value(rec, 'archived') !== true)
  const last = new Map()
  for (const entry of store.list('time')) {
    const at = entry.start || entry.day || ''
    if (entry.project && at > (last.get(entry.project) || '')) last.set(entry.project, at)
  }
  const used = (rec) => last.get(rec.id) || ''
  return all
    .map((rec, i) => ({ rec, i }))
    .sort((a, b) => (used(a.rec) > used(b.rec) ? -1 : used(a.rec) < used(b.rec) ? 1 : a.i - b.i))
    .map(({ rec }) => ({ id: rec.id, label: nameOf(store, rec), line: hooks.timeProjectLine ? hooks.timeProjectLine(rec) : customerOf(store, rec) ? nameOf(store, customerOf(store, rec)) : '' }))
}
/** The tasks of a project that are not done. */
export const taskOptions = (ctx, project) => (project ? ctx.store.children(project, 'task').filter((rec) => ctx.store.value(rec, 'archived') !== true).map((rec) => ({ id: rec.id, label: nameOf(ctx.store, rec), line: ctx.store.value(rec, 'billable') === true ? '' : 'not billable' })) : [])
export const customerOptions = (ctx) => ctx.store.list('customer').filter((rec) => ctx.store.value(rec, 'archived') !== true).map((rec) => ({ id: rec.id, label: nameOf(ctx.store, rec) })).sort((a, b) => a.label.toLowerCase().localeCompare(b.label.toLowerCase()))

/** What a new entry is about when nothing was chosen yet: the project on show, or the only one of the customer on show. */
function projectAbout(ctx, about) {
  const rec = about && ctx.store.get(about.id)
  if (!rec) return null
  if (rec.type === 'project') return { id: rec.id, label: nameOf(ctx.store, rec) }
  const theirs = rec.type === 'customer' ? projectOptions(ctx).filter((one) => ctx.store.value(ctx.store.get(one.id), 'customer') === rec.id) : []
  return theirs.length === 1 ? { id: theirs[0].id, label: theirs[0].label } : null
}
/** The fields of a window that say where time is booked. A project that is not there yet is made on the spot. */
export function whereFields(ctx, { about = null, task = null } = {}) {
  const { store } = ctx
  const word = TYPE_WORDS.customer.one
  const known = task && store.get(task)
  const here = known ? { type: 'project', id: known.project } : about
  const customer = here && store.get(here.id) && store.get(here.id).type === 'customer' ? store.get(here.id) : null
  return [
    { id: 'project', label: 'Project', kind: 'pick', placeholder: 'Choose, or type a new name', none: 'No project', value: projectAbout(ctx, here), options: () => projectOptions(ctx), create: (text) => 'New project \u201c' + text + '\u201d' },
    { id: 'customer', label: cap(word), kind: 'pick', placeholder: 'Choose, or type a new name', when: (now) => !!(now.project && now.project.create), value: customer && { id: customer.id, label: nameOf(store, customer) }, options: () => customerOptions(ctx), create: (text) => 'New ' + word + ' \u201c' + text + '\u201d' },
    { id: 'task', label: 'Task', kind: 'pick', follows: 'project', placeholder: 'Choose, or type a new name', none: 'No task', when: (now) => !!now.project, value: known ? { id: known.id, label: nameOf(store, known) } : null, options: (now) => taskOptions(ctx, now.project && now.project.id), create: (text) => 'New task \u201c' + text + '\u201d' },
  ]
}
/** What a picker gave, as booking() of time-actions.js takes it. */
export function bookedAt(ctx, { project, customer, task }) {
  const made = project && project.create
  const whose = !made || !customer ? null : customer.create ? { name: customer.create } : customer.id
  const begins = made && ctx.hooks.timeNewProject ? ctx.hooks.timeNewProject(typeof whose === 'string' ? whose : null) : {}
  return {
    project: !project ? null : made ? { ...begins, name: project.create, customer: whose } : project.id,
    task: !project || !task ? null : task.create ? { name: task.create } : task.id,
  }
}

// ---- entries ----

/** The letters of a project on its colour, as tile() of pieces.js takes it. One that is gone, or none, has no colour. */
export function projectMark(ctx, id, name) {
  const rec = id && ctx.store.get(id)
  return { text: initials(name) || '\u2013', colour: rec ? colourOf(ctx.store, rec) : null }
}
export const projectWords = (one) => (one.projectName || 'No project') + (one.gone ? ' (deleted)' : '')
/** "Website \u00b7 Writing" */
export const placeWords = (one) => [projectWords(one), one.taskName || one.cardTitle].filter(Boolean).join(' \u00b7 ')
export const longerThan = (one, ctx) => one.running && ctx.now() - Date.parse(one.start) > forgottenAfter(ctx) * 1000

/** What is odd about the entries `list` (as entryView gives them), by id: { word, tone }. Nothing is ever corrected. */
export function oddOnes(ctx, list) {
  const recs = list.map((one) => ctx.store.get(one.id)).filter(Boolean)
  const out = new Map()
  for (const { a, b, seconds } of overlaps(recs, ctx.now())) for (const id of [a, b]) out.set(id, { word: 'Overlaps by ' + hours(Math.max(60, seconds)), tone: 'warn' })
  for (const ids of twins(recs)) for (const id of ids) out.set(id, { word: 'Entered twice?', tone: 'warn' })
  for (const one of list) {
    if (one.odd.includes('backwards')) out.set(one.id, { word: 'Ends before it begins', tone: 'bad' })
    else if (one.odd.includes('both')) out.set(one.id, { word: 'Has two lengths', tone: 'bad' })
    else if (one.odd.includes('future')) out.set(one.id, { word: 'Starts later than now', tone: 'bad' })
    else if (longerThan(one, ctx)) out.set(one.id, { word: 'Forgotten?', tone: 'warn' })
    else if (one.day === null) out.set(one.id, { word: 'Has no day', tone: 'warn' })
  }
  return out
}
/** What `list` of entries comes to, for figureRow: `worked` is the line below the first. What still runs is not in it. */
export function sumFigures(ctx, { seconds, billable, worth }, worked, values) {
  const part = seconds ? Math.round((billable / seconds) * 100) : 0
  return [
    { id: 'worked', label: 'Worked', value: hours(seconds) + ' h', line: worked, values },
    { id: 'billable', label: 'Billable', value: hours(billable) + ' h', line: !seconds ? 'nothing yet' : billable === seconds ? 'all of it' : billable === 0 ? 'none of it' : Math.min(99, Math.max(1, part)) + '% of it' },
    ...(worth > 0 ? [{ id: 'worth', label: 'Worth', value: amount(worth, currencyOf(ctx)), line: 'where an hour has a price' }] : []),
  ]
}
export const heldAt = (ctx, id) => (ctx.hooks.timeHeld && ctx.hooks.timeHeld(id)) || null
export const viewOf = (ctx, id) => (ctx.store.get(id) ? entryView(ctx.store, ctx.store.get(id), ctx.now()) : null)
/** When it was: "9:00 \u2013 10:30", "since 9:00", or nothing for a length that was typed. */
export function whenWords(ctx, one) {
  if (!one.start) return ''
  const since = dayOf(Date.parse(one.start))
  if (one.running) return 'since ' + (since === todayOf(ctx) ? '' : beenWords(since, todayOf(ctx)) + ', ') + clock(one.start)
  return clock(one.start) + ' \u2013 ' + clock(one.end)
}

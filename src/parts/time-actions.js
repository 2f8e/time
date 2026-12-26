// What changes time, projects and customers. Each function is one step of undo, for a page as for the command line.
// `now` is handed in. A mistake is refused with a PlanfileError before anything is changed.
import { PlanfileError } from '../core/errors.js'
import { dayOf, dayOfEntry, isRunning } from './time-count.js'

const refuse = (message, info) => new PlanfileError('E_VALIDATION', message, info)
const iso = (at) => new Date(at).toISOString()
const live = (store, id, type) => {
  const rec = store.get(id)
  if (!rec || rec.type !== type) throw new PlanfileError('E_NOT_FOUND', 'there is no such ' + type, { id })
  return rec
}

/**
 * What an entry takes over from where it is booked: the names as they are now, and the rate. A rate is only taken from
 * a project that is billed by the hour. `billable`: true, unless the task says otherwise. It is always written, since
 * a mark that is missing counts as no.
 */
function bookedOn(store, { project = null, task = null, card = null }) {
  const out = { project, task, card, customerName: null, projectName: null, taskName: null, cardTitle: null, rate: null, billable: true }
  if (task !== null) {
    const rec = live(store, task, 'task')
    if (project !== null && store.value(rec, 'project') !== project) throw refuse('the task belongs to another project', { task, project })
    out.project = store.value(rec, 'project')
    out.taskName = store.value(rec, 'name')
    out.billable = store.value(rec, 'billable')
  }
  if (out.project !== null) {
    const rec = live(store, out.project, 'project')
    out.projectName = store.value(rec, 'name')
    const customer = store.value(rec, 'customer') === null ? undefined : store.get(store.value(rec, 'customer'))
    if (customer) out.customerName = store.value(customer, 'name')
    if (store.value(rec, 'billing') === 'hourly') out.rate = store.value(rec, 'rate')
  }
  if (card !== null) out.cardTitle = store.value(live(store, card, 'card'), 'title')
  return out
}

/** The running entries, the oldest first. `member`: only those of one person (null: those that name nobody). */
export function running(store, member) {
  return store
    .list('time', { where: (entry) => isRunning(entry) && (member === undefined || store.value(entry, 'member') === member) })
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.id < b.id ? -1 : 1))
}

/** Start: a new entry that runs from `at` (now, when left out). What the same person had running ends there. → its id */
export function startTimer(store, { project, task, card, member = null, note = null, billable, at }, now) {
  const from = at === undefined ? now : at
  const before = running(store, member)
  const later = before.find((entry) => Date.parse(entry.start) > from)
  if (later) throw refuse('something else was started after that; stop it first', { id: later.id })
  const booked = bookedOn(store, { project, task, card })
  return store.tx('Start timer', (t) => {
    for (const entry of before) t.update(entry.id, { end: iso(from) })
    return t.create('time', { ...booked, billable: billable === undefined ? booked.billable : billable, member, note, start: iso(from), day: dayOf(from) })
  })
}

/** Stop these running entries at `at`. */
export function stopTimers(store, ids, at) {
  for (const id of ids) {
    const entry = live(store, id, 'time')
    if (!isRunning(entry)) throw refuse('it does not run any more', { id })
    if (Date.parse(entry.start) > at) throw refuse('that is before it was started', { id })
  }
  store.tx(ids.length === 1 ? 'Stop timer' : 'Stop timers', (t) => ids.forEach((id) => t.update(id, { end: iso(at) })))
}

/** Add time afterwards: either `minutes` on `day`, or from `from` till `till`. → the id */
export function logTime(store, { project, task, card, member = null, note = null, billable, day, minutes, from, till }) {
  const booked = bookedOn(store, { project, task, card })
  let when
  if (from !== undefined) {
    if (!(till > from)) throw refuse('it ends before it begins')
    when = { start: iso(from), end: iso(till), day: dayOf(from) }
  } else {
    if (!Number.isInteger(minutes) || minutes <= 0) throw refuse('a length has to be at least a minute')
    when = { minutes, day }
  }
  return store.tx('Add time', (t) => t.create('time', { ...booked, billable: billable === undefined ? booked.billable : billable, member, note, ...when }))
}

/** Book entries on another project or task: their names and rates become those of the new place. */
export function rebook(store, ids, where) {
  const { card, cardTitle, ...booked } = bookedOn(store, where)
  store.tx('Move time', (t) => ids.forEach((id) => t.update(id, booked)))
}

/**
 * Give the entries of a project from one day to another (both included; null: no limit) the rate it has now. This is
 * the only way a new rate reaches old time. → how many were changed
 */
export function useNewRate(store, projectId, first, last) {
  const project = live(store, projectId, 'project')
  const rate = store.value(project, 'billing') === 'hourly' ? store.value(project, 'rate') : null
  const old = store.list('time', { where: { project: projectId } }).filter((entry) => {
    const day = dayOfEntry(entry)
    return store.value(entry, 'rate') !== rate && (first === null || (day !== null && day >= first)) && (last === null || (day !== null && day <= last))
  })
  if (old.length) store.tx('Use the new rate', (t) => old.forEach((entry) => t.update(entry.id, { rate })))
  return old.length
}

/** What a project is billed by: { rate } by the hour, { price } at a fixed price; null leaves the amount open. */
function billing({ rate, price }) {
  if (rate !== undefined && price !== undefined) throw refuse('a project is billed by the hour or at a fixed price, not both')
  for (const cents of [rate, price]) if (cents !== undefined && cents !== null && (!Number.isInteger(cents) || cents < 0)) throw refuse('an amount is a whole number of cents, not below zero')
  // The other amount goes: it would come back unseen when the project is switched again.
  if (price !== undefined) return { billing: 'fixed', price, rate: null }
  return rate === undefined ? {} : { billing: 'hourly', rate, price: null }
}

/** A new project. `customer` is an id, or { name } for a new one. → its id */
export function addProject(store, { name, customer = null, budget = null, tasks = [], ...amounts }) {
  if (!name) throw refuse('a project needs a name')
  const bill = billing(amounts)
  return store.tx('Add project', (t) => {
    const id = t.create('project', { name, budget, customer: customer && customer.name ? t.create('customer', customer) : customer, ...bill })
    for (const task of tasks) t.create('task', { project: id, name: task, billable: true })
    return id
  })
}

/** Change a project: any of name, customer (as above), budget, rate or price, and `tasks` to add. */
export function editProject(store, id, { name, customer, budget, tasks = [], ...amounts }) {
  live(store, id, 'project')
  if (name === null || name === '') throw refuse('a project needs a name')
  const bill = billing(amounts)
  store.tx('Edit project', (t) => {
    t.update(id, { name, budget, customer: customer && customer.name ? t.create('customer', customer) : customer, ...bill })
    for (const task of tasks) t.create('task', { project: id, name: task, billable: true })
  })
}

export function archiveProject(store, id, archived) {
  live(store, id, 'project')
  store.tx(archived ? 'Archive project' : 'Bring project back', (t) => t.update(id, { archived }))
}

/** Delete a project with its tasks. The time spent on it stays, with the name it was kept under. */
export function removeProject(store, id) {
  live(store, id, 'project')
  store.tx('Delete project', (t) => t.remove(id))
}
/** Bring back a project that was deleted, with the tasks that went with it. */
export function bringBackProject(store, id) {
  store.tx('Bring project back', (t) => t.restore(id))
}

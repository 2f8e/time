// What changes time, projects and customers. Each function is one step of undo, for a page as for the command line.
// `now` is handed in. A mistake is refused with a PlanfileError before anything is changed.
import { PlanfileError } from '../core/errors.js'
import { dayOf, dayOfEntry, isRunning, secondsOf } from './time-count.js'
import { daysBetween } from './time-days.js'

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

/**
 * Where time is booked, when some of it may have to be made first: `project` is an id, null, or { name, customer, … } for
 * a new one, whose customer is an id, null or { name }; `task` is an id, null, or { name } for a new one.
 * → a function that makes what is missing, in the transaction it is given, and returns the fields of the entry
 */
function booking(store, { project = null, task = null, card = null }) {
  const [newProject, newTask] = [project && project.name ? project : null, task && task.name ? task : null]
  if ((project && !newProject && typeof project !== 'string') || (task && !newTask && typeof task !== 'string')) throw refuse('it needs a name')
  if (newTask && !project) throw refuse('a task belongs to a project: choose one', { task: newTask.name })
  if (newProject && task && !newTask) throw refuse('the task belongs to another project', { task })
  const known = bookedOn(store, { project: newProject ? null : project, task: newTask ? null : task, card })
  const customer = newProject && typeof newProject.customer === 'string' ? live(store, newProject.customer, 'customer') : null
  return (t) => {
    const out = { ...known }
    if (newProject) {
      const { customer: whose = null, ...fields } = newProject
      const id = t.create('project', { ...fields, customer: customer ? customer.id : whose && whose.name ? t.create('customer', { name: whose.name }) : null })
      const made = t.get(id)
      Object.assign(out, { project: id, projectName: made.name, customerName: customer ? store.value(customer, 'name') : whose ? whose.name : null, rate: fields.billing === 'fixed' || !Number.isInteger(fields.rate) ? null : fields.rate })
    }
    if (newTask) Object.assign(out, { task: t.create('task', { project: out.project, billable: true, ...newTask }), taskName: newTask.name })
    return out
  }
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
  const book = booking(store, { project, task, card })
  return store.tx('Start timer', (t) => {
    for (const entry of before) t.update(entry.id, { end: iso(from) })
    const booked = book(t)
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
  const book = booking(store, { project, task, card })
  let when
  if (from !== undefined) {
    if (!(till > from)) throw refuse('it ends before it begins')
    when = { start: iso(from), end: iso(till), day: dayOf(from) }
  } else {
    if (!Number.isInteger(minutes) || minutes <= 0) throw refuse('a length has to be at least a minute')
    when = { minutes, day }
  }
  return store.tx('Add time', (t) => {
    const booked = book(t)
    return t.create('time', { ...booked, billable: billable === undefined ? booked.billable : billable, member, note, ...when })
  })
}

/** What an entry was about, as far as it is still there: for once more of the same. */
function sameAgain(store, id) {
  const entry = live(store, id, 'time')
  const [project, task, card] = ['project', 'task', 'card'].map((field) => store.value(entry, field))
  const there = (one, type) => (one !== null && store.get(one) && store.get(one).type === type ? one : null)
  const at = { project: there(project, 'project'), task: there(task, 'task'), card: there(card, 'card') }
  if (project !== null && at.project === null) throw refuse('its project was deleted: bring it back, or start on another one', { id: project })
  return { ...at, member: store.value(entry, 'member'), note: store.value(entry, 'note'), billable: store.value(entry, 'billable') }
}
/** Go on with what an entry was about: a new entry that runs from now. → its id */
export const continueTime = (store, id, now) => startTimer(store, sameAgain(store, id), now)
/** The same once more, as long as it was, on `day`. → the id */
export function repeatTime(store, id, day) {
  const entry = live(store, id, 'time')
  if (isRunning(entry)) throw refuse('it still runs', { id })
  return logTime(store, { ...sameAgain(store, id), day, minutes: Math.max(1, Math.round(secondsOf(entry, 0) / 60)) })
}

/**
 * Another length for an entry: { minutes }, or { from, till }, as readLength() gives them. One that was measured keeps
 * its start, and ends that much later; one that was typed keeps its day.
 */
export function changeLength(store, id, { minutes, from, till }) {
  const entry = live(store, id, 'time')
  if (isRunning(entry)) throw refuse('it still runs: stop it first', { id })
  if (from === undefined && (!Number.isInteger(minutes) || minutes <= 0)) throw refuse('a length has to be at least a minute')
  if (from !== undefined && !(till > from)) throw refuse('it ends before it begins')
  const patch = from !== undefined
    ? { start: iso(from), end: iso(till), minutes: null, day: dayOf(from) }
    : store.value(entry, 'start') === null
      ? { minutes, end: null }
      : { end: iso(Date.parse(entry.start) + minutes * 60000), minutes: null }
  store.tx('Edit length', (t) => t.update(id, patch))
}
/** Another start for an entry that runs. */
export function changeStart(store, id, at, now) {
  const entry = live(store, id, 'time')
  if (!isRunning(entry)) throw refuse('it does not run any more', { id })
  if (at > now) throw refuse('that is still to come', { id })
  store.tx('Edit start', (t) => t.update(id, { start: iso(at), day: dayOf(at) }))
}
/** Another day for an entry. One that was measured keeps its times of day. */
export function changeDay(store, id, day) {
  const entry = live(store, id, 'time')
  if (isRunning(entry)) throw refuse('it still runs: stop it first', { id })
  const start = store.value(entry, 'start')
  if (start === null) return void store.tx('Edit day', (t) => t.update(id, { day }))
  const by = daysBetween(dayOf(Date.parse(start)), day)
  const moved = (instant) => {
    const d = new Date(Date.parse(instant))
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + by, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).toISOString()
  }
  store.tx('Edit day', (t) => t.update(id, { start: moved(start), end: moved(entry.end), day }))
}
export function removeTime(store, ids) {
  for (const id of ids) live(store, id, 'time')
  store.tx('Delete time', (t) => ids.forEach((id) => t.remove(id)))
}

/**
 * Book entries on another project or task: their names and rates become those of the new place. Whether they are billed
 * follows too, unless somebody had said otherwise for the entry itself.
 */
export function rebook(store, ids, where) {
  const book = booking(store, where)
  store.tx('Move time', (t) => {
    const { card, cardTitle, ...booked } = book(t)
    for (const id of ids) {
      const entry = live(store, id, 'time')
      const task = store.value(entry, 'task') === null ? undefined : store.get(store.value(entry, 'task'))
      const own = store.value(entry, 'billable') !== (task ? store.value(task, 'billable') : true)
      t.update(id, own ? { ...booked, billable: undefined } : booked)
    }
  })
}

/**
 * Give the entries of a project from one day to another (both included; null: no limit) the rate it has now. This is
 * the only way a new rate reaches old time. `held(id)`: whether one is to be left as it is. → how many were changed
 */
export function useNewRate(store, projectId, first, last, held = () => false) {
  const project = live(store, projectId, 'project')
  const rate = store.value(project, 'billing') === 'hourly' ? store.value(project, 'rate') : null
  const old = store.list('time', { where: { project: projectId } }).filter((entry) => {
    const day = dayOfEntry(entry)
    return store.value(entry, 'rate') !== rate && !held(entry.id) && (first === null || (day !== null && day >= first)) && (last === null || (day !== null && day <= last))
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

/** What a project is billed by. The other amount goes: it would come back unseen when it is switched again. */
export function setBilling(store, id, way) {
  live(store, id, 'project')
  store.tx('Edit project', (t) => t.update(id, way === 'fixed' ? { billing: way, rate: null } : { billing: 'hourly', price: null }))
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

// ---- tasks ----

/** A new task. → its id */
export function addTask(store, project, { name, estimate = null, billable = true }) {
  live(store, project, 'project')
  if (!name) throw refuse('a task needs a name')
  return store.tx('Add task', (t) => t.create('task', { project, name, estimate, billable }))
}
/** Done, or not after all. A task that is done is no longer offered, and keeps its time. */
export function finishTask(store, id, done) {
  live(store, id, 'task')
  store.tx(done ? 'Finish task' : 'Open task again', (t) => t.update(id, { archived: done }))
}
/** Delete a task. The time spent on it stays, with the name it was kept under. */
export function removeTask(store, id) {
  live(store, id, 'task')
  store.tx('Delete task', (t) => t.remove(id))
}

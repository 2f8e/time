// What Time adds to the command-line tool (docs/PARTS.md): start, stop, log, report, projects. They change a file by
// the same functions as the pages will (src/parts/time-actions.js), one step each, and write once or not at all.
//
// A project, a task and a customer are named by their id or their whole name. Capitals do not matter. A part of a name
// is never taken for the name; the message says what is close.
import { change, context, fail, oneLine, openWorkspace, usageError } from '../cli/files.js'
import { titleOf } from '../core/format.js'
import { addProject, archiveProject, editProject, logTime, removeProject, running, startTimer, stopTimers } from '../parts/time-actions.js'
import { dayOf, overlaps } from '../parts/time-count.js'
import { addUp, csvOf, entriesOf, entryLine, entryView, standing } from '../parts/time-report.js'
import { clock, hours, money, readDay, readLength, readMoment, readMoney } from '../parts/time-words.js'

const fold = (text) => oneLine(text).toLowerCase().normalize('NFC')
const say = (text) => '"' + oneLine(text) + '"'
const nameOf = (store, rec) => store.value(rec, 'name') || ''
const currencyOf = (store) => (store.get('ws') && store.value(store.get('ws'), 'currency')) || 'USD'

/** What was read, or a usage error with the reason. */
function read(got, option) {
  if (!got.ok) throw usageError((option ? option + ': ' : '') + got.reason)
  return got
}

/** The one of `all` that `said` names. Those in use count before archived ones. */
function pick(store, kind, all, said, hint = '') {
  const exact = all.find((rec) => rec.id === said)
  if (exact) return exact
  let fits = all.filter((rec) => fold(nameOf(store, rec)) === fold(said))
  if (fits.length > 1 && fits.some((rec) => store.value(rec, 'archived') !== true)) fits = fits.filter((rec) => store.value(rec, 'archived') !== true)
  if (fits.length === 1) return fits[0]
  if (fits.length > 1) throw fail('E_VALIDATION', fits.length + ' ' + kind + 's are called ' + say(said) + ': use the id (' + fits.slice(0, 5).map((rec) => rec.id).join(', ') + ')')
  const near = fold(said) === '' ? [] : all.filter((rec) => fold(nameOf(store, rec)).includes(fold(said))).slice(0, 3)
  throw fail('E_NOT_FOUND', 'no ' + kind + ' is called ' + say(said) + (near.length ? '; there is ' + near.map((rec) => say(nameOf(store, rec))).join(', ') : '') + hint)
}
const projectNamed = (store, said) => pick(store, 'project', store.list('project'), said, ' (make it with: projects FILE --add NAME)')

/** Where time is booked: a project that is in use, and one of its tasks. */
function place(store, a) {
  const project = projectNamed(store, a.project)
  if (store.value(project, 'archived') === true) throw fail('E_STATE', 'the project ' + say(nameOf(store, project)) + ' is archived')
  const task = a.task === undefined ? null : pick(store, 'task', store.children(project.id, 'task'), a.task, ' in ' + say(nameOf(store, project)) + ' (make it with: projects FILE --edit NAME --task TASK)')
  return { project: project.id, task: task && task.id, note: a.note === undefined ? null : oneLine(a.note) || null, billable: a['not-billable'] ? false : undefined }
}

/** A line for each entry the new one lies over. Nothing is corrected. */
function warnings(store, id, now) {
  return overlaps(store.list('time'), now)
    .filter((pair) => pair.a === id || pair.b === id)
    .map((pair) => 'overlaps by ' + hours(pair.seconds) + ' with ' + entryLine(entryView(store, store.get(pair.a === id ? pair.b : pair.a), now)))
}

const view = (store, entry) => entry
const wasRunning = (store, entry, now) => 'stopped ' + (entry.projectName || '(no project)') + ' at ' + clock(entry.end) + ', ' + hours(entryView(store, entry, now).seconds)

function cmdStart(a, io) {
  return change({ file: a.file, json: a.json, view }, io, (store, ctx) => {
    const now = ctx.now()
    const at = a.at === undefined ? undefined : read(readMoment(a.at, now), '--at').at
    const before = running(store, null).map((entry) => entry.id)
    const id = startTimer(store, { ...place(store, a), at }, now)
    const entry = store.get(id)
    return { lines: [...before.map((old) => wasRunning(store, store.get(old), now)), 'started ' + entry.projectName + (entry.taskName ? ' / ' + entry.taskName : '') + ' at ' + clock(entry.start), ...warnings(store, id, now)], ids: [id] }
  })
}

function cmdStop(a, io) {
  return change({ file: a.file, json: a.json, view }, io, (store, ctx) => {
    const now = ctx.now()
    const all = running(store)
    if (all.length === 0) throw fail('E_STATE', 'nothing is running')
    const since = Date.parse(all[all.length - 1].start) // it ends all of them, so it lies after the last start
    const at = a.at === undefined ? now : read(readMoment(a.at, now, since), '--at').at
    stopTimers(store, all.map((entry) => entry.id), at)
    return { lines: all.map((entry) => wasRunning(store, store.get(entry.id), now)), ids: all.map((entry) => entry.id) }
  })
}

function cmdLog(a, io) {
  return change({ file: a.file, json: a.json, view }, io, (store, ctx) => {
    const now = ctx.now()
    const day = a.day === undefined ? dayOf(now) : read(readDay(a.day, now), '--day').day
    const { ok, ...length } = read(readLength(a.length, day))
    const id = logTime(store, { ...place(store, a), day, ...length })
    return { lines: ['added ' + entryLine(entryView(store, store.get(id), now)), ...warnings(store, id, now)], ids: [id] }
  })
}

/** Lines of columns: every column as wide as its widest field; those named in `right` stand at the right. */
function columns(rows, right) {
  const wide = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)))
  return rows.map((row) => row.map((text, i) => (right.includes(i) ? text.padStart(wide[i]) : text.padEnd(wide[i]))).join('  ').trimEnd())
}

/** How a project is billed, in words, with what an hour of a fixed price comes to so far. */
function billed(store, project, now) {
  const is = standing(store, project, now)
  const cash = (cents) => money(cents, currencyOf(store))
  if (is.fixed) return 'fixed price' + (is.price === null ? '' : ' ' + cash(is.price) + (is.hourly === null ? '' : ', ' + cash(is.hourly) + ' an hour so far'))
  const rate = store.value(project, 'rate')
  return rate === null ? '' : cash(rate) + ' an hour'
}

function cmdReport(a, io) {
  const ctx = context(io)
  const now = ctx.now()
  const { store } = openWorkspace(a.file, ctx)
  const by = a.by === undefined ? 'project' : a.by
  if (!['project', 'task', 'day', 'entry'].includes(by)) throw usageError('--by: project, task, day or entry')
  const day = (said, option) => (said === undefined ? null : read(readDay(said, now), option).day)
  const entries = entriesOf(store, { first: day(a.from, '--from'), last: day(a.to, '--to'), project: a.project === undefined ? null : projectNamed(store, a.project).id, customer: a.customer === undefined ? null : pick(store, 'customer', store.list('customer'), a.customer).id }, now)
  const currency = currencyOf(store)
  if (a.csv) {
    ctx.out(csvOf(entries, currency).replace(/\r\n$/, ''))
    return { code: 0 }
  }
  const sum = addUp(entries, by === 'entry' ? 'day' : by)
  if (a.json) {
    ctx.out(JSON.stringify(by === 'entry' ? entries : { ...sum, currency }, null, 2))
    return { code: 0 }
  }
  const left = sum.running ? [count(sum.running) + ' still running and left out'] : []
  if (sum.total.count === 0) {
    ctx.out(['no time', ...left].join('\n'))
    return { code: 0 }
  }
  const cash = (cents) => (cents ? money(cents, currency) : '')
  const rows = by === 'entry'
    ? entries.filter((one) => !one.running).map((one) => [entryLine(one), '', cash(one.worth), one.id])
    : sum.groups.map((one) => {
        const project = by === 'project' && one.project !== null ? store.get(one.project) : undefined
        return [(one.name || '(no project)') + (one.gone ? ' (deleted)' : ''), hours(one.seconds), cash(one.worth), project && standing(store, project, now).fixed ? billed(store, project, now) : '']
      })
  ctx.out([...columns([...rows, ['Total', hours(sum.total.seconds), cash(sum.total.worth), '']], [1, 2]), ...left].join('\n'))
  return { code: 0 }
}
const count = (n) => n + (n === 1 ? ' entry is' : ' entries are')

function projectLine(store, project, now) {
  const customer = store.value(project, 'customer') === null ? undefined : store.get(store.value(project, 'customer'))
  const is = standing(store, project, now)
  const tasks = store.children(project.id, 'task').filter((task) => store.value(task, 'archived') !== true).map((task) => oneLine(nameOf(store, task)))
  return [
    oneLine(nameOf(store, project)), customer && '(' + oneLine(nameOf(store, customer)) + ')', billed(store, project, now),
    hours(is.seconds) + (is.budget === null ? '' : ' of ' + hours(is.budget)), tasks.length > 0 && 'tasks: ' + tasks.join(', '), store.value(project, 'archived') === true && '[archived]',
  ].filter(Boolean).join('  ')
}

function cmdProjects(a, io) {
  const does = ['add', 'edit', 'archive', 'unarchive', 'delete'].filter((name) => a[name] !== undefined)
  const options = ['to', 'customer', 'rate', 'fixed', 'budget'].filter((name) => a[name] !== undefined).concat(a.task.length ? ['task'] : [])
  if (does.length > 1) throw usageError('projects: one change at a time')
  if (does.length === 0) {
    if (options.length) throw usageError('projects: --' + options[0] + ' goes with --add or --edit')
    const ctx = context(io)
    const { store } = openWorkspace(a.file, ctx)
    const all = store.list('project').sort((x, y) => (fold(nameOf(store, x)) < fold(nameOf(store, y)) ? -1 : 1))
    ctx.out(a.json ? JSON.stringify(all, null, 2) : all.length ? all.map((project) => projectLine(store, project, ctx.now())).join('\n') : 'no projects yet (make one with: projects FILE --add NAME)')
    return { code: 0 }
  }
  const [what] = does
  if (options.length && what !== 'add' && what !== 'edit') throw usageError('projects: --' + options[0] + ' goes with --add or --edit')
  if (what === 'add' && a.to !== undefined) throw usageError('projects: --to goes with --edit')
  if (what === 'edit' && options.length === 0) throw usageError('projects: --edit needs something to change')
  const amount = (said, option) => (said === undefined ? undefined : said === 'none' ? null : read(readMoney(said), option).cents)
  return change({ file: a.file, json: a.json, view }, io, (store, ctx) => {
    const now = ctx.now()
    const patch = { rate: amount(a.rate, '--rate'), price: amount(a.fixed, '--fixed'), tasks: a.task.map(oneLine) }
    if (patch.tasks.includes('')) throw usageError('--task: a task needs a name')
    if (a.budget !== undefined) {
      const got = a.budget === 'none' ? { minutes: null } : read(readLength(a.budget, dayOf(now), 'h'), '--budget')
      if (got.minutes === undefined) throw usageError('--budget: a number of hours')
      patch.budget = got.minutes
    }
    if (a.customer !== undefined) {
      const all = store.list('customer')
      const known = a.customer === 'none' || all.some((rec) => rec.id === a.customer || fold(nameOf(store, rec)) === fold(a.customer))
      patch.customer = a.customer === 'none' ? null : known ? pick(store, 'customer', all, a.customer).id : { name: oneLine(a.customer) }
      if (patch.customer && patch.customer.name === '') throw usageError('--customer: a customer needs a name')
    }
    if (what === 'add') {
      const name = oneLine(a.add)
      if (name === '') throw usageError('--add: a project needs a name')
      if (store.list('project').some((rec) => store.value(rec, 'archived') !== true && fold(nameOf(store, rec)) === fold(name))) throw fail('E_EXISTS', 'there is a project called ' + say(name) + ' already')
      const id = addProject(store, { ...patch, name })
      return { lines: ['added ' + projectLine(store, store.get(id), now)], ids: [id] }
    }
    const project = projectNamed(store, a[what])
    if (what === 'edit') {
      if (a.to !== undefined) {
        patch.name = oneLine(a.to)
        if (patch.name === '') throw usageError('--to: a project needs a name')
      }
      const old = store.list('time', { where: { project: project.id } }).length
      const before = [store.value(project, 'rate'), store.value(project, 'billing')].join()
      editProject(store, project.id, patch)
      const now2 = store.get(project.id)
      const kept = old > 0 && before !== [store.value(now2, 'rate'), store.value(now2, 'billing')].join()
      return { lines: ['changed ' + projectLine(store, now2, now), ...(kept ? ['the time entered so far keeps the rate it was made with'] : [])], ids: [project.id] }
    }
    if (what === 'delete') {
      const kept = store.list('time', { where: { project: project.id } }).length
      removeProject(store, project.id)
      return { lines: ['deleted ' + say(nameOf(store, project)) + (kept ? ', and kept ' + kept + (kept === 1 ? ' time entry' : ' time entries') : '')], ids: [project.id] }
    }
    archiveProject(store, project.id, what === 'archive')
    return { lines: [(what === 'archive' ? 'archived ' : 'brought back ') + say(nameOf(store, project))], ids: [project.id] }
  })
}

const PLACE = ['task', 'note']
/** name → { usage, args, values, flags, multi, alias, run(parsed, io) }: src/cli/main.js says what each means. */
export const COMMANDS = {
  start: {
    usage: 'start <file> <project> [--task t] [--note n] [--at 9:00] [--not-billable]',
    args: 2, values: [...PLACE, 'at'], flags: ['json', 'not-billable'],
    run: (a, io) => cmdStart({ ...a, file: a._[0], project: a._[1] }, io),
  },
  stop: { usage: 'stop <file> [--at 17:30]', args: 1, values: ['at'], flags: ['json'], run: (a, io) => cmdStop({ ...a, file: a._[0] }, io) },
  log: {
    usage: 'log <file> <project> <1:30 | 90m | 9-10:30> [--day yesterday] [--task t] [--note n] [--not-billable]',
    args: 3, values: [...PLACE, 'day'], flags: ['json', 'not-billable'],
    run: (a, io) => cmdLog({ ...a, file: a._[0], project: a._[1], length: a._[2] }, io),
  },
  report: {
    usage: 'report <file> [--from d] [--to d] [--project p] [--customer c] [--by project|task|day|entry] [--csv | --json]',
    args: 1, values: ['from', 'to', 'project', 'customer', 'by'], flags: ['csv', 'json'],
    run: (a, io) => cmdReport({ ...a, file: a._[0] }, io),
  },
  projects: {
    usage: 'projects <file> [--add n | --edit n [--to n] | --archive n | --unarchive n | --delete n] [--customer c] [--rate 90 | --fixed 2500] [--budget 40h] [--task t]...',
    args: 1, values: ['add', 'edit', 'to', 'archive', 'unarchive', 'delete', 'customer', 'rate', 'fixed', 'budget'], multi: ['task'], flags: ['json'],
    run: (a, io) => cmdProjects({ ...a, file: a._[0] }, io),
  },
}

/** Their part of the text of `help`. */
export const HELP = `Time: a project, task or customer is its id or its whole name
  start <file> <project> [--task t] [--note n] [--at 9:00] [--not-billable]
        starts now, or at the time given, and stops what was running
  stop <file> [--at 17:30]
  log <file> <project> <length> [--day d] [--task t] [--note n] [--not-billable]
        lengths: 1:30, 90m, 1.5h, or from and to: 9-10:30, 9am-1pm; days: 2027-01-15, today, yesterday, -3d
  report <file> [--from d] [--to d] [--project p] [--customer c] [--by project|task|day|entry] [--csv | --json]
        time and what it is worth; --csv for a spreadsheet
  projects <file> [--add n | --edit n [--to n] | --archive n | --unarchive n | --delete n] [project options]
        project options: --customer c, --rate 90 (by the hour) or --fixed 2500, --budget 40h, --task t (a new one)
        a customer that is not known is added; none clears an option; without a change the projects are listed

`

/** The operations `apply` takes, as examples with this app's own types, for `help`. */
export const EXAMPLE = '{"op":"create","type":"time","fields":{"project":"<project id>","projectName":"Website","day":"2027-01-15","minutes":90,"billable":true,"rate":9000}}\n        log fills in the names and the rate; this writes only what it is given, and time without billable and a rate is worth nothing'

/** What `export --md` prints: the projects with their tasks. */
export function outline(store) {
  const words = (rec) => oneLine(nameOf(store, rec)) || '(unnamed)'
  const lines = ['# ' + titleOf(store.data())]
  for (const project of store.list('project')) {
    lines.push('', '## ' + words(project))
    const tasks = store.children(project.id, 'task')
    if (tasks.length) lines.push('', ...tasks.map((task) => '- ' + words(task)))
  }
  return lines.join('\n')
}

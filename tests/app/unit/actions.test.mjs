// What changes time (src/parts/time-actions.js): one step of undo each, refused whole or done whole.
import { at, storeAt } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { addProject, archiveProject, bringBackProject, editProject, logTime, rebook, removeProject, running, startTimer, stopTimers, useNewRate } from '../../../src/parts/time-actions.js'
import { entriesOf, standing } from '../../../src/parts/time-report.js'

const t = suite('actions')
const time = { now: at('2027-01-15 09:00') }
const s = storeAt(time)
const iso = (text) => new Date(at('2027-01-15 ' + text)).toISOString()
const get = (id) => s.get(id)
const val = (id, ...fields) => fields.map((field) => s.value(s.get(id), field))
const nothingChanged = (code, run, words) => {
  const before = s.version
  t.throws(run, code, words)
  t.eq(s.version, before, words + ': nothing is changed')
}

const web = addProject(s, { name: 'Website', customer: { name: 'Smith' }, rate: 9000, budget: 600, tasks: ['Writing', 'Travel'] })
const [writing, travel] = s.children(web, 'task').map((task) => task.id)
s.tx('x', (tx) => tx.update(travel, { billable: false }))
const [smith] = s.list('customer').map((one) => one.id)
const fixed = addProject(s, { name: 'Relaunch', customer: smith, price: 250000 })
t.eq([val(web, 'billing', 'rate', 'price', 'customer', 'budget'), val(fixed, 'billing', 'rate', 'price', 'customer')], [['hourly', 9000, null, smith, 600], ['fixed', null, 250000, smith]], 'a project is billed by the hour or at a fixed price')
nothingChanged('E_VALIDATION', () => addProject(s, { name: 'X', customer: { name: 'New' }, rate: 1, price: 1 }), 'not by both')
nothingChanged('E_VALIDATION', () => addProject(s, { name: 'X', rate: 90.5 }), 'an amount is in whole cents')
nothingChanged('E_VALIDATION', () => addProject(s, { name: '' }), 'a project has a name')

// ---- the timer ----
const one = startTimer(s, { project: web, task: writing, note: 'Start page' }, time.now)
t.eq(val(one, 'customerName', 'projectName', 'taskName', 'rate', 'billable', 'day', 'start', 'end', 'minutes'), ['Smith', 'Website', 'Writing', 9000, true, '2027-01-15', iso('09:00'), null, null], 'start: an entry with the names and the rate as they are now, and no end')
time.now = at('2027-01-15 10:00')
const two = startTimer(s, { task: travel }, time.now)
t.eq([val(one, 'end'), val(two, 'project', 'billable', 'start'), running(s).map((entry) => entry.id)], [[iso('10:00')], [web, false, iso('10:00')], [two]], 'the next start ends the one before. A task brings its project, and says whether it is billed')
s.undo()
t.eq([get(two), val(one, 'end'), running(s).map((entry) => entry.id)], [undefined, [null], [one]], 'one undo takes back both')
s.redo()
nothingChanged('E_VALIDATION', () => startTimer(s, { project: fixed, at: at('2027-01-15 09:30') }, time.now), 'not before the start of what is running')
nothingChanged('E_NOT_FOUND', () => startTimer(s, { project: 'p_gone' }, time.now), 'not on a project that is not there')
nothingChanged('E_VALIDATION', () => startTimer(s, { project: fixed, task: writing }, time.now), 'not on a task of another project')
nothingChanged('E_VALIDATION', () => stopTimers(s, [two], at('2027-01-15 09:59')), 'nor stopped before its start')
const ann = s.tx('x', (tx) => tx.create('member', { name: 'Ann' }))
const hers = startTimer(s, { project: fixed, member: ann }, time.now)
t.eq([running(s).length, running(s, null).length, running(s, ann).map((entry) => entry.id), val(hers, 'rate')], [2, 1, [hers], [null]], 'somebody else\u2019s timer goes on beside it. A fixed price gives no rate')
time.now = at('2027-01-15 11:00')
stopTimers(s, [two, hers], time.now)
t.eq([running(s).length, val(two, 'end')], [0, [iso('11:00')]], 'stop')
nothingChanged('E_VALIDATION', () => stopTimers(s, [two], time.now), 'what does not run is not stopped again')

// ---- afterwards ----
const three = logTime(s, { project: web, day: '2027-01-14', minutes: 90 })
const four = logTime(s, { project: fixed, from: at('2027-01-14 23:00'), till: at('2027-01-15 01:00'), day: '2027-01-13' })
t.eq([val(three, 'day', 'minutes', 'start', 'end', 'rate'), val(four, 'day', 'minutes')], [['2027-01-14', 90, null, null, 9000], ['2027-01-14', null]], 'time added afterwards has a length, or a start and an end. Past midnight it is for the day it began')
for (const minutes of [0, -5, 1.5, undefined]) nothingChanged('E_VALIDATION', () => logTime(s, { project: web, day: '2027-01-14', minutes }), 'a length of ' + minutes)
nothingChanged('E_VALIDATION', () => logTime(s, { project: web, from: time.now, till: time.now }), 'a stretch without a length')

// ---- a new rate, and the other way of billing ----
const amounts = () => [one, three].map((id) => entriesOf(s, {}, time.now).find((entry) => entry.id === id).worth)
t.eq(amounts(), [9000, 13500], 'fixture: what the two are worth')
editProject(s, web, { rate: 12000 })
t.eq([val(web, 'rate'), amounts()], [[12000], [9000, 13500]], 'a new rate leaves the time that is there alone')
editProject(s, web, { price: 100000 })
t.eq([val(web, 'billing', 'rate', 'price'), amounts()], [['fixed', null, 100000], [9000, 13500]], 'and so does the change to a fixed price')
editProject(s, web, { rate: 12000 })
t.eq([useNewRate(s, web, '2027-01-14', '2027-01-14'), amounts(), useNewRate(s, web, '2027-01-14', '2027-01-14')], [1, [9000, 18000], 0], 'only when it is asked for, a stretch of days gets the new rate')
s.undo()
t.eq(amounts(), [9000, 13500], 'as one step')
rebook(s, [three], { project: fixed })
t.eq(val(three, 'project', 'projectName', 'task', 'rate', 'day', 'minutes'), [fixed, 'Relaunch', null, null, '2027-01-14', 90], 'time that is moved to another project takes the name and the rate from there, and keeps its length')
const stands = standing(s, get(fixed), time.now)
t.eq([stands.seconds, stands.hourly], [3600 + 5400 + 7200, 55556], 'what an hour of a fixed price comes to: 2,500 for four and a half hours')
t.eq([standing(s, get(web), time.now).budget, standing(s, get(addProject(s, { name: 'Empty', price: 5 })), time.now).hourly], [36000, null], 'the budget in seconds; before any time there is no hour to speak of')

// ---- away and back ----
archiveProject(s, web, true)
t.eq(val(web, 'archived'), [true], 'archive')
removeProject(s, web)
t.eq([get(web), get(writing), val(one, 'project', 'projectName')], [undefined, undefined, [web, 'Website']], 'delete takes the tasks, and leaves the time')
bringBackProject(s, web)
t.eq([!!get(web), !!get(writing)], [true, true], 'and both come back')
t.done()

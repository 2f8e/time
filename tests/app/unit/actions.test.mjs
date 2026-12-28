// What changes time (src/parts/time-actions.js): one step of undo each, refused whole or done whole.
import { at, storeAt } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { addProject, addTask, archiveProject, bringBackProject, changeDay, changeLength, changeStart, continueTime, editProject, finishTask, logTime, rebook, removeProject, removeTask, removeTime, repeatTime, running, startTimer, stopTimers, useNewRate } from '../../../src/parts/time-actions.js'
import { csvOf, doneWords, entriesOf, entryLine, entryView, standing } from '../../../src/parts/time-report.js'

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
{
  const free = logTime(s, { project: web, day: '2027-01-14', minutes: 5, billable: false })
  const plain = logTime(s, { project: web, day: '2027-01-14', minutes: 5 })
  rebook(s, [free, plain], { task: travel })
  const there = [val(free, 'billable'), val(plain, 'billable')]
  rebook(s, [free, plain], { project: fixed })
  t.eq([there, val(free, 'billable', 'project'), val(plain, 'billable')], [[[false], [false]], [true, fixed], [true]], 'what is billed follows the place')
  s.tx('x', (tx) => tx.update(free, { billable: false }))
  rebook(s, [free], { project: web, task: writing })
  t.eq(val(free, 'billable', 'taskName'), [false, 'Writing'], 'but what somebody said for the entry itself stays')
  removeTime(s, [free, plain])
}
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
// ---- what is not there yet is made with the entry, in one step ----
const counts = () => ['customer', 'project', 'task', 'time'].map((type) => s.list(type).length)
const before = counts()
const made = logTime(s, { project: { name: 'Help', customer: { name: 'Jones' }, rate: 8000 }, task: { name: 'Call' }, day: '2027-01-14', minutes: 60 })
t.eq([val(made, 'projectName', 'customerName', 'taskName', 'rate', 'billable'), counts().map((n, i) => n - before[i])], [['Help', 'Jones', 'Call', 8000, true], [1, 1, 1, 1]], 'an entry can bring its project, customer and task along')
t.eq(val(val(made, 'project')[0], 'name', 'rate'), ['Help', 8000], 'which are there to go on with')
s.undo()
t.eq(counts(), before, 'one Undo takes back all four')
const known = startTimer(s, { project: { name: 'More', customer: smith }, task: { name: 'Plan' } }, time.now)
t.eq(val(known, 'customerName', 'projectName', 'rate'), ['Smith', 'More', null], 'and a timer too, for a customer who is there')
nothingChanged('E_VALIDATION', () => logTime(s, { task: { name: 'X' }, day: '2027-01-14', minutes: 5 }), 'a new task needs a project')
nothingChanged('E_VALIDATION', () => logTime(s, { project: { name: '' }, day: '2027-01-14', minutes: 5 }), 'and a new project a name')
nothingChanged('E_VALIDATION', () => logTime(s, { project: { name: 'New' }, task: writing, day: '2027-01-14', minutes: 5 }), 'a new project has no task of another one')
nothingChanged('E_NOT_FOUND', () => logTime(s, { project: { name: 'New', customer: 'r_gone' }, day: '2027-01-14', minutes: 5 }), 'nor a customer who is gone')

// ---- an entry is changed ----
changeStart(s, known, at('2027-01-15 10:15'), time.now)
t.eq(val(known, 'start', 'day'), [iso('10:15'), '2027-01-15'], 'a timer that was started late gets the right start')
nothingChanged('E_VALIDATION', () => changeStart(s, known, time.now + 1, time.now), 'not one that is still to come')
nothingChanged('E_VALIDATION', () => changeLength(s, known, { minutes: 5 }), 'nor a length while it runs')
nothingChanged('E_VALIDATION', () => changeDay(s, known, '2027-01-14'), 'nor another day')
stopTimers(s, [known], time.now)
changeLength(s, known, { minutes: 30 })
t.eq(val(known, 'start', 'end', 'minutes'), [iso('10:15'), iso('10:45'), null], 'another length for what was measured moves its end, and keeps its start')
changeDay(s, known, '2027-01-13')
t.eq(val(known, 'start', 'end', 'day'), [new Date(at('2027-01-13 10:15')).toISOString(), new Date(at('2027-01-13 10:45')).toISOString(), '2027-01-13'], 'another day keeps the times of day')
changeDay(s, known, '2027-07-13')
t.eq(val(known, 'start'), [new Date(at('2027-07-13 10:15')).toISOString()], 'also over a change of the clocks')
changeLength(s, three, { minutes: 45 })
changeDay(s, three, '2027-01-12')
t.eq(val(three, 'minutes', 'day', 'start'), [45, '2027-01-12', null], 'what was typed keeps being a length on a day')
changeLength(s, three, { from: at('2027-01-12 09:00'), till: at('2027-01-12 10:00') })
t.eq(val(three, 'minutes', 'day', 'start', 'end').map((x) => x && x.length), [null, 10, 24, 24], 'or becomes a stretch of the day, and never both')
nothingChanged('E_VALIDATION', () => changeLength(s, three, { minutes: 0 }), 'a length of nothing')

// ---- once more, and away ----
time.now = at('2027-01-15 12:00')
const again = continueTime(s, one, time.now)
t.eq([val(again, 'project', 'task', 'note', 'start', 'end', 'rate'), val(one, 'end')], [[web, writing, 'Start page', iso('12:00'), null, 12000], [iso('10:00')]], 'going on makes a new entry at the rate of today, and leaves the old one alone')
stopTimers(s, [again], time.now + 60000)
const twin = repeatTime(s, one, '2027-01-15')
t.eq(val(twin, 'minutes', 'day', 'task', 'start'), [60, '2027-01-15', writing, null], 'the same once more is as long as it was')
removeTime(s, [twin, again])
t.eq([get(twin), get(again)], [undefined, undefined], 'entries are deleted')
s.undo()
t.ok(get(twin) && get(again), 'and come back in one step')
const extra = addTask(s, web, { name: 'Extra', estimate: 120 })
t.eq(val(extra, 'estimate', 'billable', 'archived'), [120, true, false], 'a task has an estimate')
finishTask(s, extra, true)
t.eq(val(extra, 'archived'), [true], 'and is done')
nothingChanged('E_VALIDATION', () => addTask(s, web, { name: '' }), 'a task needs a name')
removeTask(s, writing)
t.eq([val(one, 'taskName', 'task'), entriesOf(s, {}, time.now).find((entry) => entry.id === one).taskName], [['Writing', writing], 'Writing'], 'the time of a deleted task keeps its name')
const third = continueTime(s, one, time.now + 120000)
t.eq(val(third, 'project', 'task'), [web, null], 'and can be gone on with, without it')
removeProject(s, web)
nothingChanged('E_VALIDATION', () => continueTime(s, one, time.now), 'but not when its project is gone')
// ---- on a card ----
{
  const own = storeAt(time)
  const [card] = own.tx('x', (tx) => {
    const list = tx.create('list', { board: tx.create('board', { name: 'Shop' }), name: 'To do' })
    return [tx.create('card', { list, title: 'Checkout' })]
  })
  const id = startTimer(own, { card }, time.now)
  const view = () => entryView(own, own.get(id), time.now)
  own.tx('x', (tx) => tx.update(card, { title: 'Checkout page' }))
  t.eq([view().card, view().cardTitle, doneWords(view())], [card, 'Checkout page', 'Checkout page'], 'time on a card says which one, by the name it has now')
  t.ok(entryLine(view()).endsWith('\u2013 Checkout page') && csvOf([{ ...view(), running: false }], 'USD').includes(',Checkout page,,yes,'), 'also on the command line and in the file for a spreadsheet')
  own.tx('x', (tx) => tx.update(id, { note: 'Fees' }))
  t.eq([doneWords(view()), view().cardTitle], ['Fees', 'Checkout page'], 'what somebody wrote comes first')
  own.tx('x', (tx) => tx.remove(card))
  t.eq([view().card, view().cardTitle], [null, 'Checkout'], 'and a card that is gone leaves the name the time began with')
}

t.done()

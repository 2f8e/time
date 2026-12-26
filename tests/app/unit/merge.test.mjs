// Two devices that did not hear of each other (time-app-spec, section 7). Every case is joined both ways round: both
// copies must hold the same records then, and no time may be lost or made up.
import { apart, at, records, tool, workspace } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { extractDataText, parseDataText } from '../../../src/core/format.js'
import { dayOf, overlaps, secondsOf, twins } from '../../../src/parts/time-count.js'

const t = suite('merge')
const D = '2027-01-15 '
const later = at(D + '18:00')
const base = workspace(at(D + '08:00'), [['projects', '--add', 'Website', '--customer', 'Smith', '--rate', '90', '--task', 'Writing'], ['projects', '--add', 'Garden', '--rate', '50']])
const spans = (text) => records(text, 'time').map((entry) => [entry.projectName, entry.start && new Date(entry.start).toString().slice(16, 21), entry.end ? new Date(entry.end).toString().slice(16, 21) : null]).sort()
const running = (text) => records(text, 'time').filter((entry) => entry.start && !entry.end).length

{
  const got = apart(base, [[at(D + '09:00'), 'start', 'Website']], [[at(D + '09:30'), 'start', 'Garden']], later)
  t.eq([got.same, spans(got.a)], [true, [['Garden', '09:30', null], ['Website', '09:00', null]]], 'started on both: both entries stay, and both run')
  t.eq(overlaps(records(got.a, 'time'), later).map((one) => one.seconds), [30600], 'and it is seen that they run at the same time')
  const files = { ...base, w: got.a }
  t.eq([tool(files, later)('stop', 'w').code, running(files.w)], [0, 0], 'one stop ends both')
}
{
  const going = { ...base }
  tool(going, at(D + '09:00'))('start', 'w', 'Website')
  const got = apart(going, [[at(D + '11:00'), 'stop']], [[at(D + '10:00'), 'stop']], later)
  t.eq([got.same, spans(got.a)], [true, [['Website', '09:00', '11:00']]], 'stopped on both: the stop that was pressed later wins')
  const typed = apart(going, [[at(D + '11:00'), 'stop']], [[at(D + '11:30'), 'stop', '--at', '10:00']], later)
  t.eq([typed.same, spans(typed.a)], [true, [['Website', '09:00', '10:00']]], 'pressed later, also when the time that was typed is earlier')
  const next = apart(going, [[at(D + '10:00'), 'start', 'Garden']], [[at(D + '10:30'), 'stop']], later)
  t.eq([next.same, spans(next.a)], [true, [['Garden', '10:00', null], ['Website', '09:00', '10:30']]], 'the next one started here, the first stopped there: at most they overlap')
  t.eq(overlaps(records(next.a, 'time'), later).map((one) => one.seconds), [1800], 'by the half hour between them')
}
{
  const got = apart(base, [[at(D + '12:00'), 'log', 'Website', '9-10:30']], [[at(D + '12:30'), 'log', 'Garden', '10-11']], later)
  t.eq([got.same, spans(got.a)], [true, [['Garden', '10:00', '11:00'], ['Website', '09:00', '10:30']]], 'two finished entries that overlap, one from each: both stay as they were typed')
  t.eq(overlaps(records(got.a, 'time'), later).map((one) => one.seconds), [1800], 'and the half hour they share is found')
}
{
  // an older Planfile knows nothing of time: it deletes a card, or cleans it out of the archive, while time is booked on it
  const files = { ...base }
  const ops = (now, list) => [now, 'apply', '--ops', JSON.stringify(list)]
  const [, ...board] = ops(0, [
    { op: 'create', type: 'board', id: 'b_1', fields: { name: 'Board' } },
    { op: 'create', type: 'list', id: 'l_1', fields: { board: 'b_1', name: 'To do' } },
    { op: 'create', type: 'card', id: 'c_1', fields: { list: 'l_1', title: 'Front page' } },
    { op: 'create', type: 'time', id: 'h_0', fields: { card: 'c_1', cardTitle: 'Front page', day: '2027-01-14', minutes: 15, billable: true } },
  ])
  const made = tool(files, at(D + '08:30'))(board[0], 'w', ...board.slice(1))
  t.eq(made.code, 0, 'fixture: a card', made.err)
  const got = apart(files, [ops(at(D + '10:00'), [{ op: 'remove', id: 'c_1' }])], [ops(at(D + '09:30'), [{ op: 'create', type: 'time', id: 'h_1', fields: { card: 'c_1', cardTitle: 'Front page', day: '2027-01-15', minutes: 30, billable: true } }])], later)
  const kept = records(got.a, 'time').map((entry) => [entry.id, entry.cardTitle, entry.minutes]).sort()
  t.eq([got.same, records(got.a, 'card').length, kept], [true, 0, [['h_0', 'Front page', 15], ['h_1', 'Front page', 30]]], 'the card deleted here, time booked on it there: that time stays, and so does what was booked before, with the title of the card')
  t.eq(tool({ ...base, w: got.a }, later)('validate', 'w').code, 0, 'and none of it counts as lost')
}
{
  const typed = [[at(D + '17:00'), 'log', 'Website', '1:30']]
  const got = apart(base, typed, typed, later)
  t.eq([got.same, records(got.a, 'time').length, twins(records(got.a, 'time')).map((ids) => ids.length)], [true, 2, [2]], 'the same hour typed on both: both stay, and are said to look alike')
}
{
  const got = apart(base, [[at(D + '10:00'), 'projects', '--delete', 'Website']], [[at(D + '09:30'), 'log', 'Website', '2h', '--task', 'Writing']], later)
  const [entry] = records(got.a, 'time')
  t.eq([got.same, records(got.a, 'project').map((one) => one.name), entry.customerName, entry.projectName, entry.taskName, entry.minutes], [true, ['Garden'], 'Smith', 'Website', 'Writing', 120], 'time booked there on a project that was deleted here: the time stays, and says for whom and on what')
  const files = { ...base, w: got.a }
  const said = tool(files, later)('report', 'w')
  t.eq(tool(files, later)('validate', 'w').code, 0, 'which does not count as lost')
  t.ok(said.out.startsWith('Website (deleted)  2:00  $180.00'), 'the report has it', said.out)
  t.ok(tool(files, later)('report', 'w', '--csv').out.includes(',Smith,Website,Writing,'), 'and so has the file for a spreadsheet, with the customer')
  const id = records(base.w, 'project').find((one) => one.name === 'Website').id
  t.eq(tool(files, later)('apply', 'w', '--ops', JSON.stringify([{ op: 'restore', id }])).code, 0, 'the project is brought back')
  t.eq([records(files.w, 'project').length, records(files.w, 'task').length, tool(files, later)('report', 'w').out.includes('deleted')], [2, 1, false], 'with its task, and the time is on it again')
}
{
  const got = apart(base, [[at(D + '10:00'), 'projects', '--edit', 'Website', '--rate', '100']], [[at(D + '11:00'), 'log', 'Website', '1h']], later)
  t.eq([got.same, records(got.a, 'time')[0].rate, records(got.a, 'project').find((one) => one.name === 'Website').rate], [true, 9000, 10000], 'a new rate here, time entered there: the entry keeps the rate it was made with')
}
{
  const got = apart(base, [[at(D + '11:00'), 'projects', '--edit', 'Website', '--rate', '100']], [[at(D + '10:00'), 'projects', '--edit', 'Website', '--fixed', '2500']], later)
  const project = records(got.a, 'project').find((one) => one.name === 'Website')
  t.eq([got.same, project.billing, project.rate, project.price], [true, 'fixed', 10000, 250000], 'a new rate here, a fixed price there: the project is a fixed one that still holds a rate')
  const files = { ...base, w: got.a }
  tool(files, later)('log', 'w', 'Website', '1h')
  t.eq(records(files.w, 'time')[0].rate, undefined, 'which no new entry takes')
}
{
  // two edits of one entry that together make what no single one could: an end before the start
  const files = { ...base }
  tool(files, at(D + '12:00'))('log', 'w', 'Website', '9-11')
  const id = records(files.w, 'time')[0].id
  const set = (now, field, text) => [now, 'apply', '--ops', JSON.stringify([{ op: 'update', id, fields: { [field]: new Date(at(D + text)).toISOString() } }])]
  const got = apart(files, [set(at(D + '13:00'), 'start', '10:45')], [set(at(D + '13:05'), 'end', '10:30')], later)
  t.eq([got.same, secondsOf(records(got.a, 'time')[0], later)], [true, 0], 'the start moved here and the end there, so that it ends before it starts: it counts as nothing, and is not turned round')
  const both = apart(files, [[at(D + '13:00'), 'apply', '--ops', JSON.stringify([{ op: 'update', id, fields: { start: null, end: null, minutes: 45 } }])]], [set(at(D + '13:05'), 'start', '08:30')], later)
  t.eq([both.same, secondsOf(records(both.a, 'time')[0], later) > 0], [true, true], 'made a plain length here, given a new start there: it still counts')
}
{
  const files = { ...base }
  tool(files, at(D + '12:00'))('log', 'w', 'Garden', '1h')
  const id = records(files.w, 'time')[0].id
  const got = apart(files, [[at(D + '13:00'), 'apply', '--ops', JSON.stringify([{ op: 'remove', id }])]], [[at(D + '13:30'), 'apply', '--ops', JSON.stringify([{ op: 'update', id, fields: { note: 'Hedge' } }])]], later)
  const buried = parseDataText(extractDataText(got.a)).records.find((rec) => rec.id === id)
  t.eq([got.same, buried.deleted, buried.note], [true, true, 'Hedge'], 'deleted here, changed there: deleting wins as everywhere, and what was written is still in the file')
}
t.eq(dayOf(later), '2027-01-15', 'fixture: the zone is the one the test means')
t.done()

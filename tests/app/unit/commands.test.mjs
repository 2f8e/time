// The commands of Time (src/commands): what they say, what they refuse, and that a refusal writes nothing.
import { at, records, tool, workspace } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'

const t = suite('commands')
const D = '2027-01-15 '
const files = workspace(at(D + '08:00'), [])
const run = (time, ...args) => tool(files, at(D + time))(...args)
/** The command is refused: its message has `words`, and the file is as it was. */
const refused = (code, words, ...args) => {
  const before = files.w
  const got = run('12:00', ...args)
  t.ok(got.code === code && got.err.includes(words) && files.w === before, args.join(' ') + ': refused with "' + words + '"', JSON.stringify(got))
}

t.eq(run('08:00', 'projects', 'w').out, 'no projects yet (make one with: projects FILE --add NAME)', 'an empty file says what to do')
t.eq(run('08:00', 'projects', 'w', '--add', 'Website', '--customer', 'Smith', '--rate', '90', '--budget', '40', '--task', 'Writing', '--task', 'Travel').out, 'added Website  (Smith)  $90.00 an hour  0:00 of 40:00  tasks: Writing, Travel', 'a project by the hour, with a customer that is new')
t.eq(run('08:00', 'projects', 'w', '--add', 'Relaunch', '--customer', 'SMITH', '--fixed', '$2,500').out, 'added Relaunch  (Smith)  fixed price $2,500.00  0:00', 'one at a fixed price, for the same customer')
t.eq(records(files.w, 'customer').length, 1, 'who is written down once')

t.eq(run('09:00', 'start', 'w', 'website', '--task', 'writing', '--note', 'Start page').out, 'started Website / Writing at 09:00', 'start')
t.eq(run('10:30', 'start', 'w', 'Relaunch', '--at', '10:15').out, 'stopped Website at 10:15, 1:15\nstarted Relaunch at 10:15', 'start something else, a little while ago')
t.eq(run('11:15', 'stop', 'w').out, 'stopped Relaunch at 11:15, 1:00', 'stop')
refused(1, 'nothing is running', 'stop', 'w')
t.eq(run('12:00', 'log', 'w', 'Website', '10-11', '--not-billable').out, 'added 2027-01-15  1:00  Website\noverlaps by 0:15 with 2027-01-15  1:15  Website  / Writing  \u2013 Start page\noverlaps by 0:45 with 2027-01-15  1:00  Relaunch', 'time added afterwards says what it lies over, and corrects nothing')
t.eq(run('12:00', 'log', 'w', 'Website', '45m', '--day', 'yesterday', '--note', '=1+1').out, 'added 2027-01-14  0:45  Website  \u2013 =1+1', 'a length, for another day')

t.eq(run('12:00', 'report', 'w').out, ['Relaunch  1:00           fixed price $2,500.00, $2,500.00 an hour so far', 'Website   3:00  $180.00', 'Total     4:00  $180.00'].join('\n'), 'the report by project')
t.eq(run('12:00', 'report', 'w', '--by', 'task', '--project', 'website').out, ['Website            1:45   $67.50', 'Website / Writing  1:15  $112.50', 'Total              3:00  $180.00'].join('\n'), 'by task, of one project')
t.eq(run('12:00', 'report', 'w', '--by', 'day', '--customer', 'smith').out, ['2027-01-14  0:45   $67.50', '2027-01-15  3:15  $112.50', 'Total       4:00  $180.00'].join('\n'), 'by day, for one customer')
t.eq(run('12:00', 'report', 'w', '--from', 'today', '--to', 'today', '--by', 'entry').out.split('\n').length, 4, 'every entry of a day')
t.eq(run('12:00', 'report', 'w', '--to', '2027-01-01').out, 'no time', 'or none')
{
  const csv = run('12:00', 'report', 'w', '--csv').out
  t.ok(csv.startsWith('\ufeffdate,start,end,hours,minutes,customer,project,task,card,note,billable,rate,amount,currency,id\r\n'), 'the file for a spreadsheet begins with the mark for UTF-8 and the names of the columns')
  const lines = csv.split('\r\n').slice(1).map((line) => line.replace(/,h_\w+$/, ''))
  t.eq(lines, [
    "2027-01-14,,,0.75,45.00,Smith,Website,,,'=1+1,yes,90.00,67.50,USD",
    '2027-01-15,2027-01-15 09:00,2027-01-15 10:15,1.25,75.00,Smith,Website,Writing,,Start page,yes,90.00,112.50,USD',
    '2027-01-15,2027-01-15 10:00,2027-01-15 11:00,1.00,60.00,Smith,Website,,,,no,90.00,,USD',
    '2027-01-15,2027-01-15 10:15,2027-01-15 11:15,1.00,60.00,Smith,Relaunch,,,,yes,,,USD',
  ], 'one line an entry, the oldest first; a note that is a formula stays text')
}
run('13:00', 'log', 'w', 'Website', '5m', '--note', 'He said "no", then\nleft')
t.ok(run('13:00', 'report', 'w', '--csv').out.includes(',"He said ""no"", then left",'), 'quotes and commas are kept')
run('13:00', 'start', 'w', 'Website')
t.ok(run('14:00', 'report', 'w').out.endsWith('\n1 entry is still running and left out') && run('14:00', 'report', 'w').out.includes('\nTotal     4:05  $187.50\n') && !run('14:00', 'report', 'w', '--csv').out.includes('13:00'), 'what runs is left out of the sums and the file, and it is said', run('14:00', 'report', 'w').out)
run('14:00', 'stop', 'w')
{
  const got = JSON.parse(run('14:00', 'report', 'w', '--json').out)
  t.eq([got.currency, got.total.seconds, got.groups.map((one) => one.name)], ['USD', (240 + 5 + 60) * 60, ['Relaunch', 'Website']], 'the report for a program')
}

t.eq(run('14:00', 'projects', 'w', '--edit', 'Website', '--rate', '95').out.split('\n')[1], 'the time entered so far keeps the rate it was made with', 'a new rate says what it does not do')
t.ok(!run('14:00', 'projects', 'w', '--edit', 'Website', '--to', 'Web site', '--task', 'Photos').out.includes('keeps'), 'a new name has no such line')
t.eq(run('14:00', 'projects', 'w', '--edit', 'web site', '--customer', 'none', '--budget', 'none', '--rate', 'none').out.split('\n')[0], 'changed Web site  4:05  tasks: Writing, Travel, Photos', 'none clears')
t.eq(run('14:00', 'projects', 'w', '--archive', 'Relaunch').out, 'archived "Relaunch"', 'archive')
refused(1, 'is archived', 'start', 'w', 'Relaunch')
t.eq(run('14:00', 'projects', 'w', '--unarchive', 'Relaunch').out, 'brought back "Relaunch"', 'and back')
t.eq(run('14:00', 'projects', 'w', '--delete', 'Relaunch').out, 'deleted "Relaunch", and kept 1 time entry', 'delete says how much time stays')

refused(1, 'there is "Web site"', 'log', 'w', 'web', '1h')
refused(1, 'in "Web site"', 'log', 'w', 'Web site', '1h', '--task', 'Singing')
refused(1, 'a project called "web SITE" already', 'projects', 'w', '--add', 'web SITE')
refused(2, 'not a length', 'log', 'w', 'Web site', '90')
refused(2, 'not a day', 'log', 'w', 'Web site', '1h', '--day', 'someday')
refused(2, 'is still to come', 'start', 'w', 'Web site', '--at', '2027-01-15T12:01')
refused(2, 'not an amount', 'projects', 'w', '--edit', 'Web site', '--rate', '1.250,00')
refused(2, 'one change at a time', 'projects', 'w', '--add', 'A', '--delete', 'Web site')
refused(2, 'goes with --add or --edit', 'projects', 'w', '--rate', '5')
refused(2, 'needs something to change', 'projects', 'w', '--edit', 'Web site')
refused(1, 'not both', 'projects', 'w', '--edit', 'Web site', '--rate', '5', '--fixed', '5')
refused(2, '--by', 'report', 'w', '--by', 'week')
{
  const [example] = run('14:00', 'help').out.split('\n').filter((line) => line.includes('"op":"create"'))
  const other = workspace(at(D + '08:00'), [['projects', '--add', 'Website', '--rate', '90']])
  const id = records(other.w, 'project')[0].id
  const got = tool(other, at(D + '12:00'))('apply', 'w', '--ops', '[' + example.trim().replace('<project id>', id) + ']')
  t.eq([got.code, tool(other, at(D + '12:00'))('report', 'w').out.split('\n')[0]], [0, 'Website  1:30  $135.00'], 'the example of apply in the help works as it stands, and is worth something')
}
t.done()

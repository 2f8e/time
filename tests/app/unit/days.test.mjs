// Days and amounts as people type them and as the pages show them (src/parts/time-days.js, time-words.js), and the week.
import { at, storeAt } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { addProject, logTime, startTimer } from '../../../src/parts/time-actions.js'
import { addDays, agoWords, beenWords, dayWords, daysBetween, dueWords, monthOf, pastWords, pieceWords, readDue, readMonth, readPast, roughOf, roughSpan, roughWords, spanWords, weekOf } from '../../../src/parts/time-days.js'
import { entriesOf, overTime, spent, weekTable } from '../../../src/parts/time-report.js'
import { amount, readAmount } from '../../../src/parts/time-words.js'
import { momentSmart, pastSmart, spentSmart } from '../../../src/pages/time-common.js'

const t = suite('days')
// ---- days, as they are typed and shown. 2027-01-15 is a Friday ----
const TODAY = '2027-01-15'
const due = (text) => readDue(text, TODAY).value || null
t.eq(['today', 'Tomorrow', 'next week', 'in 3 days', '+2w', '+10d'].map(due), ['2027-01-15', '2027-01-16', '2027-01-22', '2027-01-18', '2027-01-29', '2027-01-25'], 'days are said as people say them')
t.eq(['mon', 'Thursday', 'fri', 'friday'].map(due), ['2027-01-18', '2027-01-21', '2027-01-22', '2027-01-22'], 'a weekday is the next one, and never today')
t.eq(['jan 20', '20 jan', 'January 20', 'jan 8', 'jan 8 2027', 'feb 29 2028', '2027-02-03', '2027-2-3'].map(due), ['2027-01-20', '2027-01-20', '2027-01-20', '2028-01-08', '2027-01-08', '2028-02-29', '2027-02-03', '2027-02-03'], 'a day without a year is the next one there is')
t.eq(['', 'soon', '3', 'm', 'ma', '1/8', 'feb 30', 'feb 30 2027', '2027-02-30', 'jan', 'jan 8 27', 'mon tue'].map(due), Array(12).fill(null), 'what is no day, or could be two, is refused')
const days = Array.from({ length: 800 }, (_, i) => addDays('2026-06-01', i))
t.eq(days.filter((day) => due(dayWords(day, TODAY)) !== day), [], 'every day can be read back as it is shown')
t.eq([dayWords('2027-01-20', TODAY), dayWords('2027-01-08', TODAY), dayWords('2028-01-08', TODAY)], ['Wed, Jan 20', 'Fri, Jan 8, 2027', 'Sat, Jan 8, 2028'], 'with its weekday, and the year where it could be mistaken')
t.eq(['2027-01-15', '2027-01-16', '2027-01-14', '2027-01-03', '2027-01-20'].map((day) => dueWords(day, TODAY)), ['today', 'tomorrow', '1 day late', '12 days late', 'Wed, Jan 20'], 'how far off it is')
t.eq([agoWords(TODAY, TODAY), agoWords('2027-01-14', TODAY), agoWords('2027-01-01', TODAY)], ['today', 'yesterday', '14 days ago'], 'and how long ago')
t.eq([pastWords('2027-01-08', TODAY), pastWords('2026-12-24', TODAY)], ['Fri, Jan 8', 'Thu, Dec 24, 2026'], 'a day that is over needs its year only when it was another one')
t.eq([daysBetween('2027-03-13', '2027-03-15'), addDays('2027-12-31', 1)], [2, '2028-01-01'], 'a change of the clocks is no day more or less')

// ---- a day that has been ----
const been = (text) => readPast(text, TODAY).value || null
t.eq(['today', 'yesterday', '-3d', '3 days ago', 'fri', 'thu', 'monday', 'sat'].map(been), ['2027-01-15', '2027-01-14', '2027-01-12', '2027-01-12', '2027-01-15', '2027-01-14', '2027-01-11', '2027-01-09'], 'time is entered for days that were: a weekday is the last one, today among them')
t.eq(['jan 8', 'dec 24', 'jan 20', 'jan 20 2027', '2027-02-03'].map(been), ['2027-01-08', '2026-12-24', '2026-01-20', '2027-01-20', '2027-02-03'], 'a day without a year is the last one there was, and one ahead has to say its year')
t.eq(['', 'soon', 'tomorrow', '8', 'feb 30'].map(been), Array(5).fill(null), 'what is none is refused')
t.eq(days.filter((day) => been(beenWords(day, TODAY)) !== day), [], 'every day can be read back as it is shown')

// ---- weeks and months ----
t.eq([weekOf(TODAY)[0], weekOf(TODAY)[6], weekOf(TODAY, 1)[0], weekOf('2027-01-17', 1)[0], weekOf('2027-01-17')[0]], ['2027-01-10', '2027-01-16', '2027-01-11', '2027-01-11', '2027-01-17'], 'a week begins on Sunday, or on the day that was chosen')
// a month or a year, as somebody says it. TODAY is January 15, 2027
const month = (text, ahead) => readMonth(text, TODAY, ahead).value || null
t.eq(['march', 'Mar 2026', '2026 mar', '2026-03', '2026-3', '3/2026', 'March, 2026'].map((text) => month(text)), Array(7).fill('2026-03'), 'a month in many ways; without a year it is the last one there was')
t.eq([month('january'), month('march', true), month('january', true), month('dec', true)], ['2027-01', '2027-03', '2027-01', '2027-12'], 'this month is that, and one to come is the next one')
t.eq([month('this month'), month('last month'), month('next month'), month('this year'), month('last year'), month('next year'), month('2025')], ['2027-01', '2026-12', '2027-02', '2027', '2026', '2028', '2025'], 'and by what it is from today')
t.eq([month('mar 8'), month('yesterday'), month('2026-03-08'), month('mar 8', true), month('tomorrow', true)], ['2026-03-08', '2027-01-14', '2026-03-08', '2027-03-08', '2027-01-16'], 'a day is one as well, when somebody knows it')
t.eq(['', 'x', '13/2026', '2026-13', 'mar 99999', '12'].map((text) => !!readMonth(text, TODAY).problem), Array(6).fill(true), 'what is none is said')
t.eq(['2026-02', '2026', '2026-03-08'].map(roughSpan), [['2026-02-01', '2026-02-28'], ['2026-01-01', '2026-12-31'], ['2026-03-08', '2026-03-08']], 'from its first day to its last')
t.eq([roughOf('2026-02-01', '2026-02-28'), roughOf('2026-01-01', '2026-12-31'), roughOf('2026-02-01', '2026-02-27'), roughOf('2026-02-01', '2026-03-31'), roughOf(null, '2026-02-28')], ['2026-02', '2026', null, null, null], 'and back, when it is a whole one')
t.eq(['2026-03', '2026', '2026-12-08', '2027-01-08'].map((one) => month(roughWords(one, TODAY))), ['2026-03', '2026', '2026-12-08', '2027-01-08'], 'what is shown can be read back')
t.eq([roughWords('2026-03', TODAY), roughWords('2026', TODAY)], ['March 2026', '2026'], 'in words')
t.eq([monthOf(TODAY), monthOf(TODAY, -1), monthOf('2028-02-10')], [['2027-01-01', '2027-01-31'], ['2026-12-01', '2026-12-31'], ['2028-02-01', '2028-02-29']], 'months')
t.eq([['2027-01-10', '2027-01-16'], ['2027-01-31', '2027-02-06'], ['2026-12-27', '2027-01-02'], ['2026-12-01', '2026-12-31'], ['2027-01-15', '2027-01-15']].map(([a, b]) => spanWords(a, b, TODAY)), ['Jan 10 \u2013 16', 'Jan 31 \u2013 Feb 6', 'Dec 27, 2026 \u2013 Jan 2, 2027', 'Dec 1 \u2013 31, 2026', 'Jan 15'], 'and stretches of days in words')

// ---- the week as a table ----
const now = at('2027-01-15 09:00')
const s = storeAt({ now })
const shop = addProject(s, { name: 'Shop', customer: { name: 'Smith' }, tasks: ['Design'] })
const idle = addProject(s, { name: 'Idle' })
const [design] = s.children(shop, 'task').map((one) => one.id)
logTime(s, { project: shop, task: design, day: '2027-01-11', minutes: 90 })
logTime(s, { project: shop, day: '2027-01-11', minutes: 30 })
logTime(s, { day: '2027-01-12', minutes: 15 })
logTime(s, { project: shop, day: '2027-01-03', minutes: 600 })
startTimer(s, { project: shop }, now - 3600000)
const table = weekTable(s, entriesOf(s, {}, now), weekOf(TODAY), [idle, shop, 'p_gone'])
t.eq(table.rows.map((row) => [row.name, row.customerName, row.seconds, row.cells.map((cell) => cell.count)]), [['', '', 900, [0, 0, 1, 0, 0, 0, 0]], ['Idle', '', 0, [0, 0, 0, 0, 0, 0, 0]], ['Shop', 'Smith', 7200, [0, 2, 0, 0, 0, 0, 0]]], 'projects by days, with one that has no time yet; what runs and other weeks are left out')
t.eq([table.days, table.total], [[0, 7200, 900, 0, 0, 0, 0], 8100], 'and the sums of the days')
t.eq([spent(s).get(shop), spent(s).get(design), spent(s).get(idle)], [43200, 5400, undefined], 'what was spent on a project and on a task')
logTime(s, { project: idle, day: '2027-01-12', minutes: 1 })
t.eq(spent(s).get(idle), 60, 'follows every change')

// ---- how it went, piece by piece ----
{
  const one = (day, seconds = 3600, more = {}) => ({ day, seconds, billable: true, running: false, ...more })
  const shape = (entries, first, last, week) => {
    const got = overTime(entries, first, last, week)
    return [got.unit, got.marks.map((mark) => [mark.first, mark.last, mark.seconds, mark.billable])]
  }
  t.eq(shape([one('2027-01-11'), one('2027-01-11', 1800, { billable: false }), one('2027-01-12', 60, { running: true })], '2027-01-10', '2027-01-12'), ['day', [['2027-01-10', '2027-01-10', 0, 0], ['2027-01-11', '2027-01-11', 5400, 3600], ['2027-01-12', '2027-01-12', 0, 0]]], 'a few days day by day, those without time as well; what runs is left out')
  t.eq(shape([one('2027-01-31')], '2027-01-01', '2027-01-31', 1), ['week', [['2027-01-01', '2027-01-03', 0, 0], ['2027-01-04', '2027-01-10', 0, 0], ['2027-01-11', '2027-01-17', 0, 0], ['2027-01-18', '2027-01-24', 0, 0], ['2027-01-25', '2027-01-31', 3600, 3600]]], 'a month by weeks, cut where the month begins and ends')
  t.eq([overTime([one('2027-02-28')], '2027-01-01', '2027-12-31')].map(({ unit, marks }) => [unit, marks.length, marks[1].last, marks[1].seconds]), [['month', 12, '2027-02-28', 3600]], 'a year by months')
  t.eq([overTime([one('2025-02-28'), one('2027-01-02')], null, null)].map(({ unit, marks }) => [unit, marks.length, marks[0].first, marks[0].last, marks[8].seconds]), [['quarter', 9, '2025-02-28', '2025-03-31', 3600]], 'without limits, from the first entry to the last')
  t.eq([overTime([one('2020-02-28'), one('2027-01-02')], null, null)].map(({ unit, marks }) => [unit, marks.length]), [['year', 8]], 'many years by years')
  t.eq([overTime([], null, null), overTime([one('0001-01-01'), one('2027-01-02')], null, null), overTime([one(null)], null, null)].map(({ marks }) => marks), [[], [], []], 'nothing to draw without a day, or when a day in the file is absurd')
  t.eq(['2027-01-01', '2026-12-24', '2028-02-29'].map((day) => ['week', 'month', 'quarter', 'year'].map((unit) => pieceWords(unit, day, day, TODAY).short)), [['Jan 1', 'Jan', 'Q1', '2027'], ['Dec 24', 'Dec', 'Q4', '2026'], ['Feb 29', 'Feb', 'Q1', '2028']], 'each has a short name')
  t.eq([pieceWords('day', '2027-01-11', '2027-01-11', TODAY), pieceWords('week', '2027-01-04', '2027-01-10', TODAY).name, pieceWords('month', '2026-12-01', '2026-12-31', TODAY).name, pieceWords('quarter', '2027-01-01', '2027-03-31', TODAY).name], [{ short: 'Mon', name: 'Mon, Jan 11' }, 'Jan 4 \u2013 10', 'Dec 2026', 'Q1 2027'], 'and a long one')
}

// ---- amounts ----
t.eq([amount(480000), amount(9050), amount(480000, 'EUR'), amount(1200, 'CAD')], ['$4,800', '$90.50', '\u20ac4,800', 'CA$12'], 'amounts are short')
t.eq([0, 9050, 480000, 123456789].flatMap((cents) => ['USD', 'EUR', 'CAD', 'AUD', 'CHF'].filter((code) => readAmount(amount(cents, code)).value !== cents)), [], 'and can be read back in every currency')
t.eq([readAmount('about 5').value, readAmount('$1,250.50').value], [undefined, 125050], 'what cannot be understood is refused')
// ---- what is chosen on a calendar or a clock is written into the field, and read from there ----
{
  const ctx = { now: () => at('2027-01-15 16:20'), store: { get: () => null } }
  t.eq(days.filter((day) => pastSmart(ctx).read(pastSmart(ctx).show(day)).value !== day), [], 'a day of the calendar is that day in the field')
  const minutes = (from, till) => Array.from({ length: Math.round((at(till) - at(from)) / 60000) + 1 }, (_, n) => new Date(at(from) + n * 60000).toISOString())
  const lost = (smart, all) => all.filter((iso) => smart.read(smart.show(iso)).value !== iso)
  t.eq(lost(momentSmart(ctx), minutes('2027-01-12 00:00', '2027-01-15 16:20')), [], 'a moment is that moment')
  t.eq(['2027-01-15 09:00', '2027-01-14 09:00', '2027-01-12 23:10'].map((since) => lost(momentSmart(ctx, at(since)), minutes(since, '2027-01-15 16:20')).length), [0, 0, 0], 'also after another one, when a time alone could mean two days')
  const fives = Array.from({ length: 288 }, (_, n) => Math.floor(n / 12) + ':' + String((n % 12) * 5).padStart(2, '0'))
  const { read, show } = spentSmart(ctx)
  const odd = fives.flatMap((from, i) => fives.filter((_, n) => (n - i + 288) % 288 > 0 && (n - i + 288) % 288 < 144).map((till) => from + '-' + till)).filter((text) => read(text).problem || show(read(show(text)).value) !== show(text))
  t.eq(odd, [], 'a stretch of the day under twelve hours is that stretch, over midnight too')
}

{ // one after the other, as somebody writes down a day in the evening
  const evening = storeAt({ now })
  const notes = Array.from({ length: 9 }, (_, i) => 'Thing ' + i)
  notes.forEach((note) => logTime(evening, { day: '2027-01-12', minutes: 15, note }))
  t.eq(entriesOf(evening, {}, now).map((one) => one.note), notes, 'entries of one day without a time of day stand in the order they were written in')
}
t.done()

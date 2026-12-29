// Days and amounts as people type them and as the pages show them (src/parts/time-days.js, time-words.js), and the week.
import { at, storeAt } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { addProject, logTime, startTimer } from '../../../src/parts/time-actions.js'
import { addDays, agoWords, beenWords, dayWords, daysBetween, dueWords, monthOf, pastWords, readDue, readPast, spanWords, weekOf } from '../../../src/parts/time-days.js'
import { entriesOf, spent, weekTable } from '../../../src/parts/time-report.js'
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

t.done()

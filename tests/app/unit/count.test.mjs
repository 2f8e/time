// How long and how much: src/parts/time-count.js and time-words.js (time-app-spec, section 5).
import { at } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { dayOf, dayOfEntry, oddities, overlaps, secondsOf, twins, worthOf } from '../../../src/parts/time-count.js'
import { amount, hours, money, plainMoney, readAmount, readDay, readLength, readMoment, readMoney } from '../../../src/parts/time-words.js'

const t = suite('count')
const iso = (text) => new Date(at(text)).toISOString()
const now = at('2027-01-15 12:00')

// ---- lengths ----
{
  // Every mixture a merge or a hand edit can make. The answer is always a number of 0 or more.
  const [start, end, minutes] = [iso('2027-01-15 09:00'), iso('2027-01-15 10:30'), 20]
  const mixtures = [[{}, 0], [{ minutes }, 1200], [{ end }, 0], [{ end, minutes }, 1200], [{ start }, 10800], [{ start, minutes }, 10800], [{ start, end }, 5400], [{ start, end, minutes }, 5400]]
  t.eq(mixtures.map(([entry]) => secondsOf(entry, now)), mixtures.map(([, want]) => want), 'the length of an entry with every mixture of start, end and minutes: a start counts, and minutes only without one')
  t.eq([{ start: end, end: start }, { start: iso('2027-01-15 13:00') }, { minutes: -5 }].map((entry) => secondsOf(entry, now)), [0, 0, 0], 'an end before the start, a start later than now, a length below zero: nothing, and never less')
  t.eq([{ end }, { start, minutes }, { start: end, end: start }, { start: iso('2027-01-15 13:00') }, { start, end }, { minutes }].map((entry) => oddities(entry, now)), [['both'], ['both'], ['backwards'], ['future'], [], []], 'and what is odd about them is said')
}
t.eq(oddities({ start: iso('2027-01-14 23:59') }, now), ['forgotten', 'midnight'], 'a timer that ran for more than 12 hours is forgotten, and went past midnight')
t.eq([oddities({ start: iso('2027-01-15 00:00') }, now), oddities({ start: iso('2027-01-15 00:00') }, now + 1000)], [[], ['forgotten']], 'at 12 hours it is not yet, a second later it is')
t.eq(oddities({ start: iso('2027-01-14 23:00'), end: iso('2027-01-15 00:00') }, now), [], 'what ends at midnight does not go past it')

// ---- days ----
t.eq([dayOf(at('2027-01-15 00:00')), dayOf(at('2027-01-15 23:59'))], ['2027-01-15', '2027-01-15'], 'a day is that of the place')
t.eq([dayOfEntry({ day: '2027-01-14', start: iso('2027-01-15 09:00') }), dayOfEntry({ start: iso('2027-01-15 23:30') }), dayOfEntry({}), dayOfEntry({ day: '2027-01-14T09:00' })], ['2027-01-14', '2027-01-15', null, '2027-01-14'], 'an entry keeps the day it was given, else has that of its start')
{
  // the clocks change on 14 March and 7 November 2027 in New York
  t.eq([secondsOf({ start: iso('2027-03-14 00:00'), end: iso('2027-03-14 04:00') }, now), secondsOf({ start: iso('2027-11-07 00:00'), end: iso('2027-11-07 04:00') }, now)], [3 * 3600, 5 * 3600], 'from midnight to four is three hours when the clocks go forward, and five when they go back')
  const range = readLength('0-4', '2027-03-14')
  t.eq([(range.till - range.from) / 3600000, dayOf(range.from), dayOf(range.till)], [3, '2027-03-14', '2027-03-14'], 'also when it is typed as a stretch of the day')
}

// ---- worth ----
t.eq([[1800, 9000], [1, 1800], [1, 1799], [3, 600], [3600, 0]].map(([seconds, rate]) => worthOf({ minutes: seconds / 60, billable: true, rate }, now)), [4500, 1, 0, 1, 0], 'worth is rounded to a cent, half a cent up')
t.eq([{ minutes: 60, rate: 9000 }, { minutes: 60, billable: false, rate: 9000 }, { minutes: 60, billable: true }, { minutes: 60, billable: true, rate: -5 }].map((entry) => worthOf(entry, now)), [null, null, null, null], 'without the mark, a rate, or with one below zero there is no amount, which is not the same as nothing')

// ---- over each other ----
{
  const span = (id, from, till, member) => ({ id, start: iso('2027-01-15 ' + from), ...(till ? { end: iso('2027-01-15 ' + till) } : {}), ...(member ? { member } : {}) })
  t.eq(overlaps([span('b', '10:00', '11:00'), span('a', '09:00', '10:20'), span('c', '11:00', '11:30'), { id: 'd', minutes: 60 }], now), [{ a: 'a', b: 'b', seconds: 1200 }], 'two entries that lie over each other are found; one that begins where the other ends does not')
  t.eq(overlaps([span('a', '09:00', '11:00'), span('b', '09:30', '10:00'), span('c', '10:30', '10:40')], now).map((one) => one.a + one.b), ['ab', 'ac'], 'a long one is compared with everything under it')
  t.eq(overlaps([span('a', '11:00'), span('b', '11:30')], now), [{ a: 'a', b: 'b', seconds: 1800 }], 'what runs counts to now')
  t.eq(overlaps([span('a', '09:00', '11:00', 'u_1'), span('b', '09:00', '11:00', 'u_2')], now), [], 'two people may work at the same time')
}
{
  const one = { day: '2027-01-15', minutes: 60, project: 'p_1' }
  t.eq(twins([{ id: 'a', ...one }, { id: 'b', ...one }, { id: 'c', ...one, minutes: 61 }, { id: 'd', ...one, project: 'p_2' }, { id: 'e', ...one, day: '2027-01-14' }, { id: 'f', day: '2027-01-15' }, { id: 'g', day: '2027-01-15' }]), [['a', 'b']], 'the same hour typed twice is found, and nothing that differs')
}

// ---- writing ----
t.eq([0, 29, 30, 5400, 359970, 360000].map(hours), ['0:00', '0:00', '0:01', '1:30', '100:00', '100:00'], 'hours and minutes, rounded once')
t.eq([[5, 'USD'], [123450, 'USD'], [100000000, 'EUR'], [-150, null], [99, 'CHF']].map(([cents, code]) => money(cents, code)), ['$0.05', '$1,234.50', '\u20ac1,000,000.00', '-$1.50', 'CHF 0.99'], 'amounts')
t.eq([5, 123450].map(plainMoney), ['0.05', '1234.50'], 'and for a file')

// ---- reading ----
const minutes = (text, plain) => { const got = readLength(text, '2027-01-15', plain); return got.ok ? got.minutes : null }
t.eq(['1:30', '90m', '90 min', '1.5h', '1,5 h', '1h30', '1h 30m', '2h', '0:05', '0.25h'].map((text) => minutes(text)), [90, 90, 90, 90, 90, 90, 90, 120, 5, 15], 'lengths as people write them')
t.eq(['90', '1:60', '', 'x', '1:3', '0:00', '0m', '-1h', '1e3m'].map((text) => minutes(text)), Array(9).fill(null), 'and what is none, or could mean two things')
t.eq([minutes('40', 'h'), minutes('1.5', 'h')], [2400, 90], 'where hours are meant a number is enough')
// A field shows what it holds in these words, and somebody changes one digit of it
t.eq([1, 90, 960, 59999, 599940].map((n) => minutes(hours(n * 60) + ' h')), [1, 90, 960, 59999, 599940], 'a length is understood in the words it is shown in')
t.eq(['USD', 'EUR', 'GBP', 'CHF'].flatMap((code) => [5, 9000, 120000, 123456789].filter((cents) => readAmount(amount(cents, code)).value !== cents)), [], 'and so is an amount')
const range = (text) => { const got = readLength(text, '2027-01-15'); return got.ok ? [new Date(got.from).toString().slice(4, 21), new Date(got.till).toString().slice(4, 21)].join(' > ') : null }
t.eq(range('9-10:30'), 'Jan 15 2027 09:00 > Jan 15 2027 10:30', 'a stretch of the day')
t.eq([range('9am-1pm'), range('9:15 \u2013 17:00'), range('12am-12pm')], ['Jan 15 2027 09:00 > Jan 15 2027 13:00', 'Jan 15 2027 09:15 > Jan 15 2027 17:00', 'Jan 15 2027 00:00 > Jan 15 2027 12:00'], 'with am and pm, and with a dash')
t.eq(range('22:00-1:30'), 'Jan 15 2027 22:00 > Jan 16 2027 01:30', 'past midnight')
t.eq([range('9-5'), range('10-2'), range('12-1'), range('9-9'), range('25-26'), range('13pm-14pm')], Array(6).fill(null), '"9-5" is not taken for twenty hours, and nonsense is refused')

const moment = (text, since) => { const got = readMoment(text, now, since); return got.ok ? new Date(got.at).toString().slice(4, 21) : got.reason }
t.eq([moment('9'), moment('9:05am'), moment('17:30'), moment('2027-01-13 08:00')], ['Jan 15 2027 09:00', 'Jan 15 2027 09:05', 'Jan 14 2027 17:30', 'Jan 13 2027 08:00'], 'a time of day is today, or yesterday when it is still to come')
t.eq(moment('17:30', at('2027-01-14 09:00')), 'Jan 14 2027 17:30', 'the end of what was forgotten yesterday')
t.ok(/today or yesterday/.test(moment('10:00', at('2027-01-14 09:00'))), 'when both days fit it asks for the day', moment('10:00', at('2027-01-14 09:00')))
t.eq([moment('08:00', at('2027-01-15 09:00')), moment('2027-01-16T09:00'), moment('2027-02-30T09:00'), moment('24:00')].map((text) => /^[A-Z][a-z]{2} \d/.test(text)), [false, false, false, false], 'before the start, still to come, no such day, no such time: refused')

t.eq(['today', 'yesterday', '-15d', '2027-02-28', '2027-02-29', '15.1.2027', 'monday'].map((text) => readDay(text, now).day), ['2027-01-15', '2027-01-14', '2026-12-31', '2027-02-28', undefined, undefined, undefined], 'days')
t.eq(['90', '90.5', '$90.50', '1,250.00', '0'].map((text) => readMoney(text).cents), [9000, 9050, 9050, 125000, 0], 'amounts are read')
t.eq(['1.250,00', '12,50', '90.505', '-5', '', 'ninety', '1,25'].map((text) => readMoney(text).ok), Array(7).fill(false), 'and nothing that could be another amount')
{
  const [typed, ...others] = ['9-10:30', '9 to 10:30', '09:00 to 10:30, 1:30 h', '9am to 10:30am'].map((text) => readLength(text, '2027-01-15'))
  t.eq([typed.ok, others], [true, [typed, typed, typed]], 'a stretch can be said with "to", and what this app wrote about one is read again')
  t.eq(['to', '9 to', '9 to 10 to 11', '1:30, 1:30 h'].map((text) => readLength(text, '2027-01-15').ok), [false, false, false, false], 'and nonsense is none')
}
t.done()

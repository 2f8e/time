// Today as a line of hours (src/parts/time-day.js), and the colour of a project (src/parts/time-colour.js).
import { suite } from '../../lib/assert.mjs'
import { at } from '../lib.mjs'
import { dayLine, hourAt, stretchOf } from '../../../src/parts/time-day.js'
import { clock } from '../../../src/parts/time-words.js'

const t = suite('line')
const DAY = '2027-01-15'
const iso = (text) => new Date(at(text)).toISOString()
const one = (id, from, till, day = DAY) => ({ id, day, start: iso(from), end: till && iso(till), running: !till, seconds: 0 })
const say = (ms) => clock(new Date(ms).toISOString())
const span = (all) => all.map(({ from, till }) => say(from) + '-' + say(till))
const now = at('2027-01-15 16:20')

{
  const line = dayLine([], DAY, now)
  t.eq([say(line.from), say(line.till), line.hours.length, line.pieces, span(line.gaps)], ['08:00', '18:00', 11, [], ['08:00-16:20']], 'an empty day has its usual hours, and a gap up to now')
}
{
  const line = dayLine([one('b', '2027-01-15 13:00', '2027-01-15 14:30'), one('a', '2027-01-15 08:30', '2027-01-15 10:00'), one('r', '2027-01-15 15:30'), { id: 'm', day: DAY, start: null, end: null, running: false, seconds: 1500 }], DAY, now)
  t.eq([line.pieces.map((piece) => piece.id), span(line.pieces)], [['a', 'b', 'r'], ['08:30-10:00', '13:00-14:30', '15:30-16:20']], 'entries stand in their order, and what runs ends now')
  t.eq(span(line.gaps), ['08:00-08:30', '10:00-13:00', '14:30-15:30'], 'the gaps lie between, and none after now')
  t.eq(line.loose, 1500, 'a length without a time of day is counted beside it')
}
{
  const line = dayLine([one('n', '2027-01-14 23:00', '2027-01-15 01:10'), one('l', '2027-01-15 21:40', '2027-01-16 00:30'), one('w', '2027-01-15 12:00', '2027-01-15 11:00')], DAY, at('2027-01-15 23:59'))
  t.eq([span(line.pieces), say(line.from), line.till === at('2027-01-16 00:00')], [['00:00-01:10', '21:40-00:00'], '00:00', true], 'the line grows for early and late work, which is cut at midnight, and what ends before it begins is not drawn')
}
{
  const line = dayLine([one('a', '2027-01-15 09:00', '2027-01-15 12:00'), one('b', '2027-01-15 10:00', '2027-01-15 11:00'), one('c', '2027-01-15 12:03', '2027-01-15 13:00')], DAY, at('2027-01-15 13:00'))
  t.eq(span(line.gaps), ['08:00-09:00'], 'no gap is found inside an entry that holds another, and three minutes are none')
}
const gap = { from: at('2027-01-15 10:05'), till: at('2027-01-15 13:00') }
t.eq(span([stretchOf(gap, at('2027-01-15 11:52'), at('2027-01-15 10:40'))]), ['10:45-11:45'], 'what is drawn falls on quarters of an hour, in either direction')
t.eq(span([stretchOf(gap, at('2027-01-15 09:00'), at('2027-01-15 15:00'))]), ['10:05-13:00'], 'and never leaves the gap')
t.eq(stretchOf(gap, at('2027-01-15 11:01'), at('2027-01-15 11:02')), null, 'a twitch is no stretch')
t.eq(span([hourAt(gap, at('2027-01-15 11:20')), hourAt(gap, at('2027-01-15 10:20')), hourAt({ from: gap.from, till: at('2027-01-15 11:20') }, at('2027-01-15 10:10'))]), ['11:00-12:00', '10:05-11:00', '10:05-11:20'], 'a press means the hour there, or all of a short gap')
t.eq(span([hourAt({ from: at('2027-01-15 08:00'), till: at('2027-01-15 16:02') }, at('2027-01-15 16:01'))]), ['15:02-16:02'], 'at the very end it is the last hour')
t.done()

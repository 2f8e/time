// One day as a line of hours: what was worked when, and the gaps between. Pure.
import { dayOf, midnightAfter } from './time-count.js'

const USUAL = [8, 18] // the hours that are always on it
const LEAST = 5 * 60000 // a shorter gap is none
export const STEP = 15 * 60000 // what is drawn on the line falls on quarters of an hour

/**
 * `list`: entries as entryView gives them. → { from, till, hours, pieces, gaps, loose }, moments in milliseconds.
 *   from, till   where the line begins and ends: the usual hours, and as many more as something takes
 *   hours        every full hour on it, both ends included. A day on which the clock is changed has one more or less
 *   pieces       [{ id, from, till, running }], in order, cut off where the day begins and ends
 *   gaps         [{ from, till }]: where nothing was entered, up to now and never later
 *   loose        seconds of entries of this day that do not say when they were
 */
export function dayLine(list, day, now) {
  const [y, m, d] = day.split('-').map(Number)
  const hour = (h) => new Date(y, m - 1, d, h).getTime()
  const [first, last] = [hour(0), midnightAfter(hour(12))]
  const pieces = list
    .filter((one) => one.start)
    .map((one) => ({ id: one.id, from: Math.max(first, Date.parse(one.start)), till: Math.min(last, one.running ? now : Date.parse(one.end)), running: one.running }))
    .filter((one) => one.till > one.from || (one.running && one.till >= one.from && one.from < last))
    .sort((a, b) => a.from - b.from || a.till - b.till)
  const inside = dayOf(now) === day ? [now] : []
  const from = Math.min(hour(USUAL[0]), ...pieces.map((one) => hour(new Date(one.from).getHours())), ...inside.map((at) => hour(new Date(at).getHours())))
  const ends = [...pieces.map((one) => one.till), ...inside].map((at) => (at >= last ? last : at === hour(new Date(at).getHours()) ? at : Math.min(last, hour(new Date(at).getHours() + 1))))
  const till = Math.max(hour(USUAL[1]), ...ends)
  const hours = []
  for (let at = from; at <= till; at += 3600000) hours.push(at)
  const gaps = []
  let at = from
  for (const one of [...pieces, { from: Math.min(till, now), till: Infinity }]) {
    const end = Math.min(one.from, now)
    if (end - at >= LEAST) gaps.push({ from: at, till: end })
    at = Math.max(at, one.till)
  }
  return { from, till, hours, pieces, gaps, loose: list.filter((one) => !one.start && one.day === day).reduce((sum, one) => sum + one.seconds, 0) }
}

/** The stretch between two moments on a gap, in either order, on quarters of an hour or its ends. null: too short to mean one. */
export function stretchOf(gap, a, b) {
  const near = (at) => Math.min(gap.till, Math.max(gap.from, Math.round(at / STEP) * STEP))
  const [from, till] = [near(Math.min(a, b)), near(Math.max(a, b))]
  return till - from >= LEAST ? { from, till } : null
}
/** The hour somebody means who only presses on a gap: the full one there, or all of a gap that is not much longer. */
export function hourAt(gap, at) {
  if (gap.till - gap.from <= 5400000) return { from: gap.from, till: gap.till }
  const from = Math.max(gap.from, new Date(at).setMinutes(0, 0, 0))
  const till = Math.min(gap.till, new Date(at).setMinutes(60, 0, 0))
  return till - from >= LEAST ? { from, till } : { from: Math.max(gap.from, till - 3600000), till }
}

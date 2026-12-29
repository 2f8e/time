// How the hours of a project add up towards the time it may take, and how long that lasts at the pace of the last weeks. Pure.
import { dayOfEntry, isRunning, secondsOf } from './time-count.js'
import { addDays, daysBetween } from './time-days.js'

const WEEKS = 28 // days the pace is taken from
const LEAST = 7 // fewer days than that say nothing about a pace,
const WORKED = 3 // nor does work on fewer of them
const FAR = 366 // a guess about more than a year is none

/**
 * → null without a budget or before any time, else { points: [{ day, seconds }], seconds, budget, over, pace, lasts }.
 *   points    one for each day with time, with everything up to it. Time without a day counts from the beginning
 *   seconds   all of it. What still runs is left out, as in every sum
 *   over      the day on which it was more than the budget, or null
 *   pace      seconds a day over the last four weeks, days off included, or over the time since it began. null when the project is done,
 *             when it began less than a week ago, or when it was worked on for fewer than three days of them
 *   lasts     the day the budget is used up at that pace; null when it is used up already, or that is more than a year away
 */
export function budgetLine(store, project, today) {
  const minutes = store.value(project, 'budget')
  if (!minutes || minutes < 0) return null
  const budget = minutes * 60
  const days = new Map()
  let seconds = 0
  for (const entry of store.list('time', { where: { project: project.id } })) {
    if (isRunning(entry)) continue
    const day = dayOfEntry(entry)
    if (day === null) seconds += secondsOf(entry, 0)
    else days.set(day, (days.get(day) || 0) + secondsOf(entry, 0))
  }
  const points = Array.from(days.keys()).sort().map((day) => ({ day, seconds: (seconds += days.get(day)) }))
  if (!points.length) return seconds ? { points, seconds, budget, over: null, pace: null, lasts: null } : null
  const over = (points.find((one) => one.seconds > budget) || {}).day || null
  const from = [points[0].day, addDays(today, 1 - WEEKS)].sort()[1]
  const lately = Array.from(days.keys()).filter((day) => day >= from && day <= today)
  const span = daysBetween(from, today) + 1
  const known = store.value(project, 'archived') !== true && span >= LEAST && lately.length >= WORKED
  const pace = known ? lately.reduce((sum, day) => sum + days.get(day), 0) / span : null
  const left = pace && seconds < budget ? Math.ceil((budget - seconds) / pace) : null
  return { points, seconds, budget, over, pace: pace || null, lasts: left !== null && left <= FAR ? addDays(today, left) : null }
}

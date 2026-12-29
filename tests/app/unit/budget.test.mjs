// Hours against the budget: src/parts/time-budget.js. What the line is made of, and when nothing is said about how long it lasts.
import { at, storeAt } from '../lib.mjs'
import { suite } from '../../lib/assert.mjs'
import { budgetLine } from '../../../src/parts/time-budget.js'
import { addDays } from '../../../src/parts/time-days.js'

const t = suite('budget')
const TODAY = '2027-01-29'
/** A project with `minutes` on days, counted back from today. */
function project(entries, fields = { budget: 600 }) {
  const store = storeAt({ now: at(TODAY + ' 12:00') })
  let id = null
  store.tx('Seed', (tx) => {
    id = tx.create('project', { name: 'Site', ...fields })
    for (const [ago, minutes, more] of entries) tx.create('time', { project: id, ...(ago === null ? {} : { day: addDays(TODAY, -ago) }), minutes, billable: true, ...more })
  })
  return budgetLine(store, store.get(id), TODAY)
}

{
  const got = project([[10, 60], [10, 30], [4, 90], [0, 120]])
  t.eq(got.points, [{ day: '2027-01-19', seconds: 5400 }, { day: '2027-01-25', seconds: 10800 }, { day: '2027-01-29', seconds: 18000 }], 'one point for each day with time, with everything up to it')
  t.eq([got.seconds, got.budget, got.over, Math.round(got.pace)], [18000, 36000, null, Math.round(18000 / 11)], 'the pace counts the days off as well')
  t.eq(got.lasts, '2027-02-09', 'half is used in eleven days, so the other half lasts eleven more')
}
t.eq(project([[10, 60]], { budget: null }), null, 'without a budget there is no line')
t.eq(project([]), null, 'nor before any time')
t.eq(project([[10, 60, { minutes: undefined, day: undefined, start: new Date(at(TODAY + ' 11:00')).toISOString() }]]), null, 'what still runs is not counted')
{
  const got = project([[null, 60], [3, 60]])
  t.eq([got.points, got.seconds], [[{ day: '2027-01-26', seconds: 7200 }], 7200], 'time without a day counts from the beginning, so that the end is the whole')
  t.eq(project([[null, 60]]).points, [], 'and alone it makes no line')
}
t.eq([project([[5, 60], [3, 60], [0, 60]]).lasts, project([[20, 60], [0, 60]]).lasts], [null, null], 'less than a week, or fewer than three days of work, say nothing about a pace')
t.eq(project([[10, 60], [5, 60], [0, 60]], { budget: 600, archived: true }).pace, null, 'a project that is done has none')
t.eq(project([[90, 5000], [80, 10], [70, 10], [60, 10]], { budget: 6000 }).pace, null, 'nor has one that nobody worked on for four weeks')
t.eq(project([[90, 3000], [20, 60], [10, 60], [0, 60]], { budget: 6000 }).pace, 180 * 60 / 28, 'what was done long ago does not count for the pace of now')
t.eq(project([[27, 1], [10, 1], [0, 1]], { budget: 6000 }).lasts, null, 'more than a year away is no guess')
{
  const got = project([[10, 300], [5, 300], [2, 1], [0, 60]])
  t.eq([got.over, got.lasts], ['2027-01-27', null], 'used up exactly is not over; a minute more is, on that day, and then it lasts no longer')
}
t.done()

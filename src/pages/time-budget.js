// The hours of a project against the time it may take: a line that climbs towards its budget, and where that leads at this pace.
// (A part that other apps use unchanged: time-common.js says what that means.)
import { budgetLine } from '../parts/time-budget.js'
import { colourOf } from '../parts/time-colour.js'
import { addDays, daysBetween, shortDay } from '../parts/time-days.js'
import { spent } from '../parts/time-report.js'
import { hours } from '../parts/time-words.js'
import { limitChart } from '../shell/charts.js'
import { button, h } from '../shell/dom.js'
import { openForm } from '../shell/forms.js'
import { budgetSmart, todayOf } from './time-common.js'

const MOST = 40 // more points than that lie on one another
const dayName = (day, today) => (day === today ? 'Today' : shortDay(day) + (day.slice(0, 4) === today.slice(0, 4) ? '' : ', ' + day.slice(0, 4)))

export function setBudget(ctx, projectId) {
  const { store } = ctx
  const now = store.value(store.get(projectId), 'budget')
  openForm(ctx, {
    test: 'set-budget', title: 'Time budget', submit: 'Set the budget',
    intro: 'How long the work may take in all. You see how much of it is used, and are told when little is left.',
    fields: [{ id: 'budget', label: 'How many hours?', kind: 'smart', value: now, required: 'Say how long it may take.', ...budgetSmart(ctx) }],
    run({ budget }) {
      store.tx('Edit project', (t) => t.update(projectId, { budget }))
      ctx.sayUndo('The budget is ' + hours(budget * 60) + ' h', 'project')
    },
  })
}

/** What the chart takes: the days as places between the first and the last, at most 40 of them. */
function drawn(line, today, done) {
  const { points, seconds, budget, pace, lasts } = line
  const first = points[0].day
  const last = [points[points.length - 1].day, ...(done ? [] : [today])].sort().pop()
  const soFar = daysBetween(first, last)
  const ahead = lasts && pace ? Math.min(daysBetween(last, lasts), Math.max(14, soFar * 2)) : 0 // so that what was done keeps its place
  const end = addDays(last, Math.max(0, ahead))
  const whole = daysBetween(first, end)
  if (!whole) return null
  const at = (day) => daysBetween(first, day) / whole
  const step = Math.ceil(points.length / MOST)
  const some = points.filter((_, i) => i % step === 0 || i === points.length - 1)
  if (some[some.length - 1].day < last) some.push({ day: last, seconds })
  const ticks = [{ at: 0, label: dayName(first, today) }, ...(at(last) > 0.25 || at(last) === 1 ? [{ at: at(last), label: dayName(last, today) }] : []), ...(ahead > 0 && at(last) < 0.75 ? [{ at: 1, label: dayName(end, today) }] : [])]
  return {
    points: some.map((one) => ({ id: one.day, at: at(one.day), value: one.seconds / 3600, name: dayName(one.day, today), words: hours(one.seconds) + ' of ' + hours(budget) + ' h' })),
    limit: { value: budget / 3600, words: 'budget ' + hours(budget) + ' h' },
    ahead: ahead > 0 ? { at: 1, value: Math.min(budget, seconds + pace * daysBetween(last, end)) / 3600 } : null,
    ticks,
  }
}

/** → { el, paint() }. Without a budget it offers to set one, once there is time on the project. */
export function mountBudget(ctx, projectId) {
  const { store } = ctx
  const chart = limitChart({ test: 'budget-chart', label: 'Hours against the budget, day by day', tick: (n) => String(n) })
  const used = h('span', { class: 'tm-dim', test: 'budget-used' })
  const says = h('p', { class: 'tm-dim', test: 'budget-says' })
  const set = button('Set a budget', { class: 'pf-btn', test: 'budget-set', icon: 'clock', onclick: () => setBudget(ctx, projectId) })
  const title = h('h2')
  const el = h('section', { class: 'pf-card tm-budget', test: 'project-budget-card' }, h('header', { class: 'tm-card-head' }, title, used), chart.el, says, set)
  const put = (node, words) => {
    if (node.textContent !== words) node.textContent = words
  }
  return {
    el,
    paint() {
      const project = store.get(projectId)
      const today = todayOf(ctx)
      const seconds = spent(store).get(projectId) || 0
      const budget = store.value(project, 'budget')
      const done = store.value(project, 'archived') === true
      el.hidden = !seconds || (!budget && done)
      if (el.hidden) return
      set.hidden = !!budget || ctx.frozen()
      put(title, budget ? 'Hours against the budget' : 'Hours so far')
      const left = budget ? budget * 60 - seconds : 0
      put(used, hours(seconds) + (budget ? ' used, ' + hours(Math.abs(left)) + ' h ' + (left < 0 ? 'over' : 'left') : ' h'))
      const line = budgetLine(store, project, today)
      const shape = line && line.points.length ? drawn(line, today, done) : null
      chart.el.hidden = !shape
      if (shape) chart.paint({ ...shape, colour: colourOf(store, project) })
      put(says, !budget ? 'Say how long the work may take, and you see here how much of it is used.' : line && line.over ? 'It went over the budget ' + (line.over === today ? 'today' : 'on ' + dayName(line.over, today)) + '.' : line && line.lasts ? 'At this pace the budget lasts until about ' + dayName(line.lasts, today) + '.' : '')
      says.hidden = !says.textContent
    },
  }
}

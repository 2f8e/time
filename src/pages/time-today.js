// Time on the first page: the timer, what it was used for last as buttons to go on with, and today's entries.
// (A part that other apps use unchanged: time-common.js says what that means.)
import { weekOf } from '../parts/time-days.js'
import { entriesOf } from '../parts/time-report.js'
import { hours } from '../parts/time-words.js'
import { button, fill, h } from '../shell/dom.js'
import { createList } from '../shell/listpage.js'
import { oddOnes, placeWords, projectOptions, todayOf, viewOf, weekStartOf } from './time-common.js'
import { mountDayLine } from './time-day.js'
import { entryRow, runningGroup, sumOf } from './time-lists.js'
import { goOn, newTime, newTimer } from './time-make.js'

const LAST = 3 // so many places are offered to go on with

/** The last entries of different projects and tasks, on which time can still be booked. */
function lastPlaces(ctx) {
  const { store } = ctx
  const open = new Set(projectOptions(ctx).map((one) => one.id))
  const seen = new Set()
  const out = []
  const order = (entry) => entry.start || (entry.day || '') + 'T00'
  for (const entry of store.list('time').sort((a, b) => (order(a) > order(b) ? -1 : order(a) < order(b) ? 1 : a.id > b.id ? -1 : 1))) {
    const task = entry.task && store.get(entry.task)
    const key = entry.project + ' ' + (task ? task.id : '')
    if (!open.has(entry.project) || seen.has(key) || (task && store.value(task, 'archived') === true)) continue
    seen.add(key)
    if (!entry.start || entry.end) out.push(viewOf(ctx, entry.id))
    if (out.length === LAST) break
  }
  return out
}

/** \u2192 { el, paint() }: a section for the first page of an app. */
export function mountTimeToday(ctx) {
  const { store } = ctx
  const total = h('span', { class: 'pf-group-sum', test: 'time-sum' })
  const start = button('Start timer', { class: 'pf-btn pf-primary', test: 'today-start', title: 'Start timer (s)', icon: 'play', onclick: () => newTimer(ctx) })
  const add = button('Add time', { class: 'pf-btn', test: 'today-add', title: 'Add time (a)', icon: 'plus', onclick: () => newTime(ctx) })
  const again = h('div', { class: 'tm-again', role: 'group', 'aria-label': 'Go on with' })
  const list = createList(ctx, {
    test: 'today-time',
    read() {
      const today = todayOf(ctx)
      const all = store.list('time').filter((entry) => entry.day === today || (entry.start && !entry.end)).map((entry) => viewOf(ctx, entry.id))
      const odd = oddOnes(ctx, all)
      const done = entriesOf(store, { first: today, last: today }, ctx.now()).filter((one) => !one.running).reverse()
      const live = all.filter((one) => one.running).sort((a, b) => (a.start > b.start ? -1 : 1))
      return { groups: [runningGroup(ctx, live, odd), { id: 'done', title: live.length ? 'Done today' : '', rows: done.map((one) => entryRow(ctx, one, odd)) }] }
    },
    empty: () => ({ text: 'No time today yet. Start the timer when you begin to work, or add time afterwards.' }),
  })
  const line = mountDayLine(ctx)
  const el = h('section', { class: 'tm-today', test: 'time-today' }, h('header', { class: 'pf-group-head' }, h('h2', null, 'Time today'), total), line.el, h('div', { class: 'tm-actions' }, start, add, again), list.el)
  let drawn = ''
  return {
    el,
    paint() {
      const week = weekOf(todayOf(ctx), weekStartOf(ctx))
      const all = entriesOf(store, { first: week[0], last: week[6] }, ctx.now())
      total.textContent = hours(sumOf(all.filter((one) => one.day === todayOf(ctx)))) + ' h \u00b7 this week ' + hours(sumOf(all)) + ' h'
      const places = ctx.frozen() ? [] : lastPlaces(ctx)
      start.hidden = add.hidden = ctx.frozen()
      const key = JSON.stringify(places.map((one) => [one.id, placeWords(one)]))
      if (key !== drawn) {
        drawn = key
        fill(again, places.map((one) => button(placeWords(one), { class: 'pf-btn', test: 'today-again', icon: 'play', id: one.id, title: 'Go on with ' + placeWords(one), onclick: () => goOn(ctx, one.id) })))
      }
      line.paint()
      list.paint()
    },
  }
}

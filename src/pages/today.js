// The page "Today": the timer and the time of today. A file of the family can hold boards as well: nothing is hidden
// without a word.
import { pastWords } from '../parts/time-days.js'
import { h } from '../shell/dom.js'
import { pageHead } from '../shell/listpage.js'
import { count, todayOf } from './time-common.js'
import { mountTimeToday } from './time-today.js'

export function mountToday(ctx) {
  const { store } = ctx
  const head = pageHead(ctx, { title: 'Today', test: 'today' })
  const time = mountTimeToday(ctx)
  const also = h('p', { class: 'tm-dim', test: 'today-boards' })
  return {
    el: h('div', { class: 'pf-page', test: 'today-page' }, h('div', { class: 'pf-page-in' }, head.el, time.el, also)),
    paint() {
      head.paint(pastWords(todayOf(ctx), todayOf(ctx)))
      time.paint()
      const boards = store.list('board').length
      also.hidden = boards === 0
      also.textContent = 'This file also holds ' + count(boards, 'board', 'boards') + ' of Planfile. ' + (boards === 1 ? 'It is' : 'They are') + ' kept.'
    },
  }
}

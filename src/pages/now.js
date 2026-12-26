// The page "Now". The timer and today's entries come with milestone 3; until then it says how much is in the file, and
// what the file holds that Time does not show.
import { h } from '../shell/dom.js'

const count = (n, one, many) => n + ' ' + (n === 1 ? one : many)

export function mountNow(ctx) {
  const { store } = ctx
  const said = h('p', { class: 'tm-said', test: 'now-said' })
  const also = h('p', { class: 'tm-also', test: 'now-also' })
  const el = h('div', { class: 'tm-page', test: 'now' }, h('div', { class: 'tm-card' }, said, also))

  function paint() {
    const entries = store.list('time').length
    said.textContent = entries ? count(entries, 'time entry', 'time entries') + ' in this file.' : 'No time has been entered yet.'
    // A file of the family can hold boards as well. Nothing is hidden without a word.
    const boards = store.list('board').length
    also.hidden = boards === 0
    also.textContent = 'This file also holds ' + count(boards, 'board', 'boards') + ' of Planfile. ' + (boards === 1 ? 'It is' : 'They are') + ' kept.'
  }
  return { el, paint }
}

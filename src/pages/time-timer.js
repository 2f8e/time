// The timer, in sight on every page while it runs: in the bar, and on a phone in a strip above the pages. Its name opens the
// entry, where a note, the project and the start can be put right while it runs. It counts on the screen only: nothing is
// written while time passes. (A part that other apps use unchanged: time-common.js says what that means.)
import { running } from '../parts/time-actions.js'
import { button, h } from '../shell/dom.js'
import { forgottenAfter, placeWords, viewOf, whenWords } from './time-common.js'
import { newTime, newTimer, openTime, stopIt } from './time-make.js'

const two = (n) => String(n).padStart(2, '0')
/** "0:42:07" */
const exactly = (seconds) => Math.floor(seconds / 3600) + ':' + two(Math.floor(seconds / 60) % 60) + ':' + two(seconds % 60)

/** A feature of SCREEN: called once, before the first page is drawn. */
export function mountTimer(ctx) {
  const { store } = ctx
  const all = () => running(store)
  const latest = () => all().pop()
  const name = h('span', { class: 'tm-timer-name' })
  const time = h('span', { class: 'tm-clock', test: 'timer-clock', 'aria-hidden': 'true' })
  const main = h('button', { type: 'button', class: 'tm-timer-open', test: 'timer-open', onclick: () => openTime(ctx, latest().id) }, h('span', { class: 'tm-live', 'aria-hidden': 'true' }), name, time)
  const more = button('', { class: 'pf-btn tm-timer-more', test: 'timer-more', onclick: () => ctx.go('time/entries') })
  const words = h('span')
  more.append(words)
  const stop = button('Stop', { class: 'pf-btn', test: 'timer-stop', title: 'Stop (s)', icon: 'stop', onclick: () => stopIt(ctx, latest().id) })
  const el = h('div', { class: 'tm-timer', test: 'timer', role: 'group', 'aria-label': 'Timer', hidden: true }, main, more, stop)
  ctx.slot.append(el)

  let waiting = 0
  let since = null // the start of the one that is counted
  let late = false
  function tick() {
    clearTimeout(waiting)
    waiting = 0
    if (since === null || document.visibilityState === 'hidden') return
    const gone = Math.max(0, ctx.now() - since)
    time.textContent = exactly(Math.floor(gone / 1000))
    if (!late && gone > forgottenAfter(ctx) * 1000) {
      late = true
      ctx.schedule() // the pages say so too
    }
    waiting = setTimeout(tick, 1000 - (gone % 1000) + 5)
  }
  function paint() {
    const list = all()
    const entry = list[list.length - 1]
    const had = !el.hidden && el.contains(document.activeElement)
    el.hidden = !entry
    since = entry ? Date.parse(entry.start) : null
    late = !!entry && ctx.now() - since > forgottenAfter(ctx) * 1000
    if (entry) {
      const one = viewOf(ctx, entry.id)
      const said = placeWords(one)
      if (name.textContent !== said) name.textContent = said
      main.setAttribute('aria-label', said + ', running ' + whenWords(ctx, one))
      main.title = one.note || 'Open this entry'
      more.hidden = list.length < 2
      words.textContent = '+' + (list.length - 1)
      more.setAttribute('aria-label', list.length + ' timers run at the same time: see them')
      stop.hidden = ctx.frozen()
    } else if (had) {
      const heading = document.querySelector('.pf-main h1[tabindex="-1"]')
      if (heading) heading.focus({ preventScroll: true })
    }
    tick()
  }
  ctx.onPaint(paint)
  ctx.hooks.titleMark = () => (latest() ? '\u25cf ' + (viewOf(ctx, latest().id).projectName || 'Timer') : '')
  ctx.keys.push(
    { id: 'timer', group: 'Time', text: 'Start or stop the timer', keys: ['s'], can: () => !ctx.frozen(), run: () => (latest() ? stopIt(ctx, latest().id) : newTimer(ctx, here(ctx))) },
    { id: 'add-time', group: 'Time', text: 'Add time', keys: ['a'], can: () => !ctx.frozen(), run: () => newTime(ctx, here(ctx)) },
  )
}
/** The record whose page is on show: what is new is about that. */
const here = (ctx) => {
  const at = ctx.where()
  return at && at.type ? { type: at.type, id: at.id } : null
}

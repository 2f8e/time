// Today as a line of hours: each entry where it was, in the colour of its project. A gap is a button, and whoever draws over
// a part of it enters that. The list below has the same entries in words, and "Add time" does the same without the line.
// (A part that other apps use unchanged: time-common.js says what that means.)
import { colourOf } from '../parts/time-colour.js'
import { dayLine, hourAt, stretchOf } from '../parts/time-day.js'
import { clock, hours } from '../parts/time-words.js'
import { h, tint } from '../shell/dom.js'
import { placeWords, todayOf, viewOf } from './time-common.js'
import { newTime, openTime } from './time-make.js'

const DRAWN = 6 // px somebody moves before a press becomes a stretch
const clocks = (at) => clock(new Date(at).toISOString())
const lengthOf = (one) => hours((one.till - one.from) / 1000) + ' h'

/** \u2192 { el, paint() } */
export function mountDayLine(ctx) {
  const { store } = ctx
  const pick = h('span', { class: 'tm-line-pick', hidden: true })
  const nowLine = h('span', { class: 'tm-line-now', 'aria-hidden': 'true' })
  const track = h('div', { class: 'tm-line-track' })
  const ticks = h('div', { class: 'tm-line-ticks', 'aria-hidden': 'true' })
  const said = h('p', { class: 'tm-dim tm-line-said', test: 'day-said', role: 'status' })
  const el = h('div', { class: 'tm-line', role: 'group', 'aria-label': 'Today by the hour', test: 'day-line' }, track, ticks, said)
  let line = null
  let drawing = null // { gap, start, x, got } while somebody draws
  let skip = false // the click that ends a stretch is no press on the gap

  const share = (at) => ((at - line.from) / (line.till - line.from)) * 100
  const place = (box, one) => {
    box.style.left = share(one.from) + '%'
    box.style.width = share(one.till) - share(one.from) + '%'
  }
  const momentAt = (x) => {
    const box = track.getBoundingClientRect()
    return line.from + ((x - box.left) / box.width) * (line.till - line.from)
  }
  const enter = (one) => newTime(ctx, null, { length: clocks(one.from) + '-' + clocks(one.till) })
  const tell = () => {
    const loose = line.loose > 0 ? hours(line.loose) + ' h more without a time of day. ' : ''
    const words = drawing && drawing.got ? clocks(drawing.got.from) + ' to ' + clocks(drawing.got.till) + ', ' + lengthOf(drawing.got) : loose + (line.gaps.length && !ctx.frozen() ? 'Something missing? Press on a gap, or draw over it.' : '')
    if (said.textContent !== words) said.textContent = words
  }
  function drop() {
    drawing = null
    pick.hidden = true
    tell()
  }

  function gapButton(gap) {
    const begin = (event) => {
      skip = false
      if (event.button !== 0) return
      drawing = { gap, start: momentAt(event.clientX), x: event.clientX, got: null }
      box.setPointerCapture(event.pointerId)
    }
    const move = (event) => {
      if (!drawing || (!drawing.got && Math.abs(event.clientX - drawing.x) < DRAWN)) return
      drawing.got = stretchOf(gap, drawing.start, momentAt(event.clientX)) || drawing.got
      if (!drawing.got) return
      pick.hidden = false
      place(pick, drawing.got)
      tell()
    }
    const end = () => {
      const got = drawing && drawing.got
      drop()
      if (!got) return
      skip = true
      enter(got)
    }
    const press = (event) => {
      if (skip) return void (skip = false)
      enter(event.detail > 0 ? hourAt(gap, momentAt(event.clientX)) : gap) // by keyboard it is all of the gap
    }
    const words = 'Nothing from ' + clocks(gap.from) + ' to ' + clocks(gap.till) + ': add time'
    const box = h('button', { type: 'button', class: 'tm-line-gap', test: 'day-gap', title: words, 'aria-label': words, onpointerdown: begin, onpointermove: move, onpointerup: end, onpointercancel: drop, onclick: press })
    place(box, gap)
    return box
  }
  function pieceButton(piece) {
    const one = viewOf(ctx, piece.id)
    const project = one.project && store.get(one.project)
    const words = placeWords(one) + ', ' + clocks(piece.from) + (piece.running ? ', running' : ' to ' + clocks(piece.till)) + ', ' + lengthOf(piece)
    const box = h('button', { type: 'button', class: 'tm-line-piece', test: 'day-piece', 'data-id': piece.id, 'data-running': String(piece.running), title: words, 'aria-label': words, onclick: () => openTime(ctx, piece.id) }, h('span', null, one.projectName || 'No project'))
    if (project) tint(box, 'ink', colourOf(store, project))
    place(box, piece)
    return box
  }

  let drawn = ''
  function paint() {
    if (drawing) return // it would move below the finger
    const today = todayOf(ctx)
    line = dayLine(store.list('time').map((entry) => viewOf(ctx, entry.id)).filter((one) => one.day === today || one.running), today, ctx.now())
    const key = JSON.stringify([line, ctx.frozen(), line.pieces.map((one) => { const view = viewOf(ctx, one.id); return [placeWords(view), view.project && store.get(view.project) ? colourOf(store, store.get(view.project)) : null] })])
    if (key === drawn) return
    drawn = key
    const held = track.contains(document.activeElement) ? Array.from(track.children).indexOf(document.activeElement) : -1
    const all = [...line.pieces.map((one) => [one.from, pieceButton(one)]), ...(ctx.frozen() ? [] : line.gaps.map((one) => [one.from, gapButton(one)]))].sort((a, b) => a[0] - b[0]).map(([, box]) => box)
    nowLine.style.left = share(ctx.now()) + '%'
    track.replaceChildren(...all, pick, nowLine)
    if (held >= 0 && all.length) all[Math.min(held, all.length - 1)].focus({ preventScroll: true })
    const step = line.hours.length > 13 ? 4 : 2
    ticks.replaceChildren(...line.hours.filter((at, i) => i % step === 0).map((at) => {
      const tick = h('span', null, clocks(at).replace(/:00$/, ''))
      tick.style.left = share(at) + '%'
      return tick
    }))
    tell()
  }
  setInterval(() => {
    if (el.isConnected && !document.hidden && el.getClientRects().length) paint()
  }, 60000)
  return { el, paint }
}

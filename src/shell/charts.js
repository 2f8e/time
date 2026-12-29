// Numbers that are drawn (docs/PARTS.md, "Pieces"): figures, columns by month, and bars. Whatever is drawn says its value in
// words too, by mouse, by touch and by keyboard. The app says the words: nothing here knows a currency or a unit.
import { drawing, fill, h, tint } from './dom.js'

const put = (el, text) => {
  if (el.textContent !== text) el.textContent = text
}
/** Elements by id, made once and kept: → arrange(box, list) */
function keyed(make) {
  const made = new Map()
  return (box, list) => {
    const els = list.map((one) => {
      const key = one.id + (one.run ? ' runs' : '')
      if (!made.has(key)) made.set(key, make(!!one.run))
      made.get(key).paint(one)
      return made.get(key).el
    })
    for (const [key, { el }] of made) if (!els.includes(el)) made.delete(key)
    for (const kid of Array.from(box.children)) if (!els.includes(kid)) kid.remove()
    els.forEach((el, i) => {
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null)
    })
  }
}

/** The next round number that is not below `n`: one or two figures, and noughts. */
export function roundUp(n) {
  if (!(n > 0)) return 1
  const ten = 10 ** Math.floor(Math.log10(n))
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((one) => one * ten).find((one) => one >= n - ten * 1e-9)
}
const share = (value, most) => Math.max(0, Math.min(100, Math.round((value / most) * 1000) / 10))

/** A few small columns without words, the last one in the accent: how it went until now. → { el, paint(values) } */
function sparkline() {
  const el = h('span', { class: 'pf-spark', 'aria-hidden': 'true', hidden: true })
  return {
    el,
    paint(values) {
      el.hidden = !values || !values.some((one) => one > 0)
      if (el.hidden) return
      const most = Math.max(...values)
      while (el.children.length > values.length) el.lastChild.remove()
      while (el.children.length < values.length) el.append(h('i'))
      values.forEach((value, i) => {
        el.children[i].style.height = Math.max(4, share(value, most)) + '%'
      })
    },
  }
}

/**
 * Figures side by side: a number, what it is, and a line about it. → { el, paint(figures) }, a figure being
 * { id, label, value, line, tone, values, run }: `tone` for the line, 'warn' or 'bad'; `values` for how it went until now; `run`
 * makes it a button that leads to where the number comes from.
 */
export function figureRow(test = 'figures') {
  const el = h('div', { class: 'pf-figures', test })
  const arrange = keyed((runs) => {
    let now = null
    const label = h('span', { class: 'pf-figure-label', test: 'figure-label' })
    const value = h('span', { class: 'pf-figure-value', test: 'figure-value' })
    const line = h('span', { class: 'pf-figure-line', test: 'figure-line' })
    const spark = sparkline()
    const kids = [h('span', { class: 'pf-figure-words' }, label, value, line), spark.el]
    const box = runs ? h('button', { type: 'button', class: 'pf-figure', test: 'figure', onclick: () => now.run() }, kids) : h('div', { class: 'pf-figure', test: 'figure' }, kids)
    return { el: box, paint(one) {
      now = one
      box.setAttribute('data-id', one.id)
      put(label, one.label)
      put(value, one.value)
      put(line, one.line || '')
      line.hidden = !one.line
      line.setAttribute('data-tone', one.tone || 'plain')
      spark.paint(one.values)
    } }
  })
  return { el, paint: (figures) => arrange(el, figures) }
}

/**
 * Columns side by side for each month, or whatever the marks are. Above them stands what the one at the pointer or the
 * keyboard says, else the one with the id `rest`, else the last. `spec`: { test, label (what it shows, read out), tick(value) → words at the side }.
 * → { el, paint({ sets: [{ name, colour }], marks: [{ id, short, name, values, words, run }], rest }) }: a mark has a value and its words
 * for each set; `late` when it is what should have been before. The arrows go from one to the next.
 */
export function columnChart(spec) {
  const said = h('div', { class: 'pf-chart-said', test: spec.test + '-said', 'aria-hidden': 'true' })
  const ticks = h('div', { class: 'pf-chart-ticks', 'aria-hidden': 'true' })
  const marks = h('div', { class: 'pf-chart-marks', role: 'group', 'aria-label': spec.label, onpointerleave: () => say(null), onfocusout: () => say(null), onkeydown: (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const all = Array.from(marks.children)
    const next = step && all[all.indexOf(document.activeElement) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  } })
  const el = h('div', { class: 'pf-chart', test: spec.test }, said, h('div', { class: 'pf-chart-plot' }, ticks, marks))
  let now = { sets: [], marks: [] }
  let drawn = ''

  /** Say what a mark has, or the one with the keyboard, or the last. */
  function say(id) {
    const held = marks.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null
    const one = now.marks.find((mark) => mark.id === (id || held)) || now.marks.find((mark) => mark.id === now.rest) || now.marks[now.marks.length - 1]
    if (!one) return
    for (const mark of marks.children) mark.setAttribute('data-said', String(mark.getAttribute('data-id') === one.id))
    const key = JSON.stringify([one.name, one.words, now.sets])
    if (key === drawn) return
    drawn = key
    fill(said, h('b', null, one.name), now.sets.map((set, i) => {
      const dot = h('i', { class: 'pf-dot' })
      tint(dot, 'ink', set.colour)
      return h('span', { class: 'pf-chart-key' }, dot, set.name + ' ', h('b', null, one.words[i]))
    }))
  }
  const arrange = keyed(() => {
    let one = null
    const cols = h('span', { class: 'pf-chart-cols' })
    const name = h('span', { class: 'pf-chart-name' })
    const mark = h('button', { type: 'button', class: 'pf-chart-mark', test: 'chart-mark', onpointerenter: () => say(one.id), onfocus: () => say(one.id), onclick: () => (one.run ? one.run() : say(one.id)) }, cols, name)
    return { el: mark, paint(next) {
      one = next
      mark.setAttribute('data-id', one.id)
      mark.setAttribute('aria-label', one.name + ': ' + now.sets.map((set, i) => set.name + ' ' + one.words[i]).join(', '))
      put(name, one.short)
      while (cols.children.length > now.sets.length) cols.lastChild.remove()
      while (cols.children.length < now.sets.length) cols.append(h('i'))
      now.sets.forEach((set, i) => {
        tint(cols.children[i], 'ink', set.colour)
        cols.children[i].setAttribute('data-late', one.late ? 'true' : 'false')
        cols.children[i].style.height = share(one.values[i], now.most) + '%'
      })
    } }
  })
  return { el, paint(next) {
    now = { ...next, most: roundUp(Math.max(0, ...next.marks.flatMap((one) => one.values))) }
    fill(ticks, [now.most, now.most / 2, 0].map((value) => h('span', null, spec.tick(value))))
    arrange(marks, now.marks)
    say(null)
  } }
}

const ROWS = 3 // so many dots stand above each other in a lane where they would lie on one another
/**
 * How long something has waited, as dots: the further right, the longer. A lane for each kind of thing, a dot for each of them,
 * the greater the more it is about. `spec`: { test, label (what it shows, read out) }.
 * → { el, paint({ lanes: [{ id, label, dots: [{ id, text, name, words, at, share, colour, run }], more }], most, from, zone, ticks }) }.
 * `at`: how long, `most`: the end of the line, and what is longer stands there too; `share`: 0 to 1, how great it is drawn; beyond
 * `from` it has waited too long, `zone` says so in a word; `ticks`: [{ at, label }]; `more`: leads to those there is no room for.
 */
export function ageChart(spec) {
  const said = h('div', { class: 'pf-chart-said', test: spec.test + '-said', 'aria-hidden': 'true' })
  const zone = h('span', { class: 'pf-age-zone', 'aria-hidden': 'true' }, h('span'))
  const lanes = h('div', { class: 'pf-age-lanes' })
  const ticks = h('div', { class: 'pf-age-ticks', 'aria-hidden': 'true' })
  const plot = h('div', { class: 'pf-age-plot', role: 'group', 'aria-label': spec.label, onpointerleave: () => say(null), onfocusout: () => say(null), onkeydown: (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const all = Array.from(plot.querySelectorAll('.pf-age-dot'))
    const next = step && all[all.indexOf(document.activeElement) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  } }, zone, lanes, ticks)
  const el = h('div', { class: 'pf-age', test: spec.test }, said, plot)
  let now = { lanes: [], most: 1, from: 1, zone: '', ticks: [] }
  let drawn = ''

  /** Say what a dot is about, or the one with the keyboard, or the one that has waited longest. */
  function say(id) {
    const all = now.lanes.flatMap((lane) => lane.dots)
    const held = plot.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null
    const one = all.find((dot) => dot.id === (id || held)) || all.reduce((most, dot) => (most && most.at >= dot.at ? most : dot), null)
    const key = one ? JSON.stringify([one.name, one.words]) : ''
    if (key === drawn) return
    drawn = key
    fill(said, one && [h('b', null, one.name), h('span', null, one.words)])
  }
  const makeDot = () => {
    let one = null
    const dot = h('button', { type: 'button', class: 'pf-tile pf-age-dot', test: 'age-dot', onpointerenter: () => say(one.id), onfocus: () => say(one.id), onclick: () => one.run() })
    return { el: dot, paint(next) {
      one = next
      dot.setAttribute('data-id', one.id)
      dot.setAttribute('aria-label', one.name + ': ' + one.words)
      put(dot, one.text)
      tint(dot, 'ink', one.colour)
    } }
  }
  const arrange = keyed(() => {
    let lane = null
    const label = h('span', { class: 'pf-age-label' })
    const more = h('button', { type: 'button', class: 'pf-age-more', test: 'age-more', onclick: () => lane.more() })
    const line = h('div', { class: 'pf-age-line' })
    const dots = keyed(makeDot)
    return { el: h('div', { class: 'pf-age-lane', test: 'age-lane' }, h('div', { class: 'pf-age-head' }, label, more), line), paint(next) {
      lane = next
      put(label, lane.label)
      // Those that waited longest find their place first: they are the ones it is about.
      const width = line.clientWidth
      const wide = width > 520 ? 20 : 10
      const row = 44 + wide
      const taken = Array.from({ length: ROWS }, () => [])
      const placed = lane.dots.slice().sort((a, b) => b.at - a.at).flatMap((dot) => {
        const size = Math.round(40 + wide * Math.max(0, Math.min(1, dot.share || 0)))
        const x = 30 + (Math.max(0, Math.min(now.most, dot.at)) / now.most) * Math.max(0, width - 60)
        const at = taken.findIndex((all) => all.every((other) => Math.abs(other.x - x) >= (other.size + size) / 2 + 2))
        if (at < 0) return []
        taken[at].push({ x, size })
        return [{ dot, size, x, at }]
      })
      const rows = Math.max(1, ...placed.map((each) => each.at + 1))
      line.style.height = rows * row + 'px'
      line.setAttribute('data-wide', String(wide === 20))
      dots(line, placed.map((each) => each.dot).reverse())
      placed.slice().reverse().forEach((each, i) => {
        const { style } = line.children[i]
        style.width = each.size + 'px'
        style.height = each.size + 'px'
        style.left = Math.round(each.x - each.size / 2) + 'px'
        style.top = Math.round((each.at + 0.5) * row - each.size / 2) + 'px'
      })
      const left = lane.dots.length - placed.length
      more.hidden = !left
      put(more, left ? '+' + left + ' more' : '')
    } }
  })
  function draw() {
    if (!plot.clientWidth) return
    const at = (value) => 'calc(30px + (100% - 60px) * ' + Math.max(0, Math.min(1, value / now.most)) + ')'
    arrange(lanes, now.lanes)
    zone.hidden = !(now.from < now.most)
    zone.style.left = at(now.from)
    put(zone.firstChild, now.zone || '')
    while (ticks.children.length > now.ticks.length) ticks.lastChild.remove()
    while (ticks.children.length < now.ticks.length) ticks.append(h('span'))
    now.ticks.forEach((tick, i) => {
      put(ticks.children[i], tick.label)
      ticks.children[i].style.left = at(tick.at)
    })
    say(null)
  }
  new ResizeObserver(draw).observe(plot)
  return { el, paint(next) {
    now = next
    draw()
  } }
}

/**
 * What has added up, as a line that climbs towards a limit: hours against a budget, money against a price. Above it stands what
 * the point at the pointer or the keyboard says, else the last one. `spec`: { test, label (what it shows, read out), tick(value) }.
 * → { el, paint({ points: [{ id, at, name, words, value }], limit: { value, words }, ahead: { at, value } or null, colour, ticks }) }.
 * `at`: 0 to 1, how far along the line; `value`: the sum until then, in the order of time; `ahead`: where it leads if it goes on
 * like this, drawn in dots; `ticks`: [{ at, label }]. What is beyond the limit is drawn as late.
 */
export function limitChart(spec) {
  const said = h('div', { class: 'pf-chart-said', test: spec.test + '-said', 'aria-hidden': 'true' })
  const side = h('div', { class: 'pf-chart-ticks', 'aria-hidden': 'true' })
  const lines = drawing()
  const words = h('span', { class: 'pf-limit-words', test: spec.test + '-limit' })
  const dot = h('i', { class: 'pf-limit-dot', 'aria-hidden': 'true' })
  const marks = h('div', { class: 'pf-limit-marks', role: 'group', 'aria-label': spec.label, onpointerleave: () => say(null), onfocusout: () => say(null), onkeydown: (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const all = Array.from(marks.children)
    const next = step && all[all.indexOf(document.activeElement) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  } })
  const names = h('div', { class: 'pf-age-ticks', 'aria-hidden': 'true' })
  const box = h('div', { class: 'pf-limit-box' }, lines.el, words, dot, marks, names)
  const el = h('div', { class: 'pf-chart pf-limit', test: spec.test }, said, h('div', { class: 'pf-chart-plot' }, side, box))
  let now = { points: [], limit: { value: 1, words: '' }, ahead: null, ticks: [] }
  let place = () => [0, 0]
  let drawn = ''

  /** Say what a point has, or the one with the keyboard, or the last. */
  function say(id) {
    const held = marks.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null
    const one = now.points.find((point) => point.id === (id || held)) || now.points[now.points.length - 1]
    dot.hidden = !one
    if (one) {
      const [x, y] = place(one.at, one.value)
      dot.style.left = x + 'px'
      dot.style.top = y + 'px'
      dot.setAttribute('data-late', String(one.value > now.limit.value))
    }
    const key = one ? JSON.stringify([one.name, one.words]) : ''
    if (key === drawn) return
    drawn = key
    fill(said, one && [h('b', null, one.name), h('span', null, one.words)])
  }
  const arrange = keyed(() => {
    let one = null
    const mark = h('button', { type: 'button', class: 'pf-limit-mark', test: 'limit-mark', onpointerenter: () => say(one.id), onfocus: () => say(one.id), onclick: () => say(one.id) })
    return { el: mark, paint(next) {
      one = next
      mark.setAttribute('data-id', one.id)
      mark.setAttribute('aria-label', one.name + ': ' + one.words)
    } }
  })
  function draw() {
    const width = box.clientWidth
    const height = box.clientHeight - 24
    if (width <= 0 || height <= 0) return
    const { points, limit, ahead } = now
    const most = roundUp(Math.max(limit.value * 1.05, ...points.map((one) => one.value)))
    const tenth = (n) => Math.round(n * 10) / 10
    place = (at, value) => [tenth(Math.max(0, Math.min(1, at)) * width), tenth(height - Math.max(0, Math.min(1, value / most)) * height)]
    const at = (point) => place(point.at, point.value).join(' ')
    const [last] = points.slice(-1)
    const line = points.map((one, i) => (i ? 'L' : 'M') + at(one)).join('')
    const top = place(0, limit.value)[1]
    lines.paint(width, height + 24, [
      ...(points.length > 1 ? [{ d: line + 'L' + place(last.at, 0).join(' ') + 'L' + place(points[0].at, 0).join(' ') + 'Z', kind: 'area', colour: now.colour }] : []),
      { d: 'M0 ' + top + 'L' + width + ' ' + top, kind: 'limit' },
      ...(last && ahead ? [{ d: 'M' + at(last) + 'L' + at(ahead), kind: 'ahead', colour: now.colour }] : []),
      ...(points.length > 1 ? [{ d: line, kind: 'line', colour: now.colour }] : []),
    ])
    tint(dot, 'ink', now.colour)
    put(words, limit.words)
    words.style.top = Math.max(0, top - 20) + 'px'
    fill(side, [most, most / 2, 0].map((value) => h('span', null, spec.tick(value))))
    arrange(marks, points)
    points.forEach((one, i) => {
      const from = i ? (points[i - 1].at + one.at) / 2 : 0
      const to = i < points.length - 1 ? (one.at + points[i + 1].at) / 2 : 1
      marks.children[i].style.left = tenth(from * width) + 'px'
      marks.children[i].style.width = tenth((to - from) * width) + 'px'
    })
    while (names.children.length > now.ticks.length) names.lastChild.remove()
    while (names.children.length < now.ticks.length) names.append(h('span'))
    now.ticks.forEach((tick, i) => {
      put(names.children[i], tick.label)
      names.children[i].style.left = tenth(tick.at * width) + 'px'
      names.children[i].setAttribute('data-end', tick.at < 0.05 ? 'left' : tick.at > 0.95 ? 'right' : 'no')
    })
    say(null)
  }
  new ResizeObserver(draw).observe(box)
  return { el, paint(next) {
    now = next
    draw()
  } }
}

/**
 * Bars below each other, each with its name and its words. → { el, paint(rows) }, a row being { id, label, words, value, of,
 * colour, late, run }: `of` is what the whole bar stands for, else it is the longest of them; `late` for more than there should be.
 */
export function barList(test = 'bars') {
  const el = h('div', { class: 'pf-bars', test })
  let most = 1
  const arrange = keyed((runs) => {
    let now = null
    const label = h('span', { class: 'pf-bar-label', test: 'bar-label' })
    const words = h('span', { class: 'pf-bar-words', test: 'bar-words' })
    const part = h('i')
    const kids = [label, words, h('span', { class: 'pf-bar', 'aria-hidden': 'true' }, part)]
    const row = runs ? h('button', { type: 'button', class: 'pf-bar-row', test: 'bar', onclick: () => now.run() }, kids) : h('div', { class: 'pf-bar-row', test: 'bar' }, kids)
    return { el: row, paint(one) {
      now = one
      row.setAttribute('data-id', one.id)
      put(label, one.label)
      put(words, one.words)
      part.setAttribute('data-late', one.late ? 'true' : 'false')
      tint(part, 'ink', one.colour)
      part.style.width = share(one.value, one.of || most) + '%'
    } }
  })
  return { el, paint(rows) {
    most = Math.max(1, ...rows.map((one) => one.value))
    arrange(el, rows)
  } }
}

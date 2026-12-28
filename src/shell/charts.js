// Numbers that are drawn (docs/PARTS.md, "Pieces"): figures, columns by month, and bars. Whatever is drawn says its value in
// words too, by mouse, by touch and by keyboard. The app says the words: nothing here knows a currency or a unit.
import { fill, h, tint } from './dom.js'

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
 * keyboard says, else the last. `spec`: { test, label (what it shows, read out), tick(value) → words at the side }.
 * → { el, paint({ sets: [{ name, colour }], marks: [{ id, short, name, values, words, run }] }) }: a mark has a value and its words
 * for each set. The arrows go from one to the next.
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
    const one = now.marks.find((mark) => mark.id === (id || held)) || now.marks[now.marks.length - 1]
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

// The view "Week" of Time: projects down, days across, with the totals on both edges. An empty field adds time there, one
// with time in it shows its entries below. Where there is no room for a table, the days stand in a row with their totals,
// and one day is shown at a time. The day that is shown is in the address: 'time/week/2027-01-15'.
// (A part that other apps use unchanged: time-common.js says what that means.)
import { addDays, pastWords, shortDay, spanWords, weekdayWords, weekOf } from '../parts/time-days.js'
import { entriesOf, weekTable } from '../parts/time-report.js'
import { hours } from '../parts/time-words.js'
import { button, fill, h } from '../shell/dom.js'
import { createList, pageHead } from '../shell/listpage.js'
import { oddOnes, todayOf, weekStartOf } from './time-common.js'
import { entryRow, runningGroup, sumOf } from './time-lists.js'
import { newTime, newTimer } from './time-make.js'

const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text || '') && addDays(text, 0) === text

export function mountWeek(ctx) {
  const { store } = ctx
  let day = todayOf(ctx) // the one that is shown
  let days = []
  let only = null // a row of the table: { key, name }
  const go = (to) => ctx.go('time/week/' + to, { instead: true }) // turning pages is no place to come back to

  const head = pageHead(ctx, { title: 'Week', test: 'week', action: { label: 'Add time', key: 'a', test: 'week-add', run: () => newTime(ctx, null, { day }) }, others: [{ label: 'Start timer', key: 's', icon: 'play', test: 'week-start', run: () => newTimer(ctx) }] })
  const back = button('', { class: 'pf-icon-btn', test: 'week-back', icon: 'left', label: 'The week before', onclick: () => go(addDays(day, -7)) })
  const on = button('', { class: 'pf-icon-btn', test: 'week-on', icon: 'right', label: 'The week after', onclick: () => go(addDays(day, 7)) })
  const span = h('strong', { test: 'week-span' })
  const sum = h('span', { class: 'tm-dim', test: 'week-sum' })
  const today = button('Today', { class: 'pf-btn', test: 'week-today', onclick: () => go(todayOf(ctx)) })
  const bar = h('div', { class: 'tm-week-bar' }, back, h('div', { class: 'tm-week-span' }, span, sum), on, today)
  const strip = h('div', { class: 'tm-strip', role: 'group', 'aria-label': 'Days' })
  const table = h('div', { class: 'tm-table-box', onkeydown: walk })
  const other = button('', { class: 'pf-btn pf-quiet', test: 'week-all', icon: 'x', onclick: () => {
    only = null
    ctx.schedule()
  } })
  const otherWords = h('span')
  other.append(otherWords)
  const list = createList(ctx, {
    test: 'day',
    read() {
      const all = entriesOf(store, { first: day, last: day }, ctx.now())
      const odd = oddOnes(ctx, all)
      const shown = only ? all.filter((one) => (one.project || one.projectName) === only.key) : all
      const done = shown.filter((one) => !one.running).reverse()
      return { groups: [runningGroup(ctx, shown.filter((one) => one.running), odd), { id: 'day', title: pastWords(day, todayOf(ctx)) + (only ? ', ' + (only.name || 'no project') : ''), sum: hours(sumOf(done)) + ' h', rows: done.map((one) => entryRow(ctx, one, odd)) }] }
    },
    empty: () => ({ title: 'Nothing on ' + pastWords(day, todayOf(ctx)), actions: [{ label: 'Add time', icon: 'plus', test: 'day-add', run: () => newTime(ctx, null, { day }) }] }),
  })
  const el = h('div', { class: 'pf-page', test: 'week-page' }, h('div', { class: 'pf-page-in' }, head.el, bar, strip, table, h('div', null, other), list.el))

  /** The arrow keys go from field to field of the table. */
  function walk(event) {
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] || []
    const cell = x === undefined ? null : event.target.closest('td, th')
    if (!cell) return
    const row = table.querySelectorAll('tr')[cell.parentNode.rowIndex + y]
    const next = row && row.children[cell.cellIndex + x]
    const btn = next && next.querySelector('button:not(:disabled)')
    if (!btn) return
    event.preventDefault()
    btn.focus()
  }
  const dayBtn = (one, i, seconds, name) => h('button', { type: 'button', class: 'tm-day', test: name, id: one, 'aria-current': one === day ? 'date' : null, 'data-today': one === todayOf(ctx) ? 'true' : null, onclick: () => {
    only = null
    if (one === day) ctx.schedule()
    else go(one)
  } }, h('span', null, weekdayWords(one)), h('span', { class: 'tm-day-date' }, name === 'strip-day' ? String(Number(one.slice(8))) : shortDay(one)), name === 'strip-day' && h('span', { class: 'tm-day-sum' }, seconds ? hours(seconds) : '\u2013'))

  function cellBtn(row, i) {
    const cell = row.cells[i]
    const where = (row.name || 'No project') + ', ' + pastWords(days[i], todayOf(ctx))
    const empty = cell.count === 0
    return h('button', { type: 'button', class: 'tm-cell', test: 'cell', id: days[i] + ' ' + row.key, disabled: empty && (row.gone || ctx.frozen()), 'data-empty': empty ? 'true' : null, 'aria-label': where + (empty ? ': add time' : ': ' + hours(cell.seconds) + ' h, show them'), onclick: () => {
      only = empty ? null : { key: row.key, name: row.name }
      if (days[i] !== day) go(days[i])
      ctx.schedule()
      if (empty) newTime(ctx, row.project ? { type: 'project', id: row.project } : null, { day: days[i] })
    } }, empty ? '+' : hours(cell.seconds))
  }
  let drawn = ''
  function paintTable() {
    const near = new Set(entriesOf(store, { first: addDays(days[0], -14), last: days[6] }, ctx.now()).filter((one) => one.project && !one.gone && store.value(store.get(one.project), 'archived') !== true).map((one) => one.project))
    const is = weekTable(store, entriesOf(store, { first: days[0], last: days[6] }, ctx.now()), days, near)
    sum.textContent = hours(is.total) + ' h'
    const key = JSON.stringify([is, days, day, todayOf(ctx), only, ctx.frozen()])
    if (key === drawn) return
    drawn = key
    const held = el.contains(document.activeElement) ? document.activeElement : null
    const mark = held && held.closest('.tm-strip, .tm-table-box') && [held.getAttribute('data-test'), held.getAttribute('data-id')]
    fill(strip, days.map((one, i) => dayBtn(one, i, is.days[i], 'strip-day')))
    table.hidden = is.rows.length === 0
    fill(table, h('table', { class: 'tm-table', test: 'week-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Project'), days.map((one, i) => h('th', { scope: 'col' }, dayBtn(one, i, is.days[i], 'table-day'))), h('th', { scope: 'col', class: 'tm-num' }, 'Total'))),
      h('tbody', null, is.rows.map((row) => h('tr', { test: 'week-row' },
        h('th', { scope: 'row' }, row.project ? h('button', { type: 'button', class: 'tm-row-name', test: 'week-project', id: row.project, onclick: () => ctx.go('project/' + row.project) }, h('span', null, row.name || 'No name'), row.customerName && h('span', { class: 'tm-dim' }, row.customerName)) : h('span', { class: 'tm-row-name' }, h('span', null, (row.name || 'No project') + (row.gone ? ' (deleted)' : '')))),
        row.cells.map((cell, i) => h('td', { 'data-on': days[i] === day && (!only || only.key === row.key) ? 'true' : null }, cellBtn(row, i))),
        h('td', { class: 'tm-num' }, row.seconds ? hours(row.seconds) : '\u2013')))),
      h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, 'Total'), is.days.map((seconds) => h('td', { class: 'tm-num' }, seconds ? hours(seconds) : '\u2013')), h('td', { class: 'tm-num', test: 'week-total' }, hours(is.total)))),
    ))
    if (!mark) return
    const again = Array.from(el.querySelectorAll('[data-test="' + mark[0] + '"]')).find((one) => one.getAttribute('data-id') === mark[1])
    if (again) again.focus({ preventScroll: true })
  }

  function paint(at) {
    const asked = at.rest[0]
    const next = isDay(asked) ? asked : todayOf(ctx)
    if (next !== day && only && !weekOf(day, weekStartOf(ctx)).includes(next)) only = null
    day = next
    days = weekOf(day, weekStartOf(ctx))
    head.paint('')
    span.textContent = spanWords(days[0], days[6], todayOf(ctx))
    today.hidden = day === todayOf(ctx)
    paintTable()
    other.hidden = !only
    otherWords.textContent = only ? 'Show the whole day' : ''
    list.paint()
  }
  return { el, paint }
}

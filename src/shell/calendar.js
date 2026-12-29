// Choosing a day on a calendar (docs/PARTS.md, "Pieces"). Typing stays the first way into a field: `dayPick` is what a field
// takes as `pick` (pieces.js, forms.js), and it puts a button beside the words that opens the calendar.
import { dayAt, dayPlus, monthGrid, monthPlus, weekdayOf } from './dates.js'
import { button, fill, h, icon } from './dom.js'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthOf = (day) => MONTHS[Number(day.slice(5, 7)) - 1]
const nthOf = (day) => String(Number(day.slice(8)))
/** "Friday, January 8, 2027" */
export const longDay = (day) => DAYS[weekdayOf(day)] + ', ' + monthOf(day) + ' ' + nthOf(day) + ', ' + day.slice(0, 4)

/**
 * The button in a field that opens something to choose from, and the field with it. `pick`: { icon, hint, open(anchor,
 * { test, value, put, clear }) }, as dayPick, momentPick and stretchPick make them. `opts`:
 *   test, label   of the field. The button is `<test>-pick`
 *   value()       what the field holds now, or null
 *   put(value)    somebody has chosen
 *   clear         the field may be empty: the calendar can empty it
 * → { el, paint(off) }
 */
export function withPick(input, pick, { test, label, value, put, clear }) {
  let back = false // it was opened from the field: the keyboard goes back there
  const show = (typing) => {
    back = typing
    pick.open(open, { test: test + '-pick', value: value(), put, clear: clear === true })
  }
  // Not on the way of Tab: who fills in one field after the other is not held up. The arrow down opens it, as in every
  // field with a list.
  const open = h('button', { type: 'button', class: 'pf-icon-btn pf-field-pick', test: test + '-pick', tabindex: '-1', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': label + ': ' + pick.hint, title: pick.hint + ' (arrow down)', onclick: () => show(false), onfocus: () => {
    if (back) input.focus()
    back = false
  } }, icon(pick.icon))
  input.setAttribute('aria-label', label) // else the words of the button would be part of its name
  input.setAttribute('aria-keyshortcuts', 'ArrowDown')
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' || event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey || open.disabled) return
    event.preventDefault()
    show(true)
  })
  return { el: h('span', { class: 'pf-field-with' }, input, open), paint: (off) => void (open.disabled = off) }
}

/** Cells in rows of `wide` that the arrow keys walk over: one of them is on the way of Tab. */
export function walk(box, wide) {
  box.addEventListener('keydown', (event) => {
    const cells = Array.from(box.querySelectorAll('button'))
    const at = cells.indexOf(document.activeElement)
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -wide, ArrowDown: wide }[event.key]
    if (at < 0 || !step || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    event.stopPropagation() // the popover would walk through all its buttons
    let to = at + step
    while (cells[to] && cells[to].disabled) to += step
    if (cells[to]) cells[to].focus()
  })
}

/**
 * A day, as YYYY-MM-DD. `opts`:
 *   first()  the weekday a week begins with, 0 for Sunday
 *   quick    the days that are chosen most, as [{ label, days }] counted from today
 */
export function dayPick(ctx, { first = () => 0, quick = [] } = {}) {
  const open = (anchor, { test, value, put, clear }) => {
    const today = dayAt(ctx.now())
    let at = value || today // the day the keyboard is on, and with it the month in sight
    let months = false // the months of the year are in sight in place of its days
    ctx.layers.open(anchor, (box, close) => {
      box.classList.add('pf-cal')
      const choose = (day) => {
        close(true)
        put(day)
      }
      const name = h('span', { 'aria-live': 'polite' })
      const title = h('button', { type: 'button', class: 'pf-btn pf-quiet pf-cal-title', test: test + '-title', onclick: () => {
        months = !months
        paint(0, true)
      } }, name, icon('down'))
      const turn = (by, word) => button('', { class: 'pf-icon-btn', test: test + (by < 0 ? '-before' : '-after'), icon: by < 0 ? 'left' : 'right', label: word, onclick: () => go(monthPlus(at, months ? by * 12 : by), false) })
      const [before, after] = [turn(-1, 'Earlier'), turn(1, 'Later')]
      const page = h('div', { class: 'pf-cal-page' }) // `data-turn`: which way it was turned, for the style sheet
      const far = (day) => day < '1000-01-01' || day > '9999-12-31'

      /** Show `day`; `focus`: the keyboard goes onto it. */
      function go(day, focus) {
        if (far(day)) return
        const by = Math.sign(day.slice(0, 7).localeCompare(at.slice(0, 7)))
        at = day
        paint(by, focus)
      }
      function daysOf() {
        const grid = h('div', { class: 'pf-cal-grid', role: 'group', 'aria-label': name.textContent }, monthGrid(at, first()).map((day) => h('button', {
          type: 'button', class: 'pf-cal-day', test: test + '-day', id: day, tabindex: day === at ? '0' : '-1', disabled: far(day),
          'aria-label': longDay(day) + (day === today ? ', today' : ''), 'aria-current': day === today ? 'date' : null, 'aria-pressed': String(day === value), 'data-other': day.slice(0, 7) === at.slice(0, 7) ? null : 'true', onclick: () => choose(day),
        }, nthOf(day))))
        grid.addEventListener('keydown', (event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || !document.activeElement.dataset.id) return
          const on = document.activeElement.dataset.id
          const week = (weekdayOf(on) - first() + 7) % 7
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -week, End: 6 - week }[event.key]
          const by = { PageUp: -1, PageDown: 1 }[event.key]
          if (step === undefined && !by) return
          event.preventDefault()
          event.stopPropagation() // the popover would walk through all its buttons
          go(by ? monthPlus(on, by * (event.shiftKey ? 12 : 1)) : dayPlus(on, step), true)
        })
        const week = h('div', { class: 'pf-cal-week', 'aria-hidden': 'true' }, monthGrid(at, first()).slice(0, 7).map((day) => h('span', null, DAYS[weekdayOf(day)].slice(0, 2))))
        return [week, grid]
      }
      function monthsOf() {
        const grid = h('div', { class: 'pf-cal-months', role: 'group', 'aria-label': 'Months of ' + at.slice(0, 4) }, MONTHS.map((month, n) => {
          const day = monthPlus(at, n + 1 - Number(at.slice(5, 7)))
          return h('button', { type: 'button', class: 'pf-cal-day', test: test + '-month', id: day.slice(0, 7), tabindex: day === at ? '0' : '-1', 'aria-label': month + ' ' + at.slice(0, 4), 'aria-current': day.slice(0, 7) === today.slice(0, 7) ? 'date' : null, 'aria-pressed': String(!!value && day.slice(0, 7) === value.slice(0, 7)), onclick: () => {
            months = false
            go(day, true)
          } }, month.slice(0, 3))
        }))
        walk(grid, 3)
        return [grid]
      }
      function paint(by, focus) {
        name.textContent = months ? at.slice(0, 4) : monthOf(at) + ' ' + at.slice(0, 4)
        title.setAttribute('aria-expanded', String(months))
        before.setAttribute('aria-label', months ? 'Year before' : 'Month before')
        after.setAttribute('aria-label', months ? 'Year after' : 'Month after')
        for (const one of [before, after]) one.title = one.getAttribute('aria-label')
        page.setAttribute('data-turn', String(by))
        fill(page, h('div', { class: 'pf-cal-sheet' }, months ? monthsOf() : daysOf()))
        if (focus) page.querySelector('[tabindex="0"]').focus()
      }
      const chips = quick.map((one) => button(one.label, { class: 'pf-btn', test: test + '-quick', onclick: () => choose(dayPlus(today, one.days)) }))
      box.append(h('div', { class: 'pf-cal-head' }, before, title, after), page)
      if (chips.length || (clear && value)) box.append(h('div', { class: 'pf-cal-foot' }, chips, clear && value && button('No day', { class: 'pf-btn pf-quiet', test: test + '-clear', onclick: () => choose(null) })))
      paint(0, false)
    }, { test: test + '-calendar', role: 'dialog', align: 'end', focus: '.pf-cal-day[tabindex="0"]' })
  }
  return { icon: 'calendar', hint: 'Choose on a calendar', open }
}

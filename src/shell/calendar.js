// Choosing a day on a calendar (docs/PARTS.md, "Pieces"). Typing stays the first way into a field: `dayPick` is what a field
// takes as `pick` (pieces.js, forms.js), and it puts a button beside the words that opens the calendar. `monthPick` is the
// same for what nobody knows to the day: when a job began, or until when a card is valid.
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
export const dayPick = (ctx, { first = () => 0, quick = [] } = {}) => calendar(ctx, { first, quick, rough: false, near: () => null, from: '1000', to: '9999', hint: 'Choose on a calendar' })
/**
 * When something was, as well as somebody knows it: a month as YYYY-MM, only a year as YYYY, or a day as YYYY-MM-DD. It opens
 * on the months of a year, and one press on a month is enough. Behind the title are the years. `opts`:
 *   first()   as for dayPick
 *   near()    where an empty field opens: a value of one of the three kinds, such as when the thing began, or null for today
 *   from, to  the first and the last year, as text
 */
export const monthPick = (ctx, { first = () => 0, near = () => null, from = '1900', to = '2199' } = {}) => calendar(ctx, { first, quick: [], rough: true, near, from, to, hint: 'Choose a month' })

const ROUGH = /^\d{4}(-\d\d(-\d\d)?)?$/
const YEARS = 12 // in sight at once
/** `rough`: a month or a year will do. */
function calendar(ctx, { first, quick, rough, near, from, to, hint }) {
  const open = (anchor, { test, value: said, put, clear }) => {
    const today = dayAt(ctx.now())
    const value = said && ROUGH.test(said) ? said : null // a field may hold something that is no day, such as "now"
    const start = value || near()
    // the day the keyboard is on, and with it the month in sight. Of a year alone it is the first month
    let at = start && ROUGH.test(start) ? dayPlus(start + '-01-01'.slice(start.length - 4), 0) : today
    let exact = !rough || (value !== null && value.length === 10) // a day is asked for, not a month
    let view = exact ? 'days' : 'months'
    let drawn = '' // the view in sight
    ctx.layers.open(anchor, (box, close) => {
      box.classList.add('pf-cal')
      const choose = (day) => {
        close(true)
        put(day)
      }
      const name = h('span', { 'aria-live': 'polite' })
      const title = h('button', { type: 'button', class: 'pf-btn pf-quiet pf-cal-title', test: test + '-title', onclick: () => {
        view = view === 'days' ? 'months' : rough && view === 'months' ? 'years' : exact ? 'days' : 'months'
        paint(0, true)
      } }, name, icon('down'))
      const turn = (by, word) => button('', { class: 'pf-icon-btn', test: test + (by < 0 ? '-before' : '-after'), icon: by < 0 ? 'left' : 'right', label: word, onclick: () => go(monthPlus(at, by * { days: 1, months: 12, years: 12 * YEARS }[view]), false) })
      const [before, after] = [turn(-1, 'Earlier'), turn(1, 'Later')]
      const page = h('div', { class: 'pf-cal-page' }) // `data-turn`: which way it was turned, for the style sheet
      const far = (day) => day < from + '-01-01' || day > to + '-12-31'

      /** Show `day`; `focus`: the keyboard goes onto it. */
      function go(day, focus) {
        if (far(day)) {
          if (view !== 'years') return
          day = day < at ? from + '-01-01' : to + '-12-01' // the last page of years is not a whole one
        }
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
      /** A page of months or years: `cells` are { id, day, label, words, on, now, run }. */
      const cellsOf = (kind, label, cells) => {
        const grid = h('div', { class: 'pf-cal-months', role: 'group', 'aria-label': label }, cells.map((one) => h('button', {
          type: 'button', class: 'pf-cal-day', test: test + '-' + kind, id: one.id, tabindex: one.day === at ? '0' : '-1', disabled: far(one.day), 'aria-label': one.words, 'aria-current': one.now ? 'date' : null, 'aria-pressed': String(one.on), onclick: () => one.run(),
        }, one.label)))
        walk(grid, 3)
        return [grid]
      }
      const monthsOf = () => cellsOf('month', 'Months of ' + at.slice(0, 4), MONTHS.map((month, n) => {
        const day = monthPlus(at, n + 1 - Number(at.slice(5, 7)))
        const id = day.slice(0, 7)
        return { id, day, label: month.slice(0, 3), words: month + ' ' + at.slice(0, 4), now: id === today.slice(0, 7), on: !!value && id === value.slice(0, 7), run() {
          if (!exact) return choose(id)
          view = 'days'
          go(day, true)
        } }
      }))
      const firstYear = () => Number(at.slice(0, 4)) - (Number(at.slice(0, 4)) % YEARS)
      const yearsOf = () => cellsOf('year', 'Years', Array.from({ length: YEARS }, (_, n) => {
        const day = monthPlus(at, 12 * (firstYear() + n - Number(at.slice(0, 4))))
        const id = day.slice(0, 4)
        return { id, day, label: id, words: id, now: id === today.slice(0, 4), on: !!value && id === value.slice(0, 4), run() {
          view = 'months'
          go(day, true)
        } }
      }))
      const year = rough && button('', { class: 'pf-btn', test: test + '-only-year', onclick: () => choose(at.slice(0, 4)) })
      const day = rough && button('With a day', { class: 'pf-btn', test: test + '-exact', onclick: () => {
        exact = !exact
        view = exact ? 'days' : 'months'
        paint(0, false)
      } })
      function paint(by, focus) {
        name.textContent = { days: monthOf(at) + ' ' + at.slice(0, 4), months: at.slice(0, 4), years: firstYear() + ' \u2013 ' + (firstYear() + YEARS - 1) }[view]
        title.setAttribute('aria-expanded', String(view !== (exact ? 'days' : 'months')))
        const what = { days: 'Month', months: 'Year', years: YEARS + ' years' }[view]
        before.setAttribute('aria-label', what + ' before')
        after.setAttribute('aria-label', what + ' after')
        for (const one of [before, after]) one.title = one.getAttribute('aria-label')
        page.setAttribute('data-turn', String(by))
        fill(page, h('div', { class: 'pf-cal-sheet' }, { days: daysOf, months: monthsOf, years: yearsOf }[view]()))
        if (rough) {
          year.textContent = 'Only ' + at.slice(0, 4)
          year.hidden = view === 'years'
          year.setAttribute('aria-pressed', String(value === at.slice(0, 4)))
          day.setAttribute('aria-pressed', String(exact))
        }
        if (rough && drawn && drawn !== view) ctx.layers.place() // the days are higher than the months
        drawn = view
        if (focus) page.querySelector('[tabindex="0"]').focus()
      }
      const chips = quick.map((one) => button(one.label, { class: 'pf-btn', test: test + '-quick', onclick: () => choose(dayPlus(today, one.days)) }))
      box.append(h('div', { class: 'pf-cal-head' }, before, title, after), page)
      if (rough || chips.length || (clear && value)) box.append(h('div', { class: 'pf-cal-foot' }, year, day, chips, clear && value && button(rough ? 'No date' : 'No day', { class: 'pf-btn pf-quiet', test: test + '-clear', onclick: () => choose(null) })))
      paint(0, false)
    }, { test: test + '-calendar', role: 'dialog', align: 'end', focus: '.pf-cal-day[tabindex="0"]' })
  }
  return { icon: 'calendar', hint, open }
}

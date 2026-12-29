// Choosing a time of the day, or a stretch of it, on the hours and minutes (docs/PARTS.md, "Pieces"). `momentPick` and
// `stretchPick` are what a field takes as `pick`, as dayPick of calendar.js is for a day.
import { longDay, walk } from './calendar.js'
import { dayAt, dayPlus } from './dates.js'
import { button, h } from './dom.js'

const DAY = 1440
const two = (n) => String(n).padStart(2, '0')
/** Minutes after midnight as "09:05", and a length as "1:30". */
export const clockWords = (minute) => two(Math.floor(minute / 60)) + ':' + two(minute % 60)
const lengthWords = (minutes) => Math.floor(minutes / 60) + ':' + two(minutes % 60)
/** The time of day at `ms` on this device, in minutes after midnight. */
const minuteAt = (ms) => new Date(ms).getHours() * 60 + new Date(ms).getMinutes()
/** When a clock on the wall shows `minute` on `day`. */
const msOf = (day, minute) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d, Math.floor(minute / 60), minute % 60).getTime()
}

/**
 * The hours, the minutes in steps of five, and a minute more or less. `opts`:
 *   test
 *   get()          the time shown, in minutes after midnight
 *   range()        [first, last] minute that can be chosen
 *   set(minute, what)  somebody chose; `what`: 'hour', 'minute' or 'step'
 * → { el, paint() }
 */
function face({ test, get, range, set }) {
  const shown = h('span', { class: 'pf-clock-time', test: test + '-time', 'aria-live': 'polite' })
  const step = (by, word) => button('', { class: 'pf-icon-btn', test: test + (by < 0 ? '-less' : '-later'), icon: by < 0 ? 'minus' : 'plus', label: word, onclick: () => set(get() + by, 'step') })
  const [less, later] = [step(-1, 'One minute earlier'), step(1, 'One minute later')]
  const cells = (many, each, what) => Array.from({ length: many }, (_, n) => h('button', { type: 'button', class: 'pf-cal-day', test: test + '-' + what, id: String(n * each), onclick: () => {
    const [first, last] = range()
    const next = what === 'hour' ? n * 60 + (get() % 60) : Math.floor(get() / 60) * 60 + n * each
    set(Math.max(first, Math.min(last, next)), what) // an hour that is only partly there takes the minute that is
  } }, what === 'hour' ? String(n) : two(n * each)))
  const [hours, minutes] = [cells(24, 1, 'hour'), cells(12, 5, 'minute')]
  const grid = (label, all) => {
    const el = h('div', { class: 'pf-clock-grid', role: 'group', 'aria-label': label }, all)
    walk(el, 6)
    return h('div', null, h('div', { class: 'pf-clock-label', 'aria-hidden': 'true' }, label), el)
  }
  const mark = (all, at, fits) => {
    const open = all.filter((el, n) => fits(n))
    const way = all[at] && fits(at) ? all[at] : open[0]
    all.forEach((el, n) => {
      el.disabled = !fits(n)
      el.setAttribute('aria-pressed', String(n === at))
      el.tabIndex = el === way ? 0 : -1
    })
  }
  return {
    el: h('div', { class: 'pf-clock' }, h('div', { class: 'pf-clock-read' }, less, shown, later), grid('Hour', hours), grid('Minute', minutes)),
    paint() {
      const [now, [first, last]] = [get(), range()]
      const hour = Math.floor(now / 60)
      if (shown.textContent !== clockWords(now)) shown.textContent = clockWords(now)
      less.disabled = now <= first
      later.disabled = now >= last
      mark(hours, hour, (n) => n * 60 + 59 >= first && n * 60 <= last)
      mark(minutes, (now % 60) / 5, (n) => hour * 60 + n * 5 >= first && hour * 60 + n * 5 <= last)
      for (const el of hours) el.setAttribute('aria-label', el.dataset.id + " o'clock")
      for (const el of minutes) el.setAttribute('aria-label', clockWords(hour * 60 + Number(el.dataset.id)))
    },
  }
}

/** What the keyboard was on may be out of reach now: it goes to the button that ends the choosing. */
const keepFocus = (box, go) => {
  if (!box.contains(document.activeElement) || document.activeElement.disabled) go.focus()
}

/** A moment that has passed, as an instant (ISO). `since`: it lies after that (milliseconds). */
export function momentPick(ctx, { since = null } = {}) {
  const open = (anchor, { test, value, put, clear }) => {
    const minute = 60000
    const last = Math.floor(ctx.now() / minute) * minute
    const first = since === null ? null : Math.min(last, Math.ceil(since / minute) * minute)
    const fit = (ms) => Math.max(first === null ? -Infinity : first, Math.min(last, ms))
    let at = fit(value ? Date.parse(value) : first === null ? last : first + 60 * minute)
    const today = dayAt(last)
    ctx.layers.open(anchor, (box, close) => {
      box.classList.add('pf-cal')
      const choose = (ms) => {
        close(true)
        put(ms === null ? null : new Date(ms).toISOString())
      }
      const move = (ms) => {
        at = fit(ms)
        paint()
      }
      const name = h('span', { class: 'pf-cal-title', test: test + '-day', 'aria-live': 'polite' })
      const turn = (by, word) => button('', { class: 'pf-icon-btn', test: test + (by < 0 ? '-before' : '-after'), icon: by < 0 ? 'left' : 'right', label: word, onclick: () => move(msOf(dayPlus(dayAt(at), by), minuteAt(at))) })
      const [before, after] = [turn(-1, 'Day before'), turn(1, 'Day after')]
      const clock = face({
        test, get: () => minuteAt(at), set: (next) => move(msOf(dayAt(at), next)),
        range: () => [first !== null && dayAt(at) === dayAt(first) ? minuteAt(first) : 0, dayAt(at) === today ? minuteAt(last) : DAY - 1],
      })
      const go = button('', { class: 'pf-btn pf-primary', test: test + '-set', onclick: () => choose(at) })
      const likely = first === null ? [['Now', 0], ['15 min ago', 15], ['30 min ago', 30], ['1 hour ago', 60]].map(([label, n]) => [label, last - n * minute])
        : [1, 2, 4, 8].map((n) => ['After ' + n + (n === 1 ? ' hour' : ' hours'), first + n * 60 * minute]).filter((one) => one[1] <= last)
      const chips = likely.map(([label, ms]) => button(label, { class: 'pf-btn', test: test + '-quick', onclick: () => choose(ms) }))
      function paint() {
        const day = dayAt(at)
        name.textContent = day === today ? 'Today' : day === dayPlus(today, -1) ? 'Yesterday' : longDay(day).replace(/^(...)\w*, (...)\w* /, '$1, $2 ')
        before.disabled = first !== null && day === dayAt(first)
        after.disabled = day === today
        clock.paint()
        go.textContent = 'Set ' + clockWords(minuteAt(at))
        keepFocus(box, go)
      }
      box.append(h('div', { class: 'pf-cal-head' }, before, name, after), chips.length ? h('div', { class: 'pf-cal-foot pf-clock-likely' }, chips) : '', clock.el, h('div', { class: 'pf-cal-end' }, clear && value && button('No time', { class: 'pf-btn pf-quiet', test: test + '-clear', onclick: () => choose(null) }) || '', go))
      paint()
    }, { test: test + '-clock', role: 'dialog', align: 'end', focus: '[data-test="' + test + '-hour"][tabindex="0"]' })
  }
  return { icon: 'clock', hint: 'Choose the time', open }
}

/**
 * How long, or from when to when. The value is the text of the field, as somebody would type it: "1:30", "9:00-10:30".
 *   read(text), show(value)  those of the field: they say what can be chosen, and in which words
 *   stretch(value)           what the field holds: { from, till } in minutes after midnight, { minutes }, or null
 *   lengths                  the ones chosen most, in minutes
 */
export function stretchPick(ctx, { read, show, stretch, lengths = [15, 30, 45, 60, 90, 120, 180, 240] }) {
  const open = (anchor, { test, value, put, clear }) => {
    const had = (value && stretch(value)) || {}
    const now = Math.floor(minuteAt(ctx.now()) / 5) * 5
    const long = had.minutes > 0 && had.minutes < DAY / 2 ? had.minutes : 60
    const ends = had.from === undefined ? (now >= long ? { from: now - long, till: now } : { from: 540, till: 540 + long }) : { from: had.from, till: had.till }
    let which = 'from'
    ctx.layers.open(anchor, (box, close) => {
      box.classList.add('pf-cal')
      const choose = (text) => {
        close(true)
        put(text)
      }
      const text = () => clockWords(ends.from) + '-' + clockWords(ends.till)
      const tab = (id) => h('button', { type: 'button', class: 'pf-seg-btn', test: test + '-' + id, 'aria-pressed': 'false', onclick: () => {
        which = id
        paint()
      } })
      const tabs = { from: tab('from'), till: tab('till') }
      const clock = face({ test, get: () => ends[which], range: () => [0, DAY - 1], set(minute, what) {
        const length = (ends.till - ends.from + DAY) % DAY
        ends[which] = minute
        if (which === 'from') {
          ends.till = (minute + length) % DAY // the end goes along
          if (what === 'minute') which = 'till' // the beginning is said: now the end
        }
        paint()
      } })
      const wrong = h('p', { class: 'pf-field-wrong pf-clock-wrong', test: test + '-wrong', role: 'alert' })
      const go = button('', { class: 'pf-btn pf-primary', test: test + '-set', onclick: () => choose(text()) })
      const chips = lengths.map((n) => button(n < 60 ? n + ' min' : lengthWords(n) + ' h', { class: 'pf-btn', test: test + '-quick', 'aria-pressed': String(had.minutes === n), onclick: () => choose(lengthWords(n)) }))
      function paint() {
        for (const id of ['from', 'till']) {
          tabs[id].textContent = (id === 'from' ? 'From ' : 'To ') + clockWords(ends[id])
          tabs[id].setAttribute('aria-pressed', String(id === which))
        }
        clock.paint()
        const got = read(text())
        wrong.textContent = got.problem || ''
        wrong.hidden = !got.problem
        go.disabled = !!got.problem
        go.textContent = got.problem ? 'Set' : 'Set ' + show(got.value)
        keepFocus(box, tabs[which])
      }
      box.append(h('div', { class: 'pf-cal-foot pf-clock-lengths' }, chips), h('div', { class: 'pf-seg pf-clock-ends', role: 'group', 'aria-label': 'Or from when to when' }, tabs.from, tabs.till), clock.el, wrong, h('div', { class: 'pf-cal-end' }, clear && value ? button('No time', { class: 'pf-btn pf-quiet', test: test + '-clear', onclick: () => choose(null) }) : '', go))
      paint()
    }, { test: test + '-clock', role: 'dialog', align: 'end', focus: '[data-test="' + test + '-quick"]' })
  }
  return { icon: 'clock', hint: 'Choose how long, or from when to when', open }
}

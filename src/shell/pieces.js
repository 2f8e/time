// What the pages of an app are put together from (docs/PARTS.md, "Pieces"): a state, an empty place, a notice, and
// fields that change a record in place. Lists, record pages, windows with fields and the picker have files of their own.
import { withPick } from './calendar.js'
import { button, fill, h, icon, tint } from './dom.js'

export const TONES = Object.freeze(['plain', 'info', 'good', 'warn', 'bad'])

/** A word on a colour. Never a colour alone: the word says it all. → { el, paint({ word, tone } or null) } */
export function stateMark(test = 'state') {
  const el = h('span', { class: 'pf-state', test, hidden: true })
  return {
    el,
    paint(state) {
      el.hidden = !state
      if (!state) return
      if (el.textContent !== state.word) el.textContent = state.word
      el.setAttribute('data-tone', TONES.includes(state.tone) ? state.tone : 'plain')
    },
  }
}

/** Two letters for a name: of its first two words, or the first two of its only one. */
export function initials(name) {
  const words = String(name || '').match(/[\p{L}\p{N}]+/gu) || []
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => Array.from(word)[0]) : Array.from(words[0] || '').slice(0, 2)
  return letters.join('').toLocaleUpperCase()
}
/** The letters of something on its colour. Its name stands beside it, so it is not read out. `size`: 'small', 'large' or none. → { el, paint({ text, colour } or null) } */
export function tile(size) {
  const el = h('span', { class: 'pf-tile', 'data-size': size, 'aria-hidden': 'true', hidden: true })
  return {
    el,
    paint(mark) {
      el.hidden = !mark
      if (!mark) return
      if (el.textContent !== mark.text) el.textContent = mark.text
      tint(el, 'ink', mark.colour)
    },
  }
}

/** A place with nothing in it says what belongs there, and has the button that begins it. */
export function emptyBox({ title, text, actions = [], glyph }) {
  return h(
    'div',
    { class: 'pf-none', test: 'none' },
    glyph && h('span', { class: 'pf-empty-mark' }, icon(glyph)),
    title && h('h2', null, title),
    text && h('p', null, text),
    actions.length > 0 && h('div', { class: 'pf-none-actions' }, actions.map((one, i) => button(one.label, { class: 'pf-btn' + (i === 0 ? ' pf-primary' : ''), test: one.test, icon: one.icon, onclick: () => one.run() }))),
  )
}

/** Something is not right, or good to know, with the buttons that put it right. → { el, paint({ text, tone, actions }) } */
export function notice(test = 'notice') {
  const text = h('p')
  const box = h('div', { class: 'pf-notice-actions' })
  const el = h('div', { class: 'pf-notice', test, role: 'status', hidden: true }, text, box)
  let drawn = ''
  let runs = [] // what the buttons do now
  return {
    el,
    paint(what) {
      el.hidden = !what
      if (!what) return void (drawn = '')
      el.setAttribute('data-tone', TONES.includes(what.tone) ? what.tone : 'plain')
      if (text.textContent !== what.text) text.textContent = what.text
      const actions = what.actions || []
      runs = actions.map((one) => one.run)
      const key = actions.map((one) => one.test + ' ' + one.label + (one.quiet ? '-' : '')).join('|')
      if (key === drawn) return // the buttons stay, and with them the focus
      drawn = key
      fill(box, actions.map((one, i) => button(one.label, { class: 'pf-btn' + (one.quiet ? '' : ' pf-primary'), test: one.test, icon: one.icon, onclick: () => runs[i]() })))
    },
  }
}
/** Make a text area as high as its text. */
export function grow(el) {
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 2 + 'px'
}
// How wide each text area was when its height was worked out: it is again once it is on the page, and when that changes
const widths = new WeakMap()
const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver((all) => {
  for (const { target } of all) {
    if (!target.offsetWidth || widths.get(target) === target.offsetWidth) continue
    widths.set(target, target.offsetWidth)
    grow(target)
  }
}) : null
/** Keep a text area as high as its text, from the moment it is shown and at every width. */
export function keepGrown(el) {
  if (sizes) sizes.observe(el)
  return el
}

/**
 * A field that shows a field of a record and changes it in place: there is no "Save", Undo takes it back.
 * `opts`:
 *   id()        the id of the record, asked at every use
 *   field       the name of its field
 *   label       what stands above it. `quiet: true` leaves it to screen readers
 *   oneLine     with `long`: a name that may be long. It is shown whole, and Enter leaves it
 *   test, placeholder, long (a text of several lines), what (for Undo: "Edit <what>", default the label)
 *   keep        the field cannot be empty: emptied, it goes back to what it was
 *   read, show  for what is typed one way and kept another (an amount, a day, a length). read(text) →
 *               { value } or { problem: 'words' }; show(value) → text. What was understood is shown while somebody types,
 *               and it is kept when the field is left or Enter is pressed. Plain text is kept while it is typed
 *   said        with read: what is said while somebody types, when that is more than show() gives
 *   value, save  for what is worked out from several fields: value(rec) → what is shown, save(value) keeps it, as one
 *               step of undo with a label. `field` then only names it
 *   type, mode  the type and inputmode of the input
 *   pick        with read: a button in the field that opens something to choose from, such as dayPick (calendar.js),
 *               momentPick or stretchPick (clockpick.js). What is chosen is kept at once
 * → { el, input, paint() }
 */
export function recordField(ctx, opts) {
  const { store } = ctx
  const smart = !!opts.read
  const say = h('span', { class: 'pf-field-say', test: opts.test + '-say', 'aria-live': 'polite', hidden: true })
  const input = opts.long
    ? keepGrown(h('textarea', { class: 'pf-input', test: opts.test, rows: opts.oneLine ? '1' : '2', placeholder: opts.placeholder, 'aria-label': opts.quiet ? opts.label : null }))
    : h('input', { class: 'pf-input', test: opts.test, type: opts.type || 'text', inputmode: opts.mode, placeholder: opts.placeholder, autocomplete: 'off', 'aria-label': opts.quiet ? opts.label : null })
  const chooser = opts.pick && withPick(input, opts.pick, { test: opts.test, label: opts.label, clear: !opts.keep, value: () => value(), put: (next) => {
    typing = false // it takes the place of what was typed
    if (!(opts.keep && next === null)) put(next)
    tell('')
    paint()
  } })
  const control = chooser ? chooser.el : input
  const el = opts.quiet ? h('div', { class: 'pf-field' }, control, say) : h('label', { class: 'pf-field' }, h('span', { class: 'pf-field-label' }, opts.label), control, say)
  const label = 'Edit ' + (opts.what || opts.label.toLowerCase())
  let typing = false // what stands in it is somebody's and not the record's

  const rec = () => store.get(opts.id())
  const value = () => (!rec() ? null : opts.value ? opts.value(rec()) : store.value(rec(), opts.field))
  const text = () => {
    const now = value()
    return now === null || now === undefined ? '' : smart ? opts.show(now) : String(now)
  }
  function tell(words, bad) {
    say.hidden = !words
    say.textContent = words || ''
    if (bad) input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
  }
  function put(next, coalesce) {
    if (!rec() || ctx.frozen()) return
    const now = value()
    if ((now === undefined ? null : now) === next) return
    if (opts.save) return void ctx.act(label, () => opts.save(next))
    ctx.act(label, () => store.tx(label, (t) => t.update(opts.id(), { [opts.field]: next }), coalesce ? { coalesce: opts.field + ':' + opts.id() } : undefined))
  }
  /** What is typed, understood: { value } or { problem }. */
  const understood = () => (input.value.trim() === '' ? { value: null } : opts.read(input.value))
  /** The field is left, or Enter was pressed: keep what is in it. */
  function settle() {
    if (!typing) return
    if (smart) {
      const got = understood()
      if (got.problem) return tell(got.problem, true) // it stays as it was typed, and says why it was not kept
      typing = false
      if (!(opts.keep && got.value === null)) put(got.value)
    } else typing = false
    tell('')
    paint()
  }
  input.addEventListener('input', () => {
    typing = true
    if (opts.oneLine && /[\r\n]/.test(input.value)) input.value = input.value.replace(/\s*[\r\n]+\s*/g, ' ')
    if (opts.long) grow(input)
    if (!smart) {
      const now = input.value.trim() === '' ? null : opts.long && !opts.oneLine ? input.value : input.value.trim()
      if (now !== null || !opts.keep) put(now, true)
      return
    }
    const got = understood()
    const shown = got.problem || got.value === null ? '' : (opts.said || opts.show)(got.value)
    tell(shown && shown !== input.value.trim() ? '= ' + shown : '')
  })
  input.addEventListener('blur', settle)
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    if (event.key === 'Enter' && (!opts.long || opts.oneLine)) {
      event.preventDefault()
      settle()
      if (opts.oneLine) input.blur()
    } else if (event.key === 'Escape' && smart && typing) {
      typing = false
      tell('')
      paint()
    }
  })

  function paint() {
    input.readOnly = ctx.frozen()
    if (chooser) chooser.paint(ctx.frozen())
    if (typing) return // never under somebody's typing
    const now = text()
    if (input.value !== now) input.value = now
    if (opts.long && input.isConnected) grow(input)
  }
  return { el, input, paint }
}

/** A tick box for a field that is true or false, saved at once. → { el, paint() } */
export function recordCheck(ctx, { id, field, label, test, what }) {
  const { store } = ctx
  const input = h('input', { type: 'checkbox', test, onchange: () => {
    const name = 'Edit ' + (what || label.toLowerCase())
    const on = input.checked
    ctx.act(name, () => store.tx(name, (t) => t.update(id(), { [field]: on })))
  } })
  return {
    el: h('label', { class: 'pf-check' }, input, h('span', null, label)),
    paint() {
      const rec = store.get(id())
      input.checked = !!rec && store.value(rec, field) === true
      input.disabled = ctx.frozen()
    },
  }
}

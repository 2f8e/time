// Choosing one of many by typing (docs/PARTS.md, "Pieces"): a field with a list below it. What is not there yet can be
// made on the spot, so nobody has to leave what they are doing to add a client first.
import { fill, h } from './dom.js'
import { plain, rank, wordsOf } from './finder.js'

const SHOWN = 30
let count = 0 // for the ids that tie the list to its field

/**
 * `opts`:
 *   test, label, placeholder
 *   options()     what there is to choose from, the likeliest first: [{ id, label, line }]
 *   create(text)  optional: the words of the row that makes a new one, "Create “Smith”". Without it only what is there
 *                 can be chosen
 *   none          optional: the words of a row that chooses nothing, "No project"
 *   value         { id, label }, { create: 'Smith' } or null
 *   onPick(value) somebody has chosen
 *   open          show the list at once (in a menu); else when the field has the focus
 * → { el, input, value(), set(value), focus() }
 */
export function createPicker(ctx, opts) {
  const base = 'pf-pick-' + ++count
  const list = h('div', { class: 'pf-pick-list', test: opts.test + '-list', role: 'listbox', 'aria-label': opts.label, hidden: true })
  list.id = base
  const said = h('span', { class: 'pf-field-say', test: opts.test + '-say', 'aria-live': 'polite', hidden: true })
  const input = h('input', { class: 'pf-input', test: opts.test, type: 'text', role: 'combobox', 'aria-label': opts.label, 'aria-autocomplete': 'list', 'aria-expanded': 'false', placeholder: opts.placeholder, autocomplete: 'off', spellcheck: 'false' })
  input.setAttribute('aria-controls', base)
  const el = h('div', { class: 'pf-pick' }, input, said, list)
  let value = opts.value || null
  let rows = [] // what the list holds: { value, label, line, make }
  let at = -1
  let typed = false // the words in the field are a search
  let offEscape = null

  const nameOf = (one) => (one ? one.label || one.create || '' : '')
  function show() {
    const words = typed ? wordsOf(input.value) : []
    const all = opts.options()
    const found = words.length ? all.map((one) => ({ one, got: Math.max(rank(words, one.label) * 2, rank(words, one.line) && 1) })).filter((x) => x.got).sort((a, b) => b.got - a.got).map((x) => x.one) : all
    const text = input.value.trim()
    rows = found.slice(0, SHOWN).map((one) => ({ value: { id: one.id, label: one.label }, label: one.label, line: one.line || '' }))
    if (opts.none && !words.length) rows.unshift({ value: null, label: opts.none, line: '', quiet: true })
    if (opts.create && typed && text && !all.some((one) => plain(one.label) === plain(text))) rows.push({ value: { create: text }, label: opts.create(text), line: '', make: true })
    at = typed && rows.length ? 0 : -1
    fill(list, rows.map((row, i) => {
      const node = h('div', { class: 'pf-pick-row', test: opts.test + (row.make ? '-create' : '-option'), id: row.value && row.value.id, role: 'option', 'data-quiet': row.quiet ? 'true' : null, onpointerdown: (event) => event.preventDefault(), onclick: () => pick(i) }, h('span', null, row.label), row.line && h('span', { class: 'pf-pick-line' }, row.line))
      node.id = base + '-' + i
      return node
    }), found.length > SHOWN && h('div', { class: 'pf-pick-more' }, found.length - SHOWN + ' more: type to find them'), !rows.length && h('div', { class: 'pf-pick-more', test: opts.test + '-none' }, all.length ? 'Nothing has that name.' : opts.create ? 'Type a name.' : 'There is nothing to choose from yet.'))
    list.hidden = false
    input.setAttribute('aria-expanded', 'true')
    if (!offEscape && !opts.open) offEscape = ctx.layers.onEscape(hide)
    mark()
  }
  function mark() {
    Array.from(list.querySelectorAll('[role="option"]')).forEach((node, i) => {
      node.setAttribute('aria-selected', String(i === at))
      if (i === at) node.scrollIntoView({ block: 'nearest' })
    })
    if (at >= 0) input.setAttribute('aria-activedescendant', base + '-' + at)
    else input.removeAttribute('aria-activedescendant')
  }
  function hide() {
    if (offEscape) offEscape()
    offEscape = null
    if (opts.open) return
    list.hidden = true
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }
  function tell() {
    said.hidden = !(value && value.create)
    said.textContent = value && value.create ? 'New: it is added with the rest.' : ''
  }
  function set(next) {
    value = next || null
    typed = false
    input.value = nameOf(value)
    tell()
  }
  function pick(i) {
    set(rows[i].value)
    hide()
    if (opts.onPick) opts.onPick(value)
  }
  input.addEventListener('focus', () => {
    input.select()
    show()
  })
  input.addEventListener('click', () => {
    if (list.hidden) show()
  })
  input.addEventListener('input', () => {
    typed = true
    show()
  })
  /** Words that were left standing mean the one that is called that, or a new one of that name. */
  function take() {
    if (!typed || opts.open) return
    const text = input.value.trim()
    const same = opts.options().find((one) => plain(one.label) === plain(text))
    const next = !text ? null : same ? { id: same.id, label: same.label } : opts.create ? { create: text } : value
    set(next)
    if (opts.onPick) opts.onPick(value)
  }
  input.addEventListener('blur', () => {
    take()
    hide()
  })
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    if (event.key === 'Tab') take() // before the browser looks for the next field: this may bring one along
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation() // a menu would walk through its own rows
      if (list.hidden) return show()
      at = event.key === 'ArrowDown' ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0)
      mark()
    } else if (event.key === 'Enter' && !list.hidden && at >= 0) {
      event.preventDefault()
      event.stopPropagation()
      pick(at)
    }
  })
  set(value)
  if (opts.open) show()
  return { el, input, value: () => value, set, focus: () => input.focus() }
}

/**
 * A button that says what is chosen, and opens the list to change it. For a record on its own page: what is picked is
 * kept at once. `opts`: those of createPicker, and
 *   text()   what the button says
 *   always   it changes nothing, such as a filter: it works in a read-only workspace too
 * → { el, paint() }
 */
export function pickButton(ctx, opts) {
  const words = h('span')
  const el = h('button', { type: 'button', class: 'pf-pick-btn', test: opts.test, 'aria-haspopup': 'dialog', onclick: () => {
    ctx.layers.open(
      el,
      (box, close) => {
        box.classList.add('pf-pick-pop')
        const picker = createPicker(ctx, { ...opts, test: opts.test + '-find', open: true, value: null, onPick: (value) => {
          close(true)
          opts.onPick(value)
        } })
        box.append(picker.el)
      },
      { test: opts.test + '-menu', role: 'dialog', label: opts.label, focus: 'input' },
    )
  } }, h('span', { class: 'pf-field-label' }, opts.label), words)
  return {
    el,
    paint() {
      const text = opts.text()
      if (words.textContent !== text) words.textContent = text
      el.disabled = ctx.frozen() && !opts.always
    },
  }
}

// The windows of an app (docs/PARTS.md, "Pieces"): openForm for something new, openFields for a record that has no page
// of its own, openMessage to say something at length. What has a page is changed there (pieces.js). One field is enough to begin with: the rest is under "More" and can wait.
import { withPick } from './calendar.js'
import { button, fill, h } from './dom.js'
import { sheetFrame } from './filesheets.js'
import { createPicker } from './picker.js'
import { grow, keepGrown, recordField } from './pieces.js'

/**
 * `opts`:
 *   test, title, intro
 *   fields     [{ id, label, kind, value, … }]. Kinds:
 *                text (the usual one) and long, with `placeholder`, `type`, `mode`
 *                smart  read(text) → { value } or { problem }, show(value): it says what it understood while somebody types.
 *                       `pick`: a button in it that opens something to choose from (dayPick of calendar.js, momentPick and
 *                       stretchPick of clockpick.js). What is chosen is written into the field as show() writes it
 *                pick   the options of createPicker (picker.js). options(values) is told what the other fields hold;
 *                       `follows`: the id of a field; when that changes, what was picked here no longer holds
 *                choice options: [{ id, label }], one of a few, all in sight
 *                check  a tick box; `amount`: words at the end of its row
 *                own    something to look at between the fields: { el, paint(values) }. It holds no value
 *              `required`: the words that ask for it when it is missing. `more: true`: under "More"
 *              `when(values)`: only shown when that is so
 *   told(values)  optional: what will come of it, above the buttons, said anew whenever something is changed
 *   submit     the words of the button; submit(values) when they depend on what was chosen
 *   size       optional: 'wide', for a window that shows something beside its fields. The usual one is small
 *   run(values, close)  do it. What it returns is an address to go to, or nothing. When it throws, the window stays
 * → the sheet
 */
export function openForm(ctx, opts) {
  const made = []
  let busy = false
  const told = opts.told && h('p', { class: 'pf-form-told', test: opts.test + '-told', 'aria-live': 'polite' })
  const failed = h('p', { class: 'pf-form-failed', test: opts.test + '-failed', role: 'alert', hidden: true })

  function build(field) {
    const test = opts.test + '-' + field.id
    const wrong = h('span', { class: 'pf-field-wrong', test: test + '-wrong', role: 'alert', hidden: true })
    const one = { field, wrong, input: null, value: () => null, problem: () => '' }
    const frame = (control, extra) => h('label', { class: 'pf-field' }, h('span', { class: 'pf-field-label' }, field.label), control, extra, wrong)
    const kind = field.kind || 'text'
    if (kind === 'own') {
      one.el = field.el
      one.paint = field.paint
    } else if (kind === 'pick') {
      const picker = createPicker(ctx, { ...field, options: () => field.options(values()), test, onPick: () => refresh(one) })
      one.input = picker.input
      one.drop = () => picker.set(null)
      one.value = picker.value
      one.el = h('div', { class: 'pf-field' }, h('span', { class: 'pf-field-label', 'aria-hidden': 'true' }, field.label), picker.el, wrong)
    } else if (kind === 'choice') {
      let chosen = field.value
      const all = field.options.map((option) => h('button', { type: 'button', class: 'pf-seg-btn', test: test + '-' + option.id, role: 'radio', 'aria-checked': String(option.id === chosen), tabindex: option.id === chosen ? '0' : '-1', onclick: () => choose(option.id) }, option.label))
      const choose = (id) => {
        chosen = id
        all.forEach((el, i) => {
          el.setAttribute('aria-checked', String(field.options[i].id === id))
          el.tabIndex = field.options[i].id === id ? 0 : -1
        })
        refresh(one)
      }
      const group = h('div', { class: 'pf-seg', role: 'radiogroup', 'aria-label': field.label, onkeydown: (event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
        if (!step) return
        event.preventDefault()
        const next = (field.options.findIndex((option) => option.id === chosen) + step + all.length) % all.length
        choose(field.options[next].id)
        all[next].focus()
      } }, all)
      one.input = group
      one.value = () => chosen
      one.focus = () => (all.find((el) => el.tabIndex === 0) || all[0]).focus()
      one.el = h('div', { class: 'pf-field' }, h('span', { class: 'pf-field-label', 'aria-hidden': 'true' }, field.label), group, wrong)
    } else if (kind === 'check') {
      one.input = h('input', { type: 'checkbox', test, onchange: () => refresh(one) })
      one.input.checked = field.value === true
      one.value = () => one.input.checked
      one.el = h('div', { class: 'pf-field' }, h('label', { class: 'pf-check' }, one.input, h('span', null, field.label), field.amount && h('span', { class: 'pf-check-amount', test: test + '-amount' }, field.amount)), wrong)
    } else {
      const say = h('span', { class: 'pf-field-say', test: test + '-say', 'aria-live': 'polite', hidden: true })
      const first = field.value === null || field.value === undefined ? '' : kind === 'smart' ? field.show(field.value) : String(field.value)
      one.input = kind === 'long'
        ? h('textarea', { class: 'pf-input', test, rows: '3', placeholder: field.placeholder, oninput: () => {
          grow(one.input)
          refresh(one)
        } })
        : h('input', { class: 'pf-input', test, type: field.type || 'text', inputmode: field.mode, placeholder: field.placeholder, autocomplete: 'off', oninput: () => refresh(one) })
      one.input.value = first
      if (kind === 'long') keepGrown(one.input)
      const chooser = field.pick && withPick(one.input, field.pick, { test, label: field.label, clear: !field.required, value: () => one.value(), put: (value) => {
        one.input.value = value === null ? '' : field.show(value)
        refresh(one)
      } })
      one.el = frame(chooser ? chooser.el : one.input, say)
      if (kind === 'smart') {
        const got = () => (one.input.value.trim() === '' ? { value: null } : field.read(one.input.value))
        one.value = () => (got().problem ? null : got().value)
        one.problem = () => got().problem || ''
        one.say = () => {
          const now = got()
          const text = now.problem || now.value === null ? '' : field.show(now.value)
          say.hidden = !text || text === one.input.value.trim()
          say.textContent = '= ' + text
        }
      } else one.value = () => (one.input.value.trim() === '' ? null : kind === 'long' ? one.input.value.trimEnd() : one.input.value.trim())
    }
    made.push(one)
    return one
  }
  const values = () => Object.fromEntries(made.filter((one) => one.field.kind !== 'own').map((one) => [one.field.id, one.value()]))
  function tell(one, words) {
    one.wrong.hidden = !words
    one.wrong.textContent = words
    if (!one.input) return
    if (words) one.input.setAttribute('aria-invalid', 'true')
    else one.input.removeAttribute('aria-invalid')
  }
  function refresh(one) {
    if (one) tell(one, '')
    if (one && one.say) one.say()
    failed.hidden = true
    if (one) for (const each of made) if (each.field.follows === one.field.id) each.drop()
    const now = values()
    for (const each of made) if (each.field.when) each.el.hidden = !each.field.when(now)
    for (const each of made) if (each.paint) each.paint(now)
    if (typeof opts.submit === 'function' && go.textContent !== opts.submit(now)) go.textContent = opts.submit(now)
    if (told) {
      const words = opts.told(now) || ''
      if (told.textContent !== words) told.textContent = words
    }
  }

  const usual = opts.fields.filter((field) => !field.more).map(build)
  const later = opts.fields.filter((field) => field.more).map(build)
  const rest = h('div', { class: 'pf-form-rest', hidden: true }, later.map((one) => one.el))
  const more = later.length > 0 && button('More', { class: 'pf-btn pf-quiet pf-form-more', test: opts.test + '-more', icon: 'down', 'aria-expanded': 'false', onclick: () => unfold(true) })
  function unfold(focus) {
    rest.hidden = false
    more.hidden = true
    if (focus) (later[0].focus || (() => later[0].input.focus()))()
  }

  const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: opts.test + '-go' }, typeof opts.submit === 'function' ? '' : opts.submit)
  async function submit(close) {
    if (busy) return
    const now = values()
    let first = null
    for (const one of made) {
      const shown = !one.el.hidden
      const empty = now[one.field.id] === null || now[one.field.id] === undefined
      const words = !shown ? '' : one.problem() || (one.field.required && empty ? one.field.required : '')
      tell(one, words)
      if (words && !first) first = one
    }
    if (first) {
      if (later.includes(first) && rest.hidden) unfold(false)
      ;(first.focus || (() => first.input.focus()))()
      return
    }
    busy = true
    go.disabled = true
    let failure = null
    const path = await Promise.resolve().then(() => opts.run(now)).catch((err) => void (failure = err))
    busy = false
    go.disabled = false
    if (failure) {
      failed.hidden = false
      failed.textContent = 'That did not work: ' + (failure.message || String(failure))
      return
    }
    close()
    if (typeof path === 'string') ctx.go(path)
  }

  return ctx.layers.sheet(
    (body, close) => {
      const form = h('form', { class: 'pf-form', test: opts.test + '-form', novalidate: true, onsubmit: (event) => {
        event.preventDefault()
        submit(close)
      } }, opts.intro && h('p', { class: 'pf-form-intro' }, opts.intro), usual.map((one) => one.el), more, rest, told, failed, h('div', { class: 'pf-form-foot' }, go, button('Cancel', { class: 'pf-btn pf-quiet', test: opts.test + '-cancel', onclick: () => close() })))
      fill(sheetFrame(body, close, opts.title), form)
      refresh(null)
    },
    { test: opts.test, label: opts.title, size: opts.size || 'small', focus: '.pf-form input, .pf-form textarea, .pf-form [role="radio"][tabindex="0"]' },
  )
}

/**
 * A window with the fields of one record that has no page of its own, changed where they stand and saved at once. It
 * closes when the record goes, whoever deleted it. `opts`:
 *   test, title
 *   size      optional: 'wide', for a window that shows something beside its fields. The usual one is small
 *   fields    those of recordField (pieces.js), without id, or anything that is { el, paint() } already
 *   actions   optional: [{ label, icon, test, run }], what else can be done with it. The window closes first. `always: true` in one
 *             that changes nothing: it is there in a read-only workspace too
 *   remove()  optional: delete the record, behind the button "Delete". It is one step of undo and offers it (sayUndo)
 * → the sheet
 */
export function openFields(ctx, id, opts) {
  const made = opts.fields.map((field) => (field.el ? field : recordField(ctx, { id: () => id, ...field })))
  let off = () => {}
  const sheet = ctx.layers.sheet(
    (body, close) => {
      const gone = opts.remove && !ctx.frozen() && button('Delete', { class: 'pf-btn pf-quiet', test: opts.test + '-delete', icon: 'trash', onclick: () => {
        close()
        ctx.act('Delete', opts.remove)
      } })
      const others = (opts.actions || []).filter((one) => one.always || !ctx.frozen()).map((one) => button(one.label, { class: 'pf-btn', test: one.test, icon: one.icon, onclick: () => {
        close()
        one.run()
      } }))
      fill(sheetFrame(body, close, opts.title), h('div', { class: 'pf-stack' }, made.map((one) => one.el)), others.length > 0 && h('div', { class: 'pf-form-foot pf-form-others' }, others), h('div', { class: 'pf-form-foot pf-form-ends' }, button('Close', { class: 'pf-btn pf-primary', test: opts.test + '-close', onclick: () => close() }), gone))
    },
    { test: opts.test, label: opts.title, size: opts.size || 'small', focus: 'textarea, input', onClose: () => off() },
  )
  const paint = () => (ctx.store.get(id) ? made.forEach((one) => one.paint()) : sheet.close())
  off = ctx.planfile.on('change', paint)
  paint()
  return sheet
}

/**
 * A window that says something at some length: `text`, then `points` one below the other, and `action` { label, icon,
 * test, run }, optional, beside "Close". For what is short there is a toast. → the sheet
 */
export function openMessage(ctx, { test, title, text, points = [], action }) {
  return ctx.layers.sheet(
    (body, close) => {
      const go = action && button(action.label, { class: 'pf-btn pf-primary', test: action.test, icon: action.icon, onclick: () => {
        close()
        action.run()
      } })
      fill(sheetFrame(body, close, title), h('p', { class: 'pf-fs-text' }, text), points.length > 0 && h('ul', { class: 'pf-fs-lines', test: test + '-points' }, points.map((point) => h('li', null, point))), h('div', { class: 'pf-fs-actions' }, go, button('Close', { class: 'pf-btn', test: test + '-close', onclick: () => close() })))
    },
    { test, label: title, size: 'small' },
  )
}

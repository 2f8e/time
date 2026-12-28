// Shortcuts: one table for the keys and for the sheet that lists them ("?"). An app adds its own rows to `ctx.keys`:
//
//   { id, group, text, keys, run, can }   `keys`: names as nameOf() gives them ('s', 'Shift+a', '/', 'Ctrl+Enter');
//                                         run(name) acts, and a row without it is only listed (its key is handled
//                                         where it belongs); can(), optional: whether it means anything right now
//
// The table is read afresh at every press and whenever the sheet is drawn, so a key that does nothing now is neither
// taken nor listed. Keys rest while somebody types and while a menu or a dialog is open. A shortcut of one character
// can be switched off, for who dictates text or presses keys by accident (WCAG 2.1.4). Where two rows ask for one key the
// first has it: a page puts its rows in front (unshift), with can() for as long as it is on show.
import { button, fill, h, isTextField } from './dom.js'

const CAPS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' }
const CAP_NAMES = { ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', Escape: 'Escape' }

/**
 * The name a key press goes by in the table: 'ArrowUp', 'Shift+ArrowUp', 'Space', 'e', 'Shift+e', '?', 'Ctrl+a'.
 * Letters and symbols are taken from what the key types (`event.key`), not from where it sits, so "?" and "/" are
 * found wherever a layout keeps them. A symbol may need Shift to be typed and is named without it; a letter is named
 * in lower case, and with Shift held it is another key, 'Shift+e' (Caps Lock is fine). Ctrl, or Cmd, goes in front.
 */
function nameOf(event) {
  let key = event.key
  const graph = !!event.getModifierState && event.getModifierState('AltGraph') // AltGr reports as Ctrl+Alt on Windows
  const ctrl = (event.ctrlKey || event.metaKey) && !graph ? 'Ctrl+' : ''
  const shift = event.shiftKey ? 'Shift+' : ''
  if (key === ' ') return ctrl + shift + 'Space'
  if (key.length !== 1) return ctrl + shift + key
  // A layout that has no Latin letters (Cyrillic, Greek, Hebrew, …) can type none of the letter shortcuts: there a
  // letter key counts by its place, as the letter a Latin layout has on it. Not with AltGr, which types something else.
  if (key > '\u007f' && /^Key[A-Z]$/.test(event.code || '') && !graph) key = event.code.slice(3)
  const low = key.toLowerCase()
  return ctrl + (low === key.toUpperCase() ? '' : shift) + low
}

/** A name in its parts, for the key caps: 'Ctrl+Shift+z' is Ctrl, Shift, z; the key "+" is itself. */
const capsOf = (name) => name.split(/\+(?=.)/)

/** A key that types a character: what the switch turns off. */
const isSingle = (name) => name.length === 1 || (name.startsWith('Shift+') && name.length === 7)

/** The rows that mean anything now, each with the keys that no row before it has. One that has none left is not there. */
export function tableOf(rows) {
  const taken = new Set()
  return rows
    .filter((row) => !row.can || row.can())
    .map((row) => ({ ...row, keys: row.keys.filter((name) => !taken.has(name) && !!taken.add(name)) }))
    .filter((row) => row.keys.length > 0)
}

export function mountKeys(ctx) {
  const { layers, planfile, state } = ctx
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || '')
  const singleOn = () => state.get('singleKeys') !== false
  let sheet = null // the shortcuts sheet while it is open: { list, single, state }

  const writes = () => !ctx.frozen()
  const OWN = [
    { id: 'undo', group: 'This app', text: 'Undo', keys: ['Ctrl+z'], can: writes },
    { id: 'redo', group: 'This app', text: 'Redo', keys: ['Ctrl+Shift+z', 'Ctrl+y'], can: writes },
    { id: 'save', group: 'This app', text: 'Save now', keys: ['Ctrl+s'], can: () => /^(linked|error)$/.test(planfile.file.status.state) },
    { id: 'shortcuts', group: 'This app', text: 'Show this list', keys: ['?'], run: openShortcuts },
  ]
  const rows = () => tableOf([...ctx.keys, ...OWN])

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || typeof event.key !== 'string' || event.isComposing || event.repeat || event.altKey) return
    if (layers.isOpen() || layers.modalOpen() || isTextField(event.target) || (event.target.matches && event.target.matches('select'))) return
    if (ctx.root.querySelector('.pf-screen').hidden) return // the diagnostics have the page
    const name = nameOf(event)
    if (isSingle(name) && !singleOn()) return
    const row = rows().find((one) => one.keys.includes(name))
    if (!row || !row.run) return // (a row without `run` is only listed: its key is handled where it belongs)
    event.preventDefault()
    row.run(name)
  })

  const capText = (part) => (part === 'Ctrl' && mac ? '\u2318' : CAPS[part] || (part.length === 1 ? part.toUpperCase() : part))
  const cap = (part) => h('kbd', { class: 'pf-kbd', title: CAP_NAMES[part] }, capText(part))

  function paint() {
    if (!sheet) return
    const on = singleOn()
    sheet.single.setAttribute('aria-checked', String(on))
    sheet.state.textContent = on ? 'On' : 'Off'
    const all = rows()
    fill(
      sheet.list,
      Array.from(new Set(all.map((row) => row.group)), (group) =>
        h('section', { class: 'pf-keys-group', test: 'shortcut-group' }, h('h3', null, group), h('dl', null, all.filter((row) => row.group === group).map((row) =>
          h('div', { class: 'pf-keys-row', test: 'shortcut-row', 'data-key': row.id }, h('dt', null, row.text), h('dd', null, row.keys.map((name) => h('span', { class: 'pf-keys-combo', 'data-off': !on && isSingle(name) ? 'true' : null }, capsOf(name).map(cap), !on && isSingle(name) && h('span', { class: 'pf-keys-off' }, 'off')))))))),
      ),
    )
  }

  function openShortcuts() {
    if (sheet) return
    layers.sheet(
      (body, close) => {
        sheet = { list: h('div', { class: 'pf-keys-list' }), state: h('span', { class: 'pf-keys-state', 'aria-hidden': 'true' }) }
        sheet.single = button('Single-key shortcuts', { class: 'pf-btn pf-keys-switch', test: 'shortcuts-single', role: 'switch', 'aria-checked': 'true', onclick: () => state.set({ singleKeys: !singleOn() }) })
        sheet.single.append(sheet.state)
        body.classList.add('pf-keys')
        body.append(
          h('header', { class: 'pf-keys-head' }, h('h2', null, 'Keyboard shortcuts'), button('', { class: 'pf-icon-btn', test: 'shortcuts-close', icon: 'x', label: 'Close', onclick: close })),
          sheet.single,
          h('p', { class: 'pf-keys-note pf-keys-single-note' }, 'Shortcuts that are a single character can be turned off here.'),
          sheet.list,
          h('p', { class: 'pf-keys-note' }, 'Keys rest while you type and while a menu or a dialog is open.'),
        )
        paint()
      },
      {
        test: 'shortcuts',
        label: 'Keyboard shortcuts',
        size: 'small',
        focus: '[data-test="shortcuts-close"]',
        onClose: () => (sheet = null), // the sheet itself gives the focus back to what opened it
      },
    )
  }

  ctx.hooks.openShortcuts = openShortcuts
  ctx.onPaint(paint)
}

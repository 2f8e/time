// DOM helpers of the board (docs/PARTS.md rule 5): elements are built node by node and text goes in as text. There
// is no HTML string anywhere in the board, icons included.
import { PALETTE } from '../core/kinds.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Icon outlines on a 24 by 24 grid, drawn with a round 2 px stroke: one path each. */
const ICONS = {
  board: 'M4 4h6v16H4zM14 4h6v10h-6z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  play: 'M8 5l11 7-11 7z',
  stop: 'M7 7h10v10H7z',
  print: 'M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M7 14h10v6H7z',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2',
  text: 'M4 6h16M4 12h16M4 18h10',
  checks: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM8.5 12.5l2.5 2.5 4.5-5',
  x: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  down: 'M6 9l6 6 6-6',
  back: 'M19 12H5M12 19l-7-7 7-7',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5',
  saved: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 15l2 2 4-4',
  sync: 'M20 11a8 8 0 0 0-14.5-4M4 4v3.5h3.5M4 13a8 8 0 0 0 14.5 4M20 20v-3.5h-3.5',
  dot: 'M12 12h.01',
  warn: 'M12 4L2.5 20h19zM12 10v4M12 17h.01',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z',
  history: 'M4 5v5h5M4.5 10a8 8 0 1 1-.5 4M12 8v4l3 2',
  pulse: 'M3 12h4l3-8 4 16 3-8h4',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z',
  screen: 'M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 20h8M12 16v4',
  palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2.2-.6-1.5.3-2.8 1.9-2.8H18a3 3 0 0 0 3-3.2C20.7 7 16.8 3 12 3zM7.5 12h.01M9.5 7.8h.01M14.5 7.5h.01',
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  pen: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  chart: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6',
  mail: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3.5 7l8.5 6 8.5-6',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  users: 'M9 5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7zM2.5 19.5a6.5 6.5 0 0 1 13 0M16 5.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.3',
  wallet: 'M4 6h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 10h17M15 14.5h2',
  up: 'M6 15l6-6 6 6',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  tag: 'M3 11V4a1 1 0 0 1 1-1h7l10 10-8 8zM7.5 7.5h.01',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4',
  archive: 'M3 5h18v4H3zM5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4',
  restore: 'M4 5v5h5M4.5 10a8 8 0 1 1-.5 4',
  trash: 'M4 7h16M10 4h4a1 1 0 0 1 1 1v2H9V5a1 1 0 0 1 1-1zM6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M10 11v5M14 11v5',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM16 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3',
  move: 'M5 12h14M13 6l6 6-6 6',
  filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16 16l4.5 4.5',
  sort: 'M7 4v16M4 17l3 3 3-3M14 6h6M14 12h4.5M14 18h3',
  collapse: 'M9 4v16M15 4v16M3 12h3M18 12h3',
  expand: 'M4 4v16M20 4v16M9 12h6M12 9l3 3-3 3',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z',
  eyeoff: 'M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3 3.9M6.2 6.3A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 4.2-.9M9.9 9.9a3 3 0 0 0 4.2 4.2',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 9l5-5 5 5M5 20h14',
  folder: 'M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  merge: 'M6 4v6a6 6 0 0 0 6 6h6M18 16l-3-3M18 16l-3 3M6 4v16',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  gear: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7zM10.3 3h3.4l.5 2.6 1.6.9 2.5-.9 1.7 3-2 1.7v1.9l2 1.7-1.7 3-2.5-.9-1.6.9-.5 2.6h-3.4l-.5-2.6-1.6-.9-2.5.9-1.7-3 2-1.7v-1.9l-2-1.7 1.7-3 2.5.9 1.6-.9z',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v6M12 7.5h.01',
  keyboard: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM7 10h.01M11 10h.01M15 10h.01M7 14h10',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
  cloud: 'M7 18.5a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 18.5z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  user: 'M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 20a8 8 0 0 1 16 0',
  comment: 'M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-7l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
  bolt: 'M13 3L5 13h6l-1 8 8-10h-6z',
  repeat: 'M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4',
  image: 'M5 5h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 16l4.5-4.5L13 16l3-3 4 4M9 9.5h.01',
  hash: 'M9 4L7 20M17 4l-2 16M4 9h16M3 15h16',
  help: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 16.5h.01',
}

const keep = (kids) => kids.flat(Infinity).filter((kid) => kid !== undefined && kid !== null && kid !== false && kid !== '')

/**
 * An element. `test` and `id` become data-test and data-id (rule 10); a function under a key starting with `on` is
 * added as a listener (`onclick`, `onkeydown`); true gives an empty attribute; false, null and undefined are left out.
 */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag)
  for (const key of Object.keys(attrs || {})) {
    const value = attrs[key]
    if (value === undefined || value === null || value === false) continue
    if (typeof value === 'function' && key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else el.setAttribute(key === 'test' ? 'data-test' : key === 'id' ? 'data-id' : key, value === true ? '' : String(value))
  }
  el.append(...keep(kids))
  return el
}

/** Replace the children of `el`. Missing children (false, null, undefined, '') are left out. */
export function fill(el, ...kids) {
  el.replaceChildren(...keep(kids))
  return el
}

/**
 * An icon as an inline SVG element, hidden from assistive technology. `name` is a key of the icon table (`check`,
 * `x`, `more`, …), or the path data of an outline on the same 24 by 24 grid (it starts with `M`): a module that
 * needs an icon the table lacks brings its own path instead of changing this file.
 */
export function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'pf-i')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', ICONS[name] || (typeof name === 'string' && name.charAt(0) === 'M' ? name : ICONS.dot))
  svg.append(path)
  return svg
}

/**
 * Give `el` a colour of its own as `--pf-<name>`, for the style sheets to use: '#rrggbb', a number for one of the
 * colours things are drawn in (--pf-draw-0 to -6), or a colour of the field kind `color` by its name. Anything else takes it away again. This is the one place where a
 * style is set from something that is no number, and nothing but a colour gets through.
 */
export function tint(el, name, colour) {
  const value = Number.isInteger(colour) && colour >= 0 ? 'var(--pf-draw-' + (colour % 7) + ')' : PALETTE.includes(colour) ? 'var(--pf-draw-' + colour + ')' : /^#[0-9a-f]{6}$/.test(colour) ? colour : ''
  el.style.setProperty('--pf-' + name, value)
}

/**
 * Lines and shapes, drawn behind or between other things and hidden from assistive technology: what they mean stands in
 * words beside them. → { el, paint(width, height, shapes) }. A shape is { d, kind, colour }: `d` a path in px, made of
 * numbers; `kind` names its class, pf-draw-<kind>; `colour` as tint() takes it, for the style sheet as --pf-ink.
 */
export function drawing() {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'pf-drawing')
  svg.setAttribute('aria-hidden', 'true')
  return {
    el: svg,
    paint(width, height, shapes) {
      svg.setAttribute('viewBox', '0 0 ' + Number(width) + ' ' + Number(height))
      const good = shapes.filter((one) => /^[MLHVCQAZ\d\s.-]+$/.test(one.d))
      while (svg.children.length > good.length) svg.lastChild.remove()
      good.forEach((one, i) => {
        if (!svg.children[i]) svg.append(document.createElementNS(SVG_NS, 'path'))
        const path = svg.children[i]
        path.setAttribute('d', one.d)
        path.setAttribute('class', 'pf-draw-' + one.kind)
        tint(path, 'ink', one.colour)
      })
    },
  }
}

/** A button. `opts`: `{ test, class, icon, label (aria-label and tooltip of an icon-only button), title, onclick, … }`; other keys become attributes. */
export function button(text, opts = {}) {
  const { icon: glyph, label, ...attrs } = opts
  return h('button', { type: 'button', 'aria-label': label, title: label, ...attrs }, glyph && icon(glyph), text && h('span', null, text))
}

const STILL = 8 // px: a hand is never quite still

/**
 * A press counts for the button or the tick box it began on, also when the page moves under it. Pressing a button takes the focus from a
 * field, which closes its list or changes the words below it: what is further down moves up, the button is let go beside
 * itself, and the browser would tell nobody. A press that is moved away means nothing, as everywhere.
 */
export function keepPresses(doc) {
  let down = null // { btn, x, y } while a button is held
  let missed = null // the button that was let go beside itself
  function give() {
    const btn = missed
    missed = null
    if (btn && btn.isConnected && !btn.disabled && btn.getClientRects().length > 0) btn.click()
  }
  doc.addEventListener('mousedown', (event) => {
    const btn = event.button === 0 && event.target instanceof Element ? event.target.closest('button, .pf-check, .pf-fs-pick') : null
    down = btn && { btn, x: event.clientX, y: event.clientY }
  }, true)
  doc.addEventListener('mouseup', (event) => {
    if (down && !down.btn.contains(event.target) && Math.hypot(event.clientX - down.x, event.clientY - down.y) < STILL) {
      missed = down.btn
      setTimeout(give, 0)
    }
    down = null
  }, true)
  doc.addEventListener('click', (event) => {
    if (!missed || !event.isTrusted) return
    event.stopImmediatePropagation() // it is meant for the button, and not for what lies there now
    event.preventDefault()
  }, true)
}

/** Whether the element is a text field, which keeps Ctrl+Z and the other editing keys for itself. */
export function isTextField(el) {
  if (!el || !el.tagName) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true
  return el.tagName === 'INPUT' && !/^(button|checkbox|radio|submit|reset|range|color|file)$/i.test(el.type)
}

/**
 * Put `node` in front of `ref` (null: at the end) inside `parent`. A node that only changes its place among the
 * children is moved with its state (focus, scroll position) where the browser can do that.
 */
export function place(parent, node, ref) {
  if (node.parentNode === parent && typeof parent.moveBefore === 'function') {
    try {
      parent.moveBefore(node, ref)
      return
    } catch (err) {
      // fall through to the plain move
    }
  }
  parent.insertBefore(node, ref)
}

/** Put the caret (or the selection) of a text field back; fields that have none are left alone. */
export function setCaret(el, start, end) {
  try {
    el.setSelectionRange(start, end)
  } catch (err) {
    // not a field with a selection
  }
}

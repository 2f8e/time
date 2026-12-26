// Layers above the board (docs/PARTS.md rules 6 and 11): one popover at a time (menus are popovers), toasts, and
// the stack that decides what Escape closes. No browser dialog is ever used: what would be an alert is a toast, what
// would be a prompt is an inline input, and what would be a confirm is an undoable action with "Undo" in a toast.
import { button, h, icon } from './dom.js'

const TOAST_MS = 4000 // the life of a toast of a few words …
const TOAST_SHORT = 40 // … which is one of up to this many characters; …
const TOAST_PER_CHAR_MS = 60 // … every character more adds this, …
const TOAST_MAX_MS = 12000 // … up to this
const TOAST_WITH_ACTION_MS = 8000 // the least a toast with a button in it stays
const MAX_TOASTS = 3 // on screen at one time …
const MAX_TOASTS_PHONE = 2 // … and on a phone; …
const MAX_ERRORS = 4 // … but for errors, which wait to be read: up to this many toasts when nothing else can go
const PHONE = '(max-width: 600px)' // the phone of the style sheet (src/css/board.css)
const MARGIN = 8
const GAP = 4 // between a popover and what it hangs on
const POP_MIN = 96 // the least height a popover is cut down to
const MORE = 4 // a popover has "more" above or below when more than this is out of sight: less is its own padding
const TOAST_GAP = 8 // what the sheet on top keeps clear above the toasts, and the toasts above what they sit on

/**
 * A toast names things out of the data between quotes, and such a name can hold a mark that turns the direction of
 * writing (U+202E, "right-to-left override", and its kin). Left open, the mark turns the words after the name too,
 * and the toast reads backwards. Here whatever a name opened is closed where its quotes close, and at the end of
 * the text at the latest; a text without such marks comes back untouched.
 */
function closeMarks(text) {
  if (!/[\u202a-\u202e\u2066-\u2068]/.test(text)) return text
  let out = ''
  let open = [] // the closing mark each open one needs, innermost last
  const shut = () => {
    out += open.reverse().join('')
    open = []
  }
  for (const ch of text) {
    const c = ch.charCodeAt(0)
    if (c === 0x201d || c === 0x22) shut() // a closing quote, curly or straight
    else if (c === 0x202c) {
      if (open[open.length - 1] === '\u202c') open.pop() // ends an embedding or override, never an isolate
    } else if (c === 0x2069) {
      const at = open.lastIndexOf('\u2069') // ends the last isolate, and what was opened inside it
      if (at >= 0) open.length = at
    } else if (c >= 0x202a && c <= 0x202e) open.push('\u202c')
    else if (c >= 0x2066 && c <= 0x2068) open.push('\u2069')
    out += ch
  }
  shut()
  return out
}

/**
 * The layer root of one page. `opts.bar()` gives the top bar of the screen, once there is one.
 * → { el, open(anchor, build, opts), close(), toast(text, opts), onEscape(fn), isOpen(anchor) }
 *   el                         the element to put last in the app root; popovers and toasts live in it
 *   open(anchor, build, opts)  show a popover under `anchor`: under it where it fits, else above it, else beside
 *                              it, and else where the window has it whole. Hanging on the board it never lies
 *                              over the top bar. One that is taller than its room scrolls inside itself and shows
 *                              at its edge that more lies there. `build(box, close)` fills `box`. Opening on the
 *                              anchor of the open popover closes it instead. opts: `{ test, align: 'start' | 'end',
 *                              side: 'above', role, label, focus }`; `focus` is a selector for the control that
 *                              gets the focus (default: the first). The popover is named after the control it hangs
 *                              on, by reference; `label` is its accessible name where it hangs on no control and
 *                              `build` gives it none. With `side: 'above'` it stands above its anchor whatever fits
 *                              (the pickers of a bar at the foot of the window): the layers must know where a
 *                              popover stands, so a module never moves one itself
 *   close(refocus)             close the open popover; with `refocus` the focus goes back to its anchor
 *   toast(text, opts)          say something. opts: `{ kind: 'info' | 'note' | 'error', key, action, onAction }`.
 *                              `info` (a tick) says that something was done; `note` says why nothing was, or
 *                              what to do first (the workspace is read-only, connect the file first). It stays 4 s,
 *                              longer the more it says, and its time stands still while the pointer is over it or
 *                              the focus in it. An error stays until it is dismissed; a toast with the `key`
 *                              (default: its text) of one that is still up replaces it. Three are up at most, two
 *                              on a phone: the oldest that is no error goes when another comes (errors alone can
 *                              be four; then the oldest of them goes). Toasts lie over nothing that is in use: the
 *                              sheet on top ends above them, and they sit above the open popover. → { close() }
 *   onEscape(fn)               make `fn` the topmost thing Escape closes; returns a function that takes it off again
 *   isOpen(anchor)             whether a popover is open (on that anchor, when one is given)
 *   place()                    put the open popover back at its anchor after its contents changed size
 *   sheet(build, opts)         show a modal surface above the board: a dialog in the middle, or a drawer at the
 *                              right edge. `build(body, close)` fills it. opts: `{ test, kind: 'dialog' | 'drawer',
 *                              label (its accessible name), size: 'small' | 'wide', focus (selector), onClose }`.
 *                              While it is open the focus stays inside it and everything beneath is inert; Escape or
 *                              a press on the backdrop closes it and the focus goes back to where it was. One sheet
 *                              is seen at a time: a sheet opened from a sheet takes its place, and when it closes the
 *                              older one is back, with the focus where it was. → { el, body, close(), isOpen() }
 *   modalOpen()                whether a sheet is open (keyboard shortcuts of the board stay quiet then)
 */
export function createLayers(opts = {}) {
  const bar = opts.bar || (() => null)
  const toastsEl = h('div', { class: 'pf-toasts', test: 'toasts', role: 'status', 'aria-live': 'polite' })
  const el = h('div', { class: 'pf-layers' }, toastsEl)
  const escapes = []
  const toasts = new Map() // key → { el, kind, timer, left, since, over }
  // { box, anchor, align, off, cap: the height this file cut it to (null: not), under: what its owner had given it
  // then, cut: whether the toasts cut it }
  let pop = null
  const more = {
    up: h('div', { class: 'pf-more', test: 'pop-more-up', 'data-edge': 'up', 'aria-hidden': 'true' }),
    down: h('div', { class: 'pf-more', test: 'pop-more-down', 'data-edge': 'down', 'aria-hidden': 'true' }),
  }
  const sheets = [] // open sheets, the topmost last
  let popShutAt = -1 // the time stamp of the press that closed a popover: that press does nothing else
  let openers = 0 // how many controls were lent an id so far, for a popover to be named after each

  function onEscape(fn) {
    const entry = { fn }
    escapes.push(entry)
    return () => {
      const at = escapes.indexOf(entry)
      if (at >= 0) escapes.splice(at, 1)
    }
  }

  // Capture phase: the topmost layer gets Escape before the field or the board underneath it does.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !escapes.length) return
      event.preventDefault()
      event.stopPropagation()
      escapes[escapes.length - 1].fn()
    },
    true,
  )

  /** Only a control can say that it is expanded: a card that a picker hangs from is an article, which cannot. */
  const says = (anchor) => anchor.matches('button, [role="button"], [role="menuitem"], [role="combobox"]')

  /** What a control is called: its label, else its words (those of its parts, a count among them, apart). */
  const nameOf = (anchor) => {
    const words = anchor.getAttribute('aria-label') || Array.from(anchor.childNodes, (node) => node.textContent.trim()).filter(Boolean).join(' ')
    return words.replace(/\s+/g, ' ').trim().replace(/\s*…$/, '')
  }

  function close(refocus) {
    if (!pop) return
    const was = pop
    pop = null
    was.off()
    was.box.remove()
    if (says(was.anchor)) was.anchor.setAttribute('aria-expanded', 'false')
    if (was.lent) was.anchor.removeAttribute('id') // (the id it was given for the popover to be named after it)
    if (refocus && was.anchor.isConnected) was.anchor.focus()
    lay()
  }

  /** The top bar where it is in use: on show, and not under a sheet. → its box, or null */
  function barBox() {
    const top = sheets.length ? null : bar()
    const box = top ? top.getBoundingClientRect() : null
    return box && box.height ? box : null
  }

  /** The popover is as tall as it wants to be again (as its owner lets it be, where the owner has a say). */
  function uncap() {
    if (pop.cap !== null && pop.box.style.maxHeight === pop.cap) pop.box.style.maxHeight = pop.under
    pop.cap = null
    pop.box.removeAttribute('data-cut')
  }

  /**
   * The popover is `px` tall at most, and scrolls inside itself. It says so (`data-cut`): a list inside it that
   * scrolls too then hands a drag on to it (the style sheet).
   */
  function cap(px) {
    if (pop.cap === null) pop.under = pop.box.style.maxHeight
    pop.cap = pop.box.style.maxHeight = Math.max(POP_MIN, Math.floor(px)) + 'px'
    pop.box.setAttribute('data-cut', '')
  }

  /**
   * Where the popover goes: under what it hangs on, with a gap of 4 px, when it fits there; else above it; else
   * beside it, right before left; and when it fits nowhere, where the window has it whole, over its anchor then.
   * One that was opened with a side of its own (`side: 'above'`) goes there, and is kept in its room as any other.
   * Its room is the window less a margin, and for a popover that hangs on the board it begins under the top bar. A
   * popover of the bar itself stays under its button; one that is taller than its room is cut to it, scrolls inside
   * itself, and edges() shows where more lies. place(), after its contents have changed size, goes by the same
   * rule and by nothing else: a module may call it while the popover is still at a size it will not keep.
   */
  function position() {
    if (!pop) return
    const { box, anchor } = pop
    const scrolled = box.scrollTop
    uncap()
    pop.cut = false
    const a = anchor.getBoundingClientRect()
    const w = box.offsetWidth
    const hgt = box.offsetHeight
    const top = bar()
    const inBar = !!top && top.contains(anchor)
    const topBox = barBox()
    const first = topBox && !inBar ? Math.max(MARGIN, Math.ceil(topBox.bottom) + GAP) : MARGIN // its room begins here …
    const last = window.innerHeight - MARGIN // … and ends here
    const right = window.innerWidth - MARGIN
    const fits = {
      under: Math.max(a.bottom + GAP, first) + hgt <= last,
      above: a.top - GAP - hgt >= first,
      right: !inBar && a.right + GAP + w <= right && hgt <= last - first,
      left: !inBar && a.left - GAP - w >= MARGIN && hgt <= last - first,
    }
    const side = pop.side || ['under', 'above', 'right', 'left'].find((name) => fits[name]) || 'under'
    let x = side === 'right' ? a.right + GAP : side === 'left' ? a.left - GAP - w : pop.align === 'end' ? a.right - w : a.left
    let y = side === 'under' ? Math.max(a.bottom + GAP, first) : side === 'above' ? a.top - GAP - hgt : a.top
    if (inBar && side === 'under') {
      if (y + hgt > last) cap(last - y)
    } else {
      if (hgt > last - first) cap(last - first)
      y = Math.max(first, Math.min(y, last - Math.min(hgt, last - first)))
    }
    x = Math.max(MARGIN, Math.min(x, right - w))
    box.style.left = x + 'px'
    box.style.top = y + 'px'
    if (box.scrollTop !== scrolled) box.scrollTop = scrolled
    lay(true)
  }

  /**
   * Whether more of the popover lies above or below what is seen of it: a mark at that edge says so (the style
   * sheet draws it: a fade, and a line in forced colours). The marks lie over the popover, not in it, so that they
   * hold for every popover, whatever it is made of.
   */
  function edges() {
    const box = pop && pop.box
    const on = { up: !!box && box.scrollTop > MORE, down: !!box && box.scrollTop + box.clientHeight < box.scrollHeight - MORE }
    for (const edge of ['up', 'down']) {
      const mark = more[edge]
      if (!on[edge]) {
        mark.remove()
        continue
      }
      if (!mark.isConnected) el.insertBefore(mark, toastsEl)
      mark.style.left = box.offsetLeft + 'px'
      // to the fraction of a pixel, which offsetWidth leaves out. The browser lays out in 64ths and says them with three
      // decimals: 269.0625 comes back as "269.062px", which taken as it stands is one 64th less
      mark.style.width = Math.round(parseFloat(getComputedStyle(box).width) * 64) / 64 + 'px'
      mark.style.top = (edge === 'up' ? box.offsetTop : box.offsetTop + box.offsetHeight - mark.offsetHeight) + 'px'
    }
  }

  const items = () => (pop ? Array.from(pop.box.querySelectorAll('button:not(:disabled), input:not(:disabled)')) : [])

  function open(anchor, build, opts = {}) {
    const again = pop && pop.anchor === anchor
    close(false)
    if (again) return
    const box = h('div', { class: 'pf-pop', test: opts.test || 'popover', role: opts.role || 'menu' })
    // A press on a toast, or the focus going into one, is not a step outside the popover: the toasts are of the
    // layers as it is. (A toast held above the popover would drop back to its place when the popover closed at the
    // press, away from under the pointer before the button came up: its "Undo" would never hear of the press.)
    const outside = (event) => {
      if (pop && !pop.box.contains(event.target) && !pop.anchor.contains(event.target) && !toastsEl.contains(event.target)) {
        popShutAt = event.timeStamp
        close(false)
      }
    }
    const leave = (event) => {
      const to = event.relatedTarget
      if (pop && to && !pop.box.contains(to) && !pop.anchor.contains(to) && !toastsEl.contains(to)) close(false)
    }
    const resize = () => close(false)
    const offEscape = onEscape(() => close(true))
    // What is in it can change under it (a row more, a pane unfolded): the marks at its edges follow.
    const watch = new MutationObserver(edges)
    watch.observe(box, { childList: true, subtree: true })
    box.addEventListener('scroll', edges, { passive: true })
    box.addEventListener('keydown', (event) => {
      const move = { ArrowDown: 1, ArrowUp: -1, Home: 0, End: 0 }[event.key]
      if (move === undefined) return
      const all = items()
      if (!all.length) return
      event.preventDefault()
      const at = all.indexOf(document.activeElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + move + all.length) % all.length
      all[next].focus()
    })
    box.addEventListener('focusout', leave)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', resize)
    pop = {
      box,
      anchor,
      align: opts.align || 'start',
      side: opts.side === 'above' ? 'above' : '', // the side it is to stand on whatever fits: only this one is asked for
      cap: null,
      under: '',
      cut: false,
      lent: false,
      off() {
        offEscape()
        watch.disconnect()
        document.removeEventListener('pointerdown', outside, true)
        window.removeEventListener('resize', resize)
      },
    }
    if (says(anchor)) anchor.setAttribute('aria-expanded', 'true')
    el.append(box)
    build(box, close)
    // A popover says what it is to a screen reader too. It is named after the control that opened it, by reference:
    // the menu of "More" is "More", and goes on saying what that control says. The same in words, as they are now,
    // stands beside the reference, which leads nowhere once the control has been painted anew under the open
    // popover. Where no control opened it (a card, for a menu asked for by a key or the right mouse button), it has
    // the name its module gave it (`label`).
    if (!box.hasAttribute('aria-label') && !box.hasAttribute('aria-labelledby')) {
      const name = says(anchor) ? nameOf(anchor) : ''
      if (name) {
        if (!anchor.id) {
          anchor.id = 'pf-opener-' + ++openers
          pop.lent = true
        }
        box.setAttribute('aria-labelledby', anchor.id)
      }
      if (name || opts.label) box.setAttribute('aria-label', name || opts.label)
    }
    // Tab past either end would leave the page with the popover still open and the focus on nothing: it closes the
    // popover and hands the focus back to the control that opened it. (A picker keeps Tab inside itself: its own
    // handler, added by build, has run by now.)
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || event.defaultPrevented || !pop || pop.box !== box) return
      const all = Array.from(box.querySelectorAll(FOCUSABLE)).filter((node) => node.tabIndex >= 0 && node.getClientRects().length > 0)
      if (all.length && document.activeElement !== all[event.shiftKey ? 0 : all.length - 1]) return
      event.preventDefault()
      close(true)
    })
    position()
    const first = (opts.focus && box.querySelector(opts.focus)) || items()[0]
    if (first) first.focus()
  }

  // The control the keyboard was on before it went into the toasts: when the toast it is in goes away (its action
  // was used, it was dismissed), the focus goes to the next toast or back there, not to the page.
  let beforeToasts = null
  toastsEl.addEventListener('focusin', (event) => {
    if (event.relatedTarget && !toastsEl.contains(event.relatedTarget)) beforeToasts = event.relatedTarget
  })
  // From a toast on to the page, with a popover open: that is the step outside which closes the popover.
  toastsEl.addEventListener('focusout', (event) => {
    const to = event.relatedTarget
    if (pop && to && !toastsEl.contains(to) && !pop.box.contains(to) && !pop.anchor.contains(to)) close(false)
  })

  function dismiss(key) {
    const entry = toasts.get(key)
    if (!entry) return
    toasts.delete(key)
    clearTimeout(entry.timer)
    // (Only for the keyboard: a button that was pressed with the pointer shows no focus, and after such a press
    // the keyboard is on nothing, as before.)
    const inside = entry.el.contains(document.activeElement)
    const held = inside && document.activeElement.matches(':focus-visible')
    entry.el.remove()
    lay()
    const back = beforeToasts && beforeToasts.isConnected && !beforeToasts.closest('[inert]') && !beforeToasts.disabled ? beforeToasts : null
    // (A press on a toast took the keyboard out of the open popover: it goes back in, so that its keys go on.)
    if (inside && !held && pop && back && pop.box.contains(back)) back.focus()
    if (!held) return
    const next = toastsEl.querySelector('button') || back || (el.parentNode && el.parentNode.querySelector(':scope > :not([inert]):not(.pf-layers) button:not(:disabled)'))
    if (next) next.focus()
  }

  function toast(said, opts = {}) {
    const text = closeMarks(String(said))
    const kind = opts.kind === 'error' ? 'error' : opts.kind === 'note' ? 'note' : 'info'
    const key = opts.key || kind + ':' + text
    dismiss(key)
    // No more than the screen can hold without burying the board: when another comes, the oldest that is no error
    // goes. An error waits to be read and closed, so the limit does not take it: only when errors alone fill the
    // screen does the oldest of them go.
    const most = window.matchMedia(PHONE).matches ? MAX_TOASTS_PHONE : MAX_TOASTS
    while (toasts.size >= most) {
      const keys = Array.from(toasts.keys())
      const old = keys.find((name) => toasts.get(name).kind !== 'error')
      if (old === undefined && toasts.size < MAX_ERRORS) break
      dismiss(old === undefined ? keys[0] : old)
    }
    // Only this toast: by the time an owner closes it, a newer one may be up under the same key.
    const shut = () => {
      const entry = toasts.get(key)
      if (entry && entry.el === node) dismiss(key)
    }
    const node = h(
      'div',
      { class: 'pf-toast', test: 'toast', 'data-kind': kind, role: kind === 'error' ? 'alert' : null },
      icon(kind === 'error' ? 'warn' : kind === 'note' ? 'info' : 'check'),
      h('span', { class: 'pf-toast-text', test: 'toast-text' }, text),
      opts.action &&
        button(opts.action, {
          class: 'pf-btn pf-quiet',
          test: 'toast-action',
          onclick: () => {
            shut()
            if (opts.onAction) opts.onAction()
          },
        }),
      button('', { class: 'pf-icon-btn', test: 'toast-close', icon: 'x', label: 'Dismiss', onclick: shut }),
    )
    // Its life: long enough to be read, and longer with a button to reach. A toast does not go away under the
    // pointer or under the keyboard: while one of them is on it, its clock stands, and goes on where it stood.
    const life = Math.min(TOAST_MAX_MS, TOAST_MS + TOAST_PER_CHAR_MS * Math.max(0, text.length - TOAST_SHORT))
    const entry = { el: node, kind, timer: 0, left: opts.action ? Math.max(life, TOAST_WITH_ACTION_MS) : life, since: 0, over: false }
    const go = () => {
      if (kind === 'error' || entry.timer || toasts.get(key) !== entry || entry.over || node.contains(document.activeElement)) return
      entry.since = performance.now()
      entry.timer = setTimeout(shut, entry.left)
    }
    const stand = () => {
      if (!entry.timer) return
      clearTimeout(entry.timer)
      entry.timer = 0
      entry.left = Math.max(0, entry.left - (performance.now() - entry.since))
    }
    node.addEventListener('pointerenter', () => {
      entry.over = true
      stand()
    })
    node.addEventListener('pointerleave', () => {
      entry.over = false
      go()
    })
    node.addEventListener('focusin', stand)
    node.addEventListener('focusout', (event) => {
      if (!node.contains(event.relatedTarget)) go()
    })
    toasts.set(key, entry)
    toastsEl.append(node)
    go()
    lay()
    return { close: shut }
  }

  // ---- sheets: dialogs and drawers ----

  const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'

  /**
   * Everything beneath the topmost sheet is inert: the screens next to the layer root, and the older sheets. An older
   * sheet is not shown either (it keeps its place and how far it was scrolled): one sheet is seen at a time.
   */
  function shade() {
    const top = sheets[sheets.length - 1]
    for (const node of el.parentNode ? Array.from(el.parentNode.children) : []) if (node !== el) node.inert = !!top
    for (const entry of sheets) {
      entry.wrap.inert = entry !== top
      entry.wrap.style.visibility = entry === top ? '' : 'hidden'
    }
    lay()
  }

  /**
   * Toasts never lie over the sheet on top. While a toast is up where that sheet stands (side by side they do not
   * meet: a drawer on a wide screen), the sheet ends above it, so that every control of the sheet can be seen and
   * reached; the shade goes on underneath the toasts. Read from the layout, not from what is painted: a toast that
   * is still rising and a drawer that is still sliding in are measured where they will come to rest. (`at` is the
   * box of the toasts where they rest.)
   */
  function room(at) {
    const top = sheets[sheets.length - 1]
    for (const entry of sheets) {
      let need = 0
      if (entry === top && at) {
        const left = entry.wrap.getBoundingClientRect().left + entry.body.offsetLeft
        for (const toast of toasts.values()) {
          const x = at.left + toast.el.offsetLeft
          if (x < left + entry.body.offsetWidth && x + toast.el.offsetWidth > left) need = Math.max(need, Math.ceil(window.innerHeight - at.top - toast.el.offsetTop) + TOAST_GAP)
        }
      }
      entry.wrap.style.borderBottomWidth = need ? need + 'px' : ''
    }
  }

  /**
   * Where the toasts sit, and what gives way to them. They rest at the foot of the window (the style sheet). They
   * lie over nothing that is in use:
   *  - the sheet on top: it ends above them (room());
   *  - the open popover: they sit above it. Where that would push them under the top bar or out of the window (a
   *    menu as tall as a phone), the popover ends above them instead and scrolls inside itself.
   * Nothing moves under the pointer that way: a popover keeps its place, and so does a sheet's top.
   * Nothing is measured while nothing can be in the way: a toast over the bare board costs no layout.
   * (The bar of selected cards keeps its own room for them: select.js.)
   */
  function lay(placed) {
    if (pop && pop.cut && !placed) return position() // the popover gets its room back first; that ends here again
    if (toastsEl.style.transform) toastsEl.style.transform = ''
    if (!toasts.size || (!pop && !sheets.length)) {
      room(null)
      return edges()
    }
    const at = toastsEl.getBoundingClientRect()
    room(at)
    if (pop) {
      const box = { left: Infinity, right: -Infinity, top: at.top, bottom: at.bottom } // the toasts, as one box
      for (const toast of toasts.values()) {
        box.left = Math.min(box.left, at.left + toast.el.offsetLeft)
        box.right = Math.max(box.right, at.left + toast.el.offsetLeft + toast.el.offsetWidth)
      }
      // (from the layout, as the toasts are: a popover that is still coming in is measured where it comes to rest)
      const r = { left: pop.box.offsetLeft, right: pop.box.offsetLeft + pop.box.offsetWidth, top: pop.box.offsetTop, bottom: pop.box.offsetTop + pop.box.offsetHeight }
      if (r.left < box.right && r.right > box.left && r.top - TOAST_GAP < box.bottom && r.bottom + TOAST_GAP > box.top) {
        const up = box.bottom - (r.top - TOAST_GAP)
        const top = barBox()
        if (box.top - up >= (top ? top.bottom : 0) + MARGIN) toastsEl.style.transform = 'translate(-50%, ' + -up + 'px)'
        else {
          cap(box.top - TOAST_GAP - r.top)
          pop.cut = true
        }
      }
    }
    edges()
  }
  window.addEventListener('resize', () => lay())

  function sheet(build, opts = {}) {
    const kind = opts.kind === 'drawer' ? 'drawer' : 'dialog'
    const body = h('div', { class: 'pf-sheet', test: opts.test || kind, role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.label, 'data-kind': kind, 'data-size': opts.size, tabindex: -1 })
    const wrap = h('div', { class: 'pf-scrim', 'data-kind': kind }, body)
    const entry = { wrap, body, open: true, before: document.activeElement, last: null }
    const focusables = () => Array.from(body.querySelectorAll(FOCUSABLE)).filter((node) => node.offsetParent !== null || node === document.activeElement)
    function shut() {
      if (!entry.open) return
      entry.open = false
      if (pop && body.contains(pop.anchor)) close(false)
      offEscape()
      const onTop = sheets[sheets.length - 1] === entry
      // A sheet that was opened from this one gives the focus, when it closes, to what this one would have given it to.
      for (const other of sheets) if (other.before && body.contains(other.before)) other.before = entry.before
      sheets.splice(sheets.indexOf(entry), 1)
      wrap.remove()
      shade()
      if (opts.onClose) opts.onClose()
      if (!onTop) return // it closed underneath another sheet, which keeps the focus it has
      const back = entry.before
      if (back && back.isConnected && typeof back.focus === 'function') back.focus()
      // What opened it is gone (a row that was deleted meanwhile, a toast that left when its button was pressed):
      // the sheet that is back on top takes the focus, on the control of it that had it last. Everything else is
      // inert, so a focus left on <body> would be a keyboard with nowhere to go.
      const below = sheets[sheets.length - 1]
      if (below && !below.body.contains(document.activeElement)) {
        const last = below.last
        const there = last && last.isConnected && below.body.contains(last) && !last.disabled && last.offsetParent !== null
        ;(there ? last : below.body).focus({ preventScroll: true })
      }
    }
    const offEscape = onEscape(shut)
    // A press on the backdrop closes the sheet when it is let go there: closing on the way down would hand the
    // focus back to the opener and lose it again to the rest of the same press. A press that began inside the sheet
    // (selecting text, say) or that closed a popover does not count.
    let pressed = false
    wrap.addEventListener('pointerdown', (event) => {
      pressed = event.target === wrap && event.timeStamp !== popShutAt
    })
    wrap.addEventListener('click', (event) => {
      const close = pressed && event.target === wrap
      pressed = false
      if (close) shut()
    })
    body.addEventListener('focusin', (event) => {
      entry.last = event.target
    })
    body.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return
      const all = focusables()
      if (!all.length) return event.preventDefault()
      const first = all[0]
      const last = all[all.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === body)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    })
    close(false)
    sheets.push(entry)
    el.insertBefore(wrap, toastsEl)
    shade()
    build(body, shut)
    if (entry.open) {
      lay() // now that the sheet has its contents, and with them its width
      const first = (opts.focus && body.querySelector(opts.focus)) || body
      first.focus({ preventScroll: true }) // a sheet taller than the window opens at its top
    }
    return { el: body, body, close: shut, isOpen: () => entry.open }
  }

  return { el, open, close, toast, onEscape, isOpen: (anchor) => !!pop && (!anchor || pop.anchor === anchor), place: position, sheet, modalOpen: () => sheets.length > 0 }
}

/**
 * One row of a menu. `opts`: `{ test, icon, checked }`; with `checked` (true or false) the row is a radio item that
 * shows a tick when it is the chosen one.
 */
export function menuItem(label, onPick, opts = {}) {
  const radio = typeof opts.checked === 'boolean'
  return h(
    'button',
    { type: 'button', class: 'pf-menu-item', test: opts.test, role: radio ? 'menuitemradio' : 'menuitem', 'aria-checked': radio ? String(opts.checked) : null, onclick: onPick },
    opts.icon && icon(opts.icon),
    h('span', { class: 'pf-menu-label' }, label),
    radio && opts.checked && icon('check'),
  )
}

/** A heading inside a menu, above a group of rows. */
export function menuLabel(text) {
  return h('div', { class: 'pf-menu-head' }, text)
}

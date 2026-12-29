// Choosing the colour of a record (docs/PARTS.md, "Pieces"): the colours of the field kind `color`, each with its name, and
// the one it has when nobody chose. The mark of a record page can open it, and a field on the page says that it is there.
import { PALETTE } from '../core/kinds.js'
import { h, tint } from './dom.js'

const NAMES = { green: 'Green', yellow: 'Yellow', orange: 'Orange', red: 'Red', purple: 'Purple', blue: 'Blue', teal: 'Teal', pink: 'Pink', gray: 'Gray' }
const BY_ITSELF = 'Automatic'

function swatch(colour) {
  const el = h('span', { class: 'pf-swatch', 'aria-hidden': 'true' })
  for (const half of ['day', 'night']) tint(el, half, colour)
  return el
}

/**
 * Open the colours below `anchor`. `opts`:
 *   test, label      "Colour of this project"
 *   now()            the name of the colour that was chosen, or null
 *   usual()          optional: the colour it has when none was, as tint() takes it. Then "Automatic" goes back to that
 *   onPick(name)     somebody has chosen: a name of PALETTE (core/kinds.js), or null
 */
export function openColours(ctx, anchor, opts) {
  ctx.layers.open(
    anchor,
    (box, close) => {
      box.classList.add('pf-looks')
      const now = opts.now()
      const one = (id, label, colour) => h('button', { type: 'button', class: 'pf-accent', test: opts.test + '-' + (id || 'usual'), 'aria-pressed': String(id === now), onclick: () => {
        close(true)
        if (id !== now) opts.onPick(id)
      } }, swatch(colour), h('span', null, label))
      box.append(h('div', { class: 'pf-menu-head' }, opts.label), h('div', { class: 'pf-accents', role: 'group', 'aria-label': opts.label }, PALETTE.map((id) => one(id, NAMES[id], id)), opts.usual && one(null, BY_ITSELF, opts.usual())))
    },
    { test: opts.test + '-menu', role: 'dialog', label: opts.label, focus: '[aria-pressed="true"]' },
  )
}

/** The same as a field that says which colour it is: `opts` as above, `field` what stands above it, "Colour". → { el, paint() } */
export function colourButton(ctx, opts) {
  const mark = swatch(null)
  const words = h('span')
  const el = h('button', { type: 'button', class: 'pf-pick-btn', test: opts.test, 'aria-haspopup': 'dialog', onclick: () => openColours(ctx, el, opts) }, h('span', { class: 'pf-field-label' }, opts.field || 'Colour'), h('span', { class: 'pf-pick-colour' }, mark, words))
  return {
    el,
    paint() {
      const now = opts.now()
      const text = now ? NAMES[now] : opts.usual ? BY_ITSELF : 'None'
      if (words.textContent !== text) words.textContent = text
      for (const half of ['day', 'night']) tint(mark, half, now || (opts.usual ? opts.usual() : null))
      el.disabled = ctx.frozen()
    },
  }
}

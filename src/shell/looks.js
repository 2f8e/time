// "Colours": light or dark, and the accent. Two ways lead there, the button in the bar and Settings, General. Both
// change the state of the interface (state.js), so the choice is kept in this browser and is at once on the screen.
import { ACCENTS, accentColours, isOwn } from './accents.js'
import { h, tint } from './dom.js'
import { menuLabel } from './popover.js'

export const THEME_WORDS = [['system', 'Match the device'], ['light', 'Light'], ['dark', 'Dark']]

/** The accents to choose from, as a group of buttons, the last for a colour of one's own. → { el, draw() } */
export function accentPicker(state, test) {
  const mark = (accent) => {
    const el = h('span', { class: 'pf-swatch', 'aria-hidden': 'true' })
    tint(el, 'day', accentColours(accent, false).accent)
    tint(el, 'night', accentColours(accent, true).accent)
    return el
  }
  const all = ACCENTS.map(({ id, label }) => ({ id, el: h('button', { type: 'button', class: 'pf-accent', test: test + '-' + id, onclick: () => state.set({ accent: id }) }, mark(id), h('span', null, label)) }))
  const input = h('input', { type: 'color', test: test + '-own', 'aria-label': 'A colour of your own', oninput: () => state.set({ accent: input.value.toLowerCase() }) })
  const ownMark = h('span', { class: 'pf-swatch', 'aria-hidden': 'true' })
  const own = h('label', { class: 'pf-accent' }, input, ownMark, h('span', null, 'Your own'))
  return {
    el: h('div', { class: 'pf-accents', role: 'group', 'aria-label': 'Accent' }, all.map((one) => one.el), own),
    draw() {
      const now = state.get('accent')
      for (const { id, el } of all) el.setAttribute('aria-pressed', String(id === now))
      own.toggleAttribute('data-on', isOwn(now))
      input.value = isOwn(now) ? now : accentColours(now, false).accent
      tint(ownMark, 'day', isOwn(now) && accentColours(now, false).accent)
      tint(ownMark, 'night', isOwn(now) && accentColours(now, true).accent)
    },
  }
}

/** Open the colours below `anchor`. */
export function openLooks(ctx, anchor) {
  const { layers, state } = ctx
  layers.open(
    anchor,
    (box) => {
      box.classList.add('pf-looks')
      const themes = THEME_WORDS.map(([id, label]) => ({ id, el: h('button', { type: 'button', class: 'pf-seg-btn', test: 'looks-' + id, onclick: () => state.set({ theme: id }) }, id === 'system' ? 'Device' : label) }))
      const accents = accentPicker(state, 'accent')
      const draw = () => {
        for (const { id, el } of themes) el.setAttribute('aria-pressed', String(id === state.get('theme')))
        accents.draw()
      }
      const off = state.subscribe(() => (box.isConnected ? draw() : off()))
      box.append(menuLabel('Light or dark'), h('div', { class: 'pf-seg', role: 'group', 'aria-label': 'Light or dark' }, themes.map((one) => one.el)), menuLabel('Accent'), accents.el)
      draw()
    },
    { test: 'looks', align: 'end' },
  )
}

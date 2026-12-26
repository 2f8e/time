// The Settings window (docs/DECISIONS.md 47 and 50): a sheet with tabs at its side, one page each. What stands on the
// pages is in settingspages.js, and in what an app adds: `ctx.tabs` is the list, and nothing here has to change.
//
// Hooks: openSettings(tab, what) (with no tab named, the one that was open last; `what` is a part of that page, which
// its go() opens), openAbout().
import { fill, h, icon } from './dom.js'
import { fileBar } from './filebar.js'
import { keepFocus, sheetFrame } from './filesheets.js'

const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

export function mountSettings(ctx) {
  const { planfile, layers, state } = ctx
  let sheet = null
  const TABS = ctx.tabs
  let last = TABS[0].id

  function open(at, what) {
    if (sheet && sheet.isOpen()) return sheet.select(at, what)
    let shown = null

    /** The numbers beside the names of the tabs: what waits there to be looked at. */
    function count() {
      const now = fileBar(ctx).env()
      for (const { tab, badge } of pages) {
        const text = tab.badge ? tab.badge(now) : ''
        if (badge.textContent !== text) badge.textContent = text
        badge.hidden = !text
      }
    }
    const redraw = () => {
      if (!sheet || !sheet.isOpen()) return
      count()
      keepFocus(shown.panel, shown.page.draw)
    }
    /** What a page gets beside the board (settingspages.js). */
    const tools = {
      redraw,
      isOpen: () => !!sheet && sheet.isOpen(),
      home: () => shown.el.focus(),
      leave(fn) {
        sheet.close()
        fn()
      },
    }
    const pages = TABS.map((tab) => {
      const badge = h('span', { class: 'pf-fm-badge', test: 'set-badge', hidden: true })
      const el = h('button', { type: 'button', class: 'pf-set-tab', test: 'set-tab-' + tab.id, role: 'tab', onclick: () => select(tab.id) }, icon(tab.icon), h('span', { class: 'pf-set-name' }, tab.label), badge)
      const panel = h('section', { class: 'pf-set-panel', test: 'set-' + tab.id, role: 'tabpanel', tabindex: '-1', hidden: true }, h('h3', { class: 'pf-fs-sub' }, tab.label), h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note' }, tab.note))
      el.id = 'pf-set-tab-' + tab.id
      panel.id = 'pf-set-panel-' + tab.id
      el.setAttribute('aria-controls', panel.id)
      panel.setAttribute('aria-labelledby', el.id)
      return { tab, el, badge, panel, page: null }
    })

    const hide = () => {
      if (shown && shown.page.hide) shown.page.hide()
    }
    function select(id) {
      const next = pages.find((one) => one.tab.id === id) || pages[0]
      if (next === shown) return
      hide()
      shown = next
      last = next.tab.id
      if (!next.page) {
        next.page = next.tab.page(ctx, tools)
        next.panel.append(...[next.page.kids].flat(Infinity).filter(Boolean))
      }
      for (const one of pages) {
        const on = one === next
        one.el.setAttribute('aria-selected', String(on))
        one.el.tabIndex = on ? 0 : -1
        one.panel.hidden = !on
      }
      if (next.page.show) next.page.show()
      count()
      next.page.draw()
    }

    /** The arrow keys go through the tabs, whichever way they are laid out (in rows on a phone). */
    function onkeydown(event) {
      const from = pages.indexOf(shown)
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? pages.length - 1 : STEPS[event.key] ? (from + STEPS[event.key] + pages.length) % pages.length : -1
      if (to < 0 || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      select(pages[to].tab.id)
      shown.el.focus()
    }

    const offs = [planfile.on('change', redraw), planfile.on('status', redraw), planfile.on('update', redraw), planfile.on('reload-required', redraw), state.subscribe(redraw)]
    sheet = layers.sheet(
      (body, close) => {
        const rail = h('div', { class: 'pf-set-tabs', test: 'set-tabs', role: 'tablist', 'aria-label': 'Settings', 'aria-orientation': 'vertical', onkeydown })
        pages.forEach(({ tab, el }, k) => {
          if (k === 0 || TABS[k - 1].group !== tab.group) rail.append(h('div', { class: 'pf-set-group', 'aria-hidden': 'true' }, tab.group))
          rail.append(el)
        })
        fill(sheetFrame(body, close, 'Settings'), h('div', { class: 'pf-set' }, rail, h('div', { class: 'pf-set-panels' }, pages.map((one) => one.panel))))
      },
      {
        test: 'settings',
        label: 'Settings',
        size: 'wide',
        onClose: () => {
          offs.forEach((off) => off())
          hide()
        },
      },
    )
    /** Settings is asked for while it is open already: go to that page. */
    sheet.select = (id, part) => {
      if (id) select(id)
      shown.el.focus({ preventScroll: true })
      if (part) shown.page.go(part)
    }
    sheet.select(at || last, what)
  }

  ctx.hooks.openSettings = (tab, what) => open(typeof tab === 'string' ? tab : '', what)
  ctx.hooks.openAbout = () => open('about')
}

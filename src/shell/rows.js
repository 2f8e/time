// What a page needs that is drawn from the store on every paint (docs/PARTS.md): rows that keep their element for as
// long as their record is shown, so that the focus, a scroll position and half a typed word survive a change from
// elsewhere; and the keyboard's place on the page.
import { place } from './dom.js'

/**
 * → { of, arrange, sweep }
 *   of(rec, build)      the element of a record: `build(rec)` → { el, paint(rec) } is called once, paint() every time
 *   arrange(box, els)   make `els` the children of `box`, in this order. What stays is not taken out of the page
 *   sweep()             forget the rows of records that are gone. Call it at the end of a paint
 */
export function createRows(store) {
  const made = new Map()
  return {
    of(rec, build) {
      if (!made.has(rec.id)) made.set(rec.id, build(rec))
      const row = made.get(rec.id)
      row.paint(rec)
      return row.el
    },
    arrange(box, els) {
      for (const kid of Array.from(box.children)) if (!els.includes(kid)) kid.remove()
      els.forEach((el, i) => {
        if (box.children[i] !== el) place(box, el, box.children[i] || null)
      })
    },
    sweep() {
      for (const id of made.keys()) if (!store.get(id)) made.delete(id)
    },
  }
}

/**
 * Keep the keyboard on the page `el`. What closes above it (a toast that was pressed with the pointer, a menu whose
 * button is gone) may leave the keyboard on nothing; then it goes back to where it was on the page, or, when that is
 * gone, to the row that took its place. `row` is a selector for what counts as a row. A press elsewhere ends it.
 * `moved(target, row)`, optional: where on the page what was pressed stands now, when its row was made anew elsewhere.
 * → settle(), to be called at the end of a paint
 */
export function keepPlace(ctx, el, row, moved = () => null) {
  let last = null // { target, row, box, at }: what had the focus, its row, and the place of that row
  el.addEventListener('focusin', (event) => {
    const own = event.target.closest(row)
    last = { target: event.target, row: own, box: own && own.parentNode, at: own ? Array.from(own.parentNode.querySelectorAll(':scope > ' + row)).indexOf(own) : -1 }
  })
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!el.contains(event.target) && !ctx.layers.el.contains(event.target)) last = null
    },
    true,
  )
  const reachable = (one) => !!one && one.isConnected && !one.disabled && one.getClientRects().length > 0
  function settle() {
    if (!last || document.activeElement !== document.body || ctx.layers.isOpen() || ctx.layers.modalOpen() || !el.isConnected) return
    let next = [last.target, last.row, moved(last.target, last.row)].find(reachable)
    if (!next && last.box && last.box.isConnected) {
      const rows = Array.from(last.box.querySelectorAll(':scope > ' + row))
      next = rows[Math.min(last.at, rows.length - 1)]
    }
    if (!next) return
    if (next.tabIndex < 0) next = next.querySelector('button:not(:disabled), input:not(:disabled), [tabindex="0"]')
    if (next) next.focus()
  }
  new MutationObserver(settle).observe(ctx.layers.el, { childList: true, subtree: true })
  return settle
}

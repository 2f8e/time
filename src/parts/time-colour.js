// The colour a project is drawn in, the same wherever it is drawn. Pure, and nothing is stored for it.
import { PALETTE } from '../core/kinds.js'

const COLOURS = 7 // so many are told apart (src/css/tokens.css, --pf-draw-0 to -6)
const known = new WeakMap() // store → { version, order }: the place of each project in the order they were made

/** Its own colour by name, else a number by the order the projects were made in, as tint() of dom.js takes them. Deleted ones keep their place, so that no other changes its colour. */
export function colourOf(store, project) {
  if (PALETTE.includes(project.color)) return project.color // as it is in the record: one without would be given grey
  let now = known.get(store)
  if (!now || now.version !== store.version) {
    const all = store.list('project', { deleted: true, orphans: true }).sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : a.id < b.id ? -1 : 1))
    known.set(store, (now = { version: store.version, order: new Map(all.map((rec, i) => [rec.id, i % COLOURS])) }))
  }
  return now.order.get(project.id) || 0
}

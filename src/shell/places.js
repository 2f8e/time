// Where somebody is in an app: its pages, the views inside a page and the records that have a page of their own, each
// with an address (docs/PARTS.md, "Places"). Pure: what the browser does with an address is in frame.js.
//
//   #/projects            a page. One with views opens the view that was looked at last, or its first
//   #/projects/leads      a view of a page
//   #/project/p_1/quote   a record, and a tab of it. What follows is the page's own (`rest`)
//
// A place that was moved is still found where it was: `moved: { 'projects/leads': 'sales/leads' }` of the app.
//
// An address holds ids and never a name: browsers keep a history of addresses.
import { isId } from '../core/ids.js'

const WORD = /^[a-z][a-z0-9-]*$/

/** Whether the app is laid out with its pages at the side, because one of them has views. */
export const hasViews = (app) => app.pages.some((page) => !!page.views)

/** A mistake in what the app declares, told when it starts. */
export function checkPlaces(app) {
  const taken = new Set()
  const claim = (id, what) => {
    if (!WORD.test(id)) throw new Error(what + ' "' + id + '" is not a word in small letters')
    if (taken.has(id)) throw new Error('two pages of the app have the address "' + id + '"')
    taken.add(id)
  }
  for (const page of app.pages) {
    claim(page.id, 'the page')
    const views = new Set()
    for (const view of page.views || []) {
      if (!WORD.test(view.id) || views.has(view.id)) throw new Error('the page "' + page.id + '" has the view "' + view.id + '" twice, or it is not a word in small letters')
      views.add(view.id)
    }
  }
  for (const type of Object.keys(app.records || {})) claim(type, 'the record type')
  for (const [old, now] of Object.entries(app.moved || {})) {
    const at = placeOf(app, now)
    if (!at || at.path !== now) throw new Error('"' + old + '" was moved to "' + now + '", which is no place of the app')
    if (placeOf({ ...app, moved: null }, old)) throw new Error('"' + old + '" was moved, and is still a place of the app')
  }
}

/**
 * What the address `text` ('#/projects/leads', with or without '#/') leads to, or null when it leads nowhere.
 * `last(pageId)` says which view of a page was looked at last. `ctx` is handed to a `page` that depends on the record.
 * → { path, page, view, type, id, tab, rest }: `page` and `view` are the app's own entries; `path` is the address in
 *   full, without '#/'. A record has `type` and `id`, and the page it belongs to as `page`.
 */
export function placeOf(app, text, last = () => null, ctx = null) {
  const parts = String(text || '').replace(/^#?\/?/, '').split('/').filter((part) => part !== '')
  if (parts.length === 0) return null
  const moved = app.moved || {}
  for (let k = parts.length; k > 0; k--) {
    const old = parts.slice(0, k).join('/')
    if (Object.prototype.hasOwnProperty.call(moved, old)) {
      parts.splice(0, k, ...moved[old].split('/'))
      break
    }
  }
  const [head, second, ...more] = parts
  const record = Object.prototype.hasOwnProperty.call(app.records || {}, head) ? app.records[head] : null
  if (record) {
    if (!isId(second)) return null
    const [tab = null, ...rest] = more
    if (tab !== null && !WORD.test(tab)) return null
    const home = typeof record.page === 'function' ? record.page(ctx, second) : record.page
    return { path: parts.join('/'), page: app.pages.find((page) => page.id === home) || null, view: null, type: head, id: second, tab, rest }
  }
  const page = app.pages.find((one) => one.id === head)
  if (!page) return null
  const none = { page, view: null, type: null, id: null, tab: null }
  if (!page.views) return { ...none, path: parts.join('/'), rest: parts.slice(1) }
  const view = page.views.find((one) => one.id === (second || last(page.id))) || (second ? null : page.views[0])
  if (!view) return null
  return { ...none, path: [page.id, view.id, ...more].join('/'), view, rest: more }
}

/** Two addresses that are drawn by the same mounted page: they differ in the tab, or in what is the page's own. */
export const samePlace = (a, b) => !!a && !!b && a.page === b.page && a.view === b.view && a.type === b.type && a.id === b.id

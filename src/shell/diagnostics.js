// The plain view of everything in the file, for looking into problems: the state of the file, the records by type, what
// was set aside, what has lost its place, and the journal. It works for any app, because it asks the registry what
// there is, and it changes nothing.
import { TYPE_ORDER } from '../core/registry.js'
import { fill, h } from './dom.js'

const MAX_ROWS = 100 // records shown of one type

const words = (value) => {
  try {
    return JSON.stringify(value)
  } catch (err) {
    return String(value)
  }
}

/** Put the view into `root`. It draws itself again whenever something changes, once per animation frame. */
export function mountDiagnostics(planfile, root) {
  const { store } = planfile
  const facts = h('dl', { class: 'pf-fs-facts', test: 'diag-facts' })
  const types = h('div', { test: 'diag-types' })
  const open = new Set() // the types that are unfolded
  let frame = 0

  const rows = (list) => [
    h('ul', null, list.slice(0, MAX_ROWS).map((one) => h('li', { test: 'diag-row' }, h('code', null, words(one))))),
    list.length > MAX_ROWS && h('p', null, 'and ' + (list.length - MAX_ROWS) + ' more'),
  ]
  /** A heading with a count, and what is behind it once it is opened: a big file stays quick to look at. */
  function fold(id, title, count, list) {
    const box = h('details', { class: 'pf-diag-part', test: 'diag-part', 'data-part': id, open: open.has(id) }, h('summary', null, title + ' (' + count + ')'))
    const show = () => box.append(...rows(list()).filter(Boolean))
    if (open.has(id)) show()
    box.addEventListener('toggle', () => {
      if (box.open === open.has(id)) return
      if (box.open) {
        open.add(id)
        show()
      } else {
        open.delete(id)
        fill(box, box.firstChild)
      }
    })
    return box
  }

  function paint() {
    frame = 0
    const { status } = planfile.file
    const header = store.header
    fill(
      facts,
      [['File', words(status)], ['Version', planfile.version + ', build ' + planfile.build], ['Workspace', header.docId || 'no id yet: nothing was changed so far'], ['Saved', header.savedAt ? 'revision ' + header.rev + ', ' + header.savedAt : 'never']].map(([name, value]) => [h('dt', null, name), h('dd', null, value)]),
    )
    const problems = store.problems
    const orphans = store.orphans()
    fill(
      types,
      fold('problems', 'Set aside: records this app cannot read', problems.length, () => problems),
      fold('orphans', 'Out of place: records whose place is gone', orphans.length, () => orphans),
      fold('journal', 'Replaced when two copies were joined', planfile.journal.length, () => [...planfile.journal].reverse()),
      TYPE_ORDER.map((type) => {
        const all = type === 'workspace' ? [store.get('ws')].filter(Boolean) : store.list(type)
        return fold(type, type, all.length, () => all)
      }),
    )
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(paint)
  }
  for (const event of ['change', 'status', 'ready']) planfile.on(event, schedule)
  root.append(h('div', { class: 'pf-diagnostics', test: 'diagnostics' }, facts, types))
  paint()
}

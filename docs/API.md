# The Planfile engine API

App version 2026.12.5, schema 1.

This document describes `window.planfile`, the one object through which an interface uses the Planfile engine: the record store, the file engine, a few pure functions, and events. The workbench in this repository uses nothing else, and the product interface that will replace it must not either.

It describes the engine as built. Where the build differs from `docs/SPEC.md`, the reason is in `docs/DECISIONS.md`. Related documents:

- `docs/FORMAT.md`: the file, records, fields, stamps and how copies merge. Record types and their fields are listed there (section 9), not here.
- `docs/AGENTS.md`: changing a workspace from outside the app, with the command-line tool or by hand.
- `docs/SPEC.md`: the rules (T1, S6, W5 and so on) that this document refers to in brackets.

**About the examples.** Every example with a `// →`, `// throws` or `// rejects` comment was run against the engine, and the comment is what it gave. Store examples each start from the small workspace built in [section 3](#3-records); file examples ran in Chromium on the built file. Ids, stamps and times differ from run to run and are not shown.

## Contents

1. [window.planfile](#1-windowplanfile)
2. [How a product interface should use this](#2-how-a-product-interface-should-use-this)
3. [Records](#3-records)
4. [The store](#4-the-store): [reading](#41-reading), [transactions](#42-transactions), [ordering](#43-ordering-and-tmove), [undo and redo](#44-undo-and-redo), [change events](#45-change-events), [maintenance](#46-maintenance), [problems and orphans](#47-problems-and-orphans), [engine-only members](#48-members-for-the-engine-itself)
5. [The file engine](#5-the-file-engine): [status and states](#51-status-and-states), [linking](#52-linking), [saving](#53-saving), [outside changes](#54-outside-changes), [the conflict journal](#55-the-conflict-journal), [drafts](#56-drafts), [snapshots](#57-snapshots), [other files](#58-other-files)
6. [planfile.core](#6-planfilecore)
7. [Events](#7-events)
8. [Errors](#8-errors)
9. [The test seam](#9-the-test-seam)

## 1. window.planfile

The app script sets `window.planfile` while the page loads. Boot then looks for a draft and for a remembered file, which takes a moment; wait for `planfile.whenReady` before reading `file.status` or `file.draft`.

| Member | Value |
| --- | --- |
| `version` | The app version, a string such as `'2026.12.5'`. |
| `build` | The build id from the page's `planfile-build` meta element: `<version>+<12 hex digits>`. |
| `schema` | The highest data schema this app understands, an integer. |
| `store` | The record store ([section 4](#4-the-store)). |
| `file` | The file engine ([section 5](#5-the-file-engine)). |
| `core` | Eight pure functions ([section 6](#6-planfilecore)). |
| `journal` | The conflict journal: a live array, oldest entry first, at most 200 entries ([section 5.5](#55-the-conflict-journal)). Read it; do not write to it. |
| `on(event, fn)` | Listen to an event ([section 7](#7-events)). Returns a function that removes the listener. Throws a `TypeError` when `fn` is not a function. |
| `whenReady` | A promise that resolves, with no value, when boot has finished. It never rejects. |

```js browser
await planfile.whenReady
planfile.version              // → '2026.12.5'
planfile.schema               // → 1
planfile.build.startsWith('2026.12.5+')   // → true
Object.keys(planfile)         // → ['version', 'build', 'schema', 'store', 'file', 'core', 'journal', 'on', 'whenReady']
planfile.file.status.state    // → 'unlinked'
planfile.journal              // → []
```

**When the data block cannot be read** (it is not JSON, its `format` is not `planfile`, or its schema is an old one this app has no migration for), the page shows a plain message with a link that downloads the raw data, and writes nothing. `window.planfile` is then only `{ version, build, schema, bootError, on, whenReady }`: there is no `store` and no `file`, no event is ever emitted, and `whenReady` is already resolved. `bootError` is `{ code, message }`, with the code `E_NOT_PLANFILE` or `E_MIGRATION`. Check it first:

```js
await planfile.whenReady
if (planfile.bootError) {
  // nothing to render; the engine has already put its message on the page
}
```

## 2. How a product interface should use this

- **Start** after `await planfile.whenReady`, and check `planfile.bootError`.
- **Render from the store.** Top-level things come from `store.list(type)`, contained things from `store.children(parentId, type)`. Read fields with `store.value(record, field)`, which fills in defaults; a record omits fields that are at their default.
- **One `store.tx` per user action, with a label a person can read** (`'Move card'`, `'Rename list'`). Everything in the transaction is applied together, carries one stamp, and is one undo step. The label comes back in the change event, and again when the step is undone or redone.
- **Use `coalesce` for typing.** Give every keystroke-level transaction on one field the same key, for example `'title:' + id`. Transactions with the same key, each within 1.5 seconds of the one before, are one undo step.
- **Re-render from change events, not from your own actions.** Subscribe once with `planfile.on('change', …)`. (`store.subscribe` gets the same events but one: see [4.5](#45-change-events).) A change may come from the user, from undo, from another tab, from a text editor or from a merge; treat them all the same way. `event.changes` names the records that changed. An event can have an empty `changes` list; read `store.canUndo`, `store.canRedo`, `store.docId` and `store.problems` again on every event.
- **Compare records by reference to skip work.** Records are frozen and are replaced, never modified: if `store.get(id)` is the object you rendered last time, nothing about that record has changed.
- **Keep ids, not records.** Hold an id in your view state and fetch the record when you render.
- **Order with `t.move`.** Never compute `pos` yourself.
- **Never touch the file.** Do not call `createWritable` on a handle, do not read or write the engine's `localStorage` keys or IndexedDB databases, and do not serialise the page. Call the `file` methods and show `file.status`. Methods that open a picker or ask for permission (`pickAndLink`, `reconnect`, `open`, `saveAs`, `newWorkspace`) must be called directly from a click or key handler.
- **Tell the user what the engine tells you.** Show `status.state` and `status.dirty`; offer `reconnect()` in `needs-permission`, which can be the answer to `link`, `pickAndLink` and `open` as well as the state a page boots in; offer restore and discard on `draft-found`; show journal entries on `conflict`; suggest a reload on `app-changed` and `reload-required`.
- **Handle errors by `code`** ([section 8](#8-errors)). A failed transaction changes nothing, so showing `err.message` and carrying on is always safe.
- **Leave the engine's own store members alone** ([section 4.8](#48-members-for-the-engine-itself)).

A minimal render loop:

```js node
const drawn = new Map()   // id → the record object that was drawn

function drawCard(card) {
  if (drawn.get(card.id) === card) return false   // the same object: nothing changed
  drawn.set(card.id, card)
  return true   // (re)build the card's element here
}

const drawAll = () => store.children('l_todo', 'card').filter(drawCard).length
window.planfile.on('change', () => {})   // in a real interface: schedule drawAll() once per frame
drawAll()                   // → 2
drawAll()                   // → 0
store.tx('Mark done', (t) => t.update('c_login', { done: true }))
drawAll()                   // → 1
```

## 3. Records

A record is a flat, frozen object: `id`, `type`, its fields, then `c` (the stamp of its creation) and `fu` (stamps of fields written later). `docs/FORMAT.md` sections 5 to 9 describe all of it. Three things matter to an interface:

- **A field at its default is not there.** `card.done` is `undefined` when the card is not done. `store.value(card, 'done')` gives `false`. Defaults are `false` for `bool` fields, an empty array for `set` fields, the listed default for `enum` fields, and `null` for everything else.
- **Records never change.** A change replaces the record object; values inside it (arrays, `json` values) are frozen too.
- **Deleting marks, it does not remove.** A deleted record has `deleted: true` and stays in the data as a tombstone, hidden from ordinary queries.

The store examples in this document each start from this workspace. Ids are given by hand here so that the examples can name them; normally the engine makes them.

```js node setup
const { store } = window.planfile

store.tx('Set up the examples', (t) => {
  t.create('label', { name: 'bug', color: 'red' }, { id: 't_bug' })
  const board = t.create('board', { name: 'Sprint board' }, { id: 'b_site' })
  t.create('list', { board, name: 'To do' }, { id: 'l_todo' })
  t.create('list', { board, name: 'Done', doneRule: true }, { id: 'l_done' })
  t.create('card', { list: 'l_todo', title: 'Fix login', labels: ['t_bug'], due: '2026-12-31' }, { id: 'c_login' })
  t.create('card', { list: 'l_todo', title: 'Write docs' }, { id: 'c_docs' })
  t.create('check', { card: 'c_login', text: 'Reproduce the bug' }, { id: 'k_repro' })
})
```

```js node
const card = store.get('c_login')
card.title                      // → 'Fix login'
card.labels                     // → ['t_bug']
card.num                        // → 1
card.pos                        // → 'a0'
card.done                       // → undefined
store.value(card, 'done')       // → false
store.value(card, 'estimate')   // → null
store.value(store.get('c_docs'), 'labels')   // → []
Object.isFrozen(card)           // → true
```

## 4. The store

`planfile.store` holds the records in memory and is the only way to change them.

### 4.1 Reading

Reading never throws for an unknown id or type; it returns `undefined` or an empty array.

| Member | Returns |
| --- | --- |
| `store.get(id, { deleted = false })` | The record, or `undefined`. A deleted record is returned only with `{ deleted: true }`. Orphans ([4.7](#47-problems-and-orphans)) are returned. |
| `store.list(type, { where, deleted = false, archived, orphans = false })` | A new array of the records of one type. Ordered types (board, list, card, check, view) come by `(pos, id)`, the others by `id`. The type `move` holds the moves of cards from list to list, which the store writes by itself (FORMAT section 7). |
| `store.children(parentId, type)` | A new array of the live records of `type` contained in `parentId`, in order. Uses an index; it does not scan (T5). |
| `store.value(record, field)` | The field's value, or its default ([section 3](#3-records)). |
| `store.version` | An integer that goes up with every change that has an effect. |
| `store.docId` | The workspace's id, or `null` in a freshly built file that was never changed. |
| `store.readonly` | `true` when the data's schema is newer than this app. Every changing member then throws `E_READONLY` (T9). |
| `store.canUndo`, `store.canRedo` | Booleans ([4.4](#44-undo-and-redo)). |
| `store.undoLabel`, `store.redoLabel` | The label of the step that `undo()` or `redo()` would act on, or `null` when there is none ([4.4](#44-undo-and-redo)). |
| `store.data()` | The whole workspace as one frozen data object: the header keys, `records` (every record, tombstones included, in file order) and `quarantine`. The same object is returned until something changes. |
| `store.header` | A plain copy of the header keys (`format`, `schema`, `docId`, `rev`, `savedAt`, `savedBy`, `hlc`, and unknown ones). |
| `store.problems`, `store.orphans()` | See [4.7](#47-problems-and-orphans). |

**`list` options.**

- `where` is an object of `field: value` pairs that must all hold, or a function `(record) => boolean`. Values are compared against `store.value`, so `{ done: false }` matches cards that have no `done` key. On a `set` field such as `labels`, a single id matches the records that have that member. A condition on a `ref` or `set` field is answered from an index.
- `deleted`: `false` gives live records, `true` gives live and deleted ones, `'only'` gives deleted ones.
- `archived`: leave it out for both, `false` for records that are not archived, `true` for archived ones. `children` does not filter on it.
- `orphans: true` includes orphans.

**`children`** follows the type's container field: a list's `board`, a card's `list`, a checklist item's `card`, a comment's `card`, a view's `board`. It returns an empty array when the parent is missing, deleted or of the wrong type. For a type without a container (board, label, member, sprint, link), `children(null, type)` is `list(type)`. Links are not contained in a card; find them with `store.list('link', { where: { from: cardId } })`.

```js node
store.list('card').map((c) => c.title)                                       // → ['Fix login', 'Write docs']
store.list('card', { where: { labels: 't_bug' } }).map((c) => c.id)          // → ['c_login']
store.list('card', { where: { list: 'l_todo', done: false } }).length        // → 2
store.list('card', { where: (c) => c.due !== undefined }).map((c) => c.id)   // → ['c_login']
store.children('b_site', 'list').map((l) => l.name)                          // → ['To do', 'Done']
store.children('l_todo', 'card').map((c) => c.id)                            // → ['c_login', 'c_docs']
store.children(null, 'board').map((b) => b.id)                               // → ['b_site']
store.get('c_nope')                                                          // → undefined
store.list('nothing')                                                        // → []
```

```js node
store.tx('Delete card', (t) => t.remove('c_docs'))
store.get('c_docs')                                        // → undefined
store.get('c_docs', { deleted: true }).deleted             // → true
store.list('card').map((c) => c.id)                        // → ['c_login']
store.list('card', { deleted: true }).map((c) => c.id)     // → ['c_login', 'c_docs']
store.list('card', { deleted: 'only' }).map((c) => c.id)   // → ['c_docs']
```

### 4.2 Transactions

```js
store.tx(label, (t) => { … }, { coalesce, final })   // returns what the function returns
```

`store.tx` runs the function at once and synchronously. The function receives `t`, the object that makes the changes. The transaction ends when the function returns; an `async` function is therefore of no use here, and `t` throws `E_STATE` if it is used later.

- **Atomic (T1).** If the function throws, or any value is rejected, nothing changes, nothing is emitted, and the error reaches the caller of `tx`.
- **One stamp (T2).** Every field the transaction changed gets the same stamp. Only fields whose value really changed are stamped.
- **No change, nothing happens (T2).** A transaction that changes no value issues no stamp, records no undo step, emits no event and leaves `store.version` alone.
- **The first change mints the `docId`** of a freshly built workspace.
- **One event (T4)** is delivered to subscribers when the transaction has been applied ([4.5](#45-change-events)).

`tx` throws `E_READONLY` on a read-only store, `E_STATE` when called inside another transaction, and `E_VALIDATION` when the second argument is not a function. The options also accept `origin`, which the engine uses to label changes that are not the user's; an interface leaves it out, because only transactions with the default origin `'local'` can be undone.

Inside the transaction:

| Operation | Does | Errors |
| --- | --- | --- |
| `t.create(type, fields, { id })` | Creates a record and returns its id. Without `id` the engine makes one. | `E_VALIDATION`, `E_REQUIRED`, `E_REF`, `E_EXISTS` |
| `t.update(id, patch)` | Sets the fields named in `patch` on a live record. `null` clears a field; a key whose value is `undefined` is skipped. | `E_NOT_FOUND`, `E_VALIDATION`, `E_REQUIRED`, `E_REF` |
| `t.remove(id)` | Deletes the record and what it contains. Removing a record that is already deleted does nothing. | `E_NOT_FOUND`, `E_VALIDATION` (the record `ws`) |
| `t.restore(id)` | Brings a deleted record back, with the records under it that were deleted together with it. Restoring a live record does nothing. | `E_NOT_FOUND` |
| `t.move(id, { parent, before, after })` | Moves an ordered record ([4.3](#43-ordering-and-tmove)). | `E_NOT_FOUND`, `E_VALIDATION`, `E_REQUIRED`, `E_REF` |
| `t.get(id, { deleted })` | The record as this transaction has it so far. `store.get` still shows the state from before the transaction. A record created in this transaction has no `c` yet. | |

**Values** are checked against the field's kind (`docs/FORMAT.md` section 8). A value of the wrong kind, or a value JSON cannot hold, is refused with `E_VALIDATION`; nothing is cut or guessed. A few lossless repairs are made on the way in: `string` fields are trimmed, a numeric string becomes a number for `int` and `number` fields, and a `set` is sorted and loses its repeats. An empty string, `null` and `undefined` all mean "no value".

**What `create` adds.** An ordered record without `pos` goes after its siblings. A card gets the next number: `num` becomes `ws.cardSeq + 1` and `cardSeq` is raised, in the same transaction. Unknown types and unknown fields are accepted and kept, as long as their names look like names (`[a-z][A-Za-z0-9]{0,31}`); records of unknown types get ids starting `x_`.

**References.** A `ref` field, and each new member of a `set` field, must name a live record of the right type, otherwise `E_REF`. Members a set already had are not checked again.

**`deleted` is not a field you set.** A patch that names it is refused with `E_VALIDATION`; use `t.remove` and `t.restore`. `t.remove` cascades: a board takes its lists and views, a list its cards, a card its checklist items, its comments, its moves and the links from or to it. Restoring a card whose list is still deleted leaves the card an orphan.

```js node
const id = store.tx('Add card', (t) => t.create('card', { list: 'l_todo', title: '  Ship it  ' }))
store.get(id).title        // → 'Ship it'
store.get(id).num          // → 3
store.get(id).pos          // → 'a2'
store.get('ws').cardSeq    // → 3
store.tx('Edit card', (t) => t.update(id, { due: '2027-01-15', estimate: '3', labels: ['t_bug', 't_bug'] }))
store.get(id).estimate     // → 3
store.get(id).labels       // → ['t_bug']
store.tx('Clear due date', (t) => t.update(id, { due: null }))
store.get(id).due          // → undefined
```

```js node
const twoChanges = (t) => {
  t.update('c_login', { title: 'Changed' })
  t.update('c_nope', { title: 'Never reached' })   // no such record
}
store.tx('Two changes', twoChanges)                 // throws E_NOT_FOUND
store.get('c_login').title                          // → 'Fix login'

store.tx('x', (t) => t.create('card', { title: 'No list' }))                   // throws E_REQUIRED
store.tx('x', (t) => t.create('card', { list: 'l_gone', title: 'Bad list' }))  // throws E_REF
store.tx('x', (t) => t.create('label', { name: 'bug' }, { id: 't_bug' }))      // throws E_EXISTS
store.tx('x', (t) => t.update('t_bug', { color: 'mauve' }))                    // throws E_VALIDATION
store.tx('x', (t) => t.update('c_login', { title: null }))                     // throws E_REQUIRED
store.tx('x', (t) => t.update('c_login', { deleted: true }))                   // throws E_VALIDATION
store.tx('x', (t) => t.remove('ws'))                                           // throws E_VALIDATION
store.tx('x', () => store.tx('y', () => {}))                                   // throws E_STATE
```

```js node
store.tx('Delete list', (t) => t.remove('l_todo'))
store.list('card').length                      // → 0
store.list('check').length                     // → 0
store.tx('Restore list', (t) => t.restore('l_todo'))
store.list('card').map((c) => c.id)            // → ['c_login', 'c_docs']
store.children('c_login', 'check').length      // → 1
```

### 4.3 Ordering and `t.move`

Ordered records carry a string field `pos`; order is by `(pos, id)`. The engine makes the keys (`docs/FORMAT.md` section 7). `store.list` and `store.children` return ordered types in order, so an interface never reads `pos`.

`t.move(id, { parent, before, after })`:

- `before: siblingId` places the record immediately before that sibling, `after: siblingId` immediately after it. With neither, the record goes to the end of its container.
- `parent` is the new container: a list for a card, a board for a list or a view, a card for a checklist item. Without it, the record goes into the container of the `before` or `after` sibling, or stays where it is. Boards have no container.
- A move to where the record already is changes nothing.

It throws `E_NOT_FOUND` when the record or the sibling is missing or deleted, or the sibling is of another type; `E_VALIDATION` when both `before` and `after` are given, when the sibling is the record itself or is not in `parent`, when the type has no order, or when a board is given a `parent`; `E_REQUIRED` when `parent` is `null`; `E_REF` when `parent` is not a live record of the right type.

**Rebalancing (R7).** When a move would need a key longer than 32 characters, lands between two siblings with the same `pos`, or meets keys the scheme cannot extend (hand-written ones), the same transaction first gives every sibling in that container a short, evenly spaced key. The change event then lists those siblings too.

```js node
const order = () => store.children('l_todo', 'card').map((c) => c.id)
store.tx('Move card', (t) => t.move('c_docs', { before: 'c_login' }))
order()                                                                 // → ['c_docs', 'c_login']
store.tx('Move card', (t) => t.move('c_docs', { parent: 'l_done' }))
order()                                                                 // → ['c_login']
store.get('c_docs').list                                                // → 'l_done'
store.tx('Move card', (t) => t.move('c_docs', { after: 'c_login' }))    // the container comes from the sibling
order()                                                                 // → ['c_login', 'c_docs']
store.tx('Move card', (t) => t.move('c_login', { before: 'c_login' }))  // throws E_VALIDATION
store.tx('Move card', (t) => t.move('c_login', { parent: 'l_gone' }))   // throws E_REF
```

### 4.4 Undo and redo

`store.undo()` and `store.redo()` each return `{ applied, skipped }`, counted in fields. With nothing to undo or redo they return `{ applied: 0, skipped: 0 }` and emit nothing. `store.canUndo` and `store.canRedo` say whether there is a step, `store.undoLabel` and `store.redoLabel` which one (the label of its transaction, or `null`: what an interface writes beside "Undo"); all four are already up to date when the change event arrives.

**What is undoable:** transactions made with `store.tx` (origin `local`), `store.adoptOrphans()`, and `file.restoreSnapshot()`. Each is one step.

**What is not:** changes merged in from outside (an outside change to the file, linking, `file.restoreDraft()`, `file.mergeFrom()`), maintenance and number repair, and loading another workspace. Merges do not clear the undo stack; `file.open()` and `file.newWorkspace()` clear it, because the steps belong to the workspace that was replaced.

**Undo is per field, and conditional (T6).** A step holds, for every field it changed, the value before and after. Undoing puts the old value back only where the field still holds the step's new value. A field that something else has changed since (a merge, an outside edit) is left alone and counted in `skipped`. Undo is itself a new stamped change, so it merges like any other edit.

**Undoing a create deletes the record;** redoing restores it. The record stays in the data as a tombstone in between.

**The counter rule.** `ws.cardSeq` is never part of an undo step and never goes down. A card that was created and undone keeps its number, redo brings it back with that number, and the next new card gets a higher one. A number is never handed out twice by one copy.

**The stack** holds 200 steps, lives in memory only (a reload empties it), and loses its redo side as soon as a new local transaction changes something.

**Coalescing (T7).** Transactions given the same `coalesce` key, each at most 1,500 ms after the one before, are folded into one step. An undo or redo in between ends the run. A run that ends where it began leaves no step.

**A step that is final.** Some things cannot be undone, because they have left the house: a letter was sent. `{ final: true }` makes a transaction no step of undo, and seals every record it changed: what earlier steps did to those records can no longer be undone or done again. The rest of those steps can. `{ final: [ids] }` seals further records that were not changed by it. A record of which only a counter grew is not sealed. What is changed afterwards can be undone as always. It holds for this copy of the page: another tab still has its own steps, so an app keeps what must not be lost in a record of its own.

The change events of undo and redo have the origin `undo` or `redo` and the label of the step.

```js node
const id = store.tx('Add card', (t) => t.create('card', { list: 'l_todo', title: 'Oops' }))
store.get(id).num                           // → 3
store.undo()                                // → { applied: 1, skipped: 0 }
store.get(id)                               // → undefined
store.get(id, { deleted: true }).deleted    // → true
store.get('ws').cardSeq                     // → 3
store.canRedo                               // → true
const next = store.tx('Add card', (t) => t.create('card', { list: 'l_todo', title: 'Again' }))
store.get(next).num                         // → 4
store.canRedo                               // → false
```

```js node
for (const title of ['F', 'Fi', 'Fix', 'Fix it']) {
  store.tx('Edit title', (t) => t.update('c_docs', { title }), { coalesce: 'title:c_docs' })
}
store.get('c_docs').title       // → 'Fix it'
store.undo()                    // → { applied: 1, skipped: 0 }
store.get('c_docs').title       // → 'Write docs'
```

```js node
store.tx('Edit card', (t) => t.update('c_login', { title: 'Mine', due: '2027-01-15' }))
// a merge then brings in another title (stood in for here by a transaction with another origin)
store.tx('merge', (t) => t.update('c_login', { title: 'Theirs' }), { origin: 'merge' })
store.undo()                    // → { applied: 1, skipped: 1 }
store.get('c_login').title      // → 'Theirs'
store.get('c_login').due        // → '2026-12-31'
```

### 4.5 Change events

`store.subscribe(fn)` calls `fn(event)` after every change and returns a function that removes the subscription. `planfile.on('change', fn)` delivers the same event objects, and one event more that does not come from the store (see "Events with no changes" below). An interface should listen with `planfile.on('change', fn)`.

```js
event = { origin, label, changes: [{ id, type, kind, fields, before, after }] }
```

The event and its `changes` array are frozen. Events are delivered synchronously, in order. A subscriber may start a transaction; its event is delivered after the current one has reached every subscriber. A subscriber that throws is skipped and does not disturb the store or the other subscribers.

| `origin` | The change came from | `label` |
| --- | --- | --- |
| `local` | `store.tx`; `store.adoptOrphans()`; `file.restoreSnapshot()`; a new `docId` | the transaction's label; `'Recover orphans'`; `'Restore snapshot'`; `'docId'` |
| `undo`, `redo` | `store.undo()`, `store.redo()` | the label of the step |
| `external` | a change to the linked file made outside this tab, merged in ([5.4](#54-outside-changes)) | `'external'` |
| `merge` | linking a file that held another state of the workspace, `file.restoreDraft()`, `file.mergeFrom()` | `'merge'` |
| `maintenance` | `store.maintain()`, `store.repairNumbers()` | `'Maintenance'`, `'Repair card numbers'` |
| `load` | `file.open()`, `file.newWorkspace()`: the workspace in the tab was replaced by a file's | `'load'` |

| `kind` | Meaning | `before` | `after` |
| --- | --- | --- | --- |
| `create` | The record is new. | `null` | the record |
| `update` | Fields changed. | the old record | the new record |
| `delete` | `deleted` became true. | the old record | the tombstone |
| `restore` | `deleted` became false. | the tombstone | the record |
| `purge` | The record is gone from the data: maintenance removed an old tombstone, or a `load` replaced the workspace. | the old record | `null` |

`fields` lists the names of the fields whose value or stamp changed; for `create` and `purge` it lists every field the record has. `after` is the very object `store.get` now returns. Changes are listed in file order (by type, then id), with the `purge` changes after all the others.

**Events with no changes.** `changes` is empty in three cases:

- a new `docId` (origin `local`, label `'docId'`, emitted by `file.saveAs({ separate: true })`);
- an outside edit that only added a quarantine entry (origin `external`);
- `file.open()` of a file that holds exactly what the tab already holds, when there was something to undo or redo (origin `load`). The load cleared undo and redo and changed nothing else, so the store has nothing to say; the file engine sends this event itself. It reaches the listeners of `planfile.on('change', …)` only, not those of `store.subscribe`. With nothing to undo or redo, no event is sent at all.

Read `store.docId`, `store.problems`, `store.canUndo` and `store.canRedo` again on such an event.

**Two events for one merge.** After every merge the engine repairs duplicate card numbers; when it has to, a `maintenance` event follows the `external` or `merge` event at once.

```js node
const seen = []
const off = store.subscribe((event) => seen.push(event))
store.tx('Mark done', (t) => t.update('c_login', { done: true, doneAt: '2026-12-24T10:00:00Z' }))
store.tx('Mark done', (t) => t.update('c_login', { done: true }))   // changes nothing: no event
off()
seen.length                 // → 1
seen[0].origin              // → 'local'
seen[0].label               // → 'Mark done'
const change = seen[0].changes[0]
change.id                   // → 'c_login'
change.type                 // → 'card'
change.kind                 // → 'update'
change.fields               // → ['done', 'doneAt']
change.before.done          // → undefined
change.after.done           // → true
change.after === store.get('c_login')   // → true
```

### 4.6 Maintenance

An interface does not need to call these: the file engine runs `maintain()` before the first save of a session that actually writes and at most once every 24 hours after that, and `repairNumbers()` after every merge. Both produce an event with the origin `maintenance`, and neither can be undone.

| Method | Does | Returns |
| --- | --- | --- |
| `store.maintain()` | Deletes cards that have been archived for longer than `archiveDays` (R13), then removes from the data every record that was deleted more than `purgeDays` ago (R12). | The number of records deleted or purged. |
| `store.repairNumbers()` | Among live cards that share a `num`, the one created first keeps it; the others take new numbers after `cardSeq` (R14). | The number of cards renumbered. |

The two settings live in the `settings` field of the workspace record: `purgeDays` (default 90) and `archiveDays` (default 0, meaning never). `settings` is a `json` field and merges as one value, so write the whole object. Purging has a consequence to tell users about: a copy of the workspace that stayed offline longer than `purgeDays` can bring a purged record back.

```js node
store.tx('Change settings', (t) => t.update('ws', { settings: { purgeDays: 30, archiveDays: 60 } }))
store.value(store.get('ws'), 'settings').purgeDays   // → 30
store.maintain()        // → 0
store.repairNumbers()   // → 0
```

### 4.7 Problems and orphans

Loading never drops data. What cannot be a record goes to **quarantine**, verbatim, and is written back on every save. A valid record with a required reference (a card's list, a list's board, a link's two cards) that names a missing record, a deleted one or one of the wrong type is an **orphan**: it stays in the data, `store.get` returns it, and `store.list` and `store.children` leave it out. `docs/FORMAT.md` section 12 has the rules.

| Member | Returns |
| --- | --- |
| `store.problems` | A new array with one `{ where: 'quarantine', id, reason, entry }` per quarantine entry. `id` is the entry's id when it has a string one, else `null`. `reason` is a sentence for people, such as `field title: not a string`. An entry that would be a valid record, but whose id a record already has, is reported as `duplicate id <id>: a record has it`. `entry` is the entry as it was found. |
| `store.orphans()` | A new array of the orphan records, in file order. |
| `store.adoptOrphans()` | Moves every orphan **card** into a list named "Recovered" on the board its old list belonged to, or on the first board when that board is gone too (a board named "Recovered" is made when there is none). One undoable transaction, label `'Recover orphans'`. Returns the number of cards moved. Orphans of other types are left as they are. |

The example ran on the workspace of section 3 after three lines had been typed at the end of the records in its file: `{"id":"c_bad","type":"card","list":"l_todo","title":5}`, `{"id":"c_lost","type":"card","list":"l_gone","title":"Lost card"}` and `{"id":"c_docs","type":"card","list":"l_todo","title":"A second line with the id of Write docs"}`.

```js node problems
store.problems.length                                // → 2
store.problems[0].id                                 // → 'c_bad'
store.problems[0].reason                             // → 'field title: not a string'
store.problems[0].entry                              // → { id: 'c_bad', type: 'card', list: 'l_todo', title: 5 }
store.problems[1].reason                             // → 'duplicate id c_docs: a record has it'
store.get('c_docs').title                            // → 'Write docs'
store.orphans().map((r) => r.id)                     // → ['c_lost']
store.list('card').some((c) => c.id === 'c_lost')    // → false
store.list('card', { orphans: true }).some((c) => c.id === 'c_lost')   // → true
store.get('c_lost').title                            // → 'Lost card'
store.adoptOrphans()                                 // → 1
store.orphans()                                      // → []
const home = store.get(store.get('c_lost').list)
home.name                                            // → 'Recovered'
home.board                                           // → 'b_site'
```

### 4.8 Members for the engine itself

The store object has more members than an interface may use. The file engine and the command-line tool call them; calling them from an interface breaks saving, merging or undo. Like every member that changes the store, the first five throw `E_READONLY` on a read-only store.

| Member | What the engine uses it for |
| --- | --- |
| `store.setBookkeeping({ rev, savedAt, savedBy, hlc })` | Recording a save in the header. No event. |
| `store.setDocId(id)` | Giving the workspace a new identity (`saveAs({ separate: true })`). |
| `store.applyData(data, origin)` | Making the store equal to merged data, as one event. |
| `store.load(data)` | Replacing the workspace (`open`, `newWorkspace`); clears undo and redo. |
| `store.replaceLive(data, label)` | Restoring a snapshot as one undoable transaction. Records of the types a part calls `lasting` stay as they are. |
| `store.contentKey()` | A string that is equal for two workspaces exactly when their content is equal. The first call after a change serialises the whole workspace, so the engine never calls it in a transaction or a subscriber. |

## 5. The file engine

`planfile.file` links the workspace to its file on disk, saves into it, notices when something else changes it, and keeps unsaved work safe when it cannot save. All disk access goes through file handles of this shape, which is the part of `FileSystemFileHandle` the engine uses:

```js
handle.name
handle.getFile()             // → { text(), lastModified, size }
handle.createWritable()      // → { write(data), close(), abort() }
handle.queryPermission?.({ mode })   handle.requestPermission?.({ mode })
```

Every method that opens a file picker also has a form that takes a handle. Anything with `getFile` and `createWritable` functions is accepted as a handle.

| | Picker form | Handle form |
| --- | --- | --- |
| Link | `pickAndLink()` | `link(handle)` |
| Open | `open()` | `open(handle)` |
| Save as | `saveAs({ separate })` | `saveAs({ separate, handle })` |
| New workspace | `newWorkspace(name)` | `newWorkspace(name, { handle })` |
| Merge | none: pick or read the file yourself | `mergeFrom(handleOrText)` |
| Update app | none: read the file's text yourself | `updateApp(sourceText, { force })` |

All `file` methods return promises, except `downloadCopy()`, which is synchronous; `status`, `draft` and `server` are plain properties. Methods that use a file wait for boot to finish, and everything that reads or writes the linked file runs on one queue, so calls never overlap (S1).

In the examples, `handle` is a handle for the file the page was opened from, `otherHandle` for a file that holds a different workspace, `notesHandle` for an HTML file that is not a workspace, `appHandle` for a Planfile file with a newer app, and `newHandle` for a file that does not exist yet. `lockedHandle` is a handle the browser has not granted yet, for a file that holds what the page was loaded from: its `queryPermission` answers `'prompt'` until `requestPermission` has been called.

### 5.1 Status and states

`file.status` returns a new plain object on every read:

| Field | Meaning |
| --- | --- |
| `state` | One of the seven states below. |
| `dirty` | The content in memory differs from the file (while nothing is linked: from what the page was loaded with). Content only: the save counter and the other bookkeeping are never compared. A workspace that had to be migrated or repaired on load is dirty until it has been written. |
| `saving` | A write is in progress. |
| `fileName` | The name of the file that is linked or is waiting for permission, or `null`. |
| `lastSavedAt` | The time (ISO 8601) of this tab's last successful write, or `null`. |
| `error` | `null`, or `{ code, message }` for the failure that put the engine in its current state. `code` is an engine code or a `DOMException` name such as `NotAllowedError`. |

A `status` event carries the same object whenever any field changes.

| State | What it means for the user | What the engine does |
| --- | --- | --- |
| `unlinked` | The app is not connected to a file. Nothing is being saved to disk. | Unsaved changes go to a draft. `link` or `pickAndLink` connects. |
| `needs-permission` | The file is known, but the browser wants a click before it may be used. | Unsaved changes go to a draft. `reconnect()`, called from a click, asks the browser. Entered at boot for a remembered file; by `link`, `pickAndLink` and `open` when the browser has not granted write access to their file; and when a write or a look at the file fails with `NotAllowedError` or `SecurityError`. |
| `linked` | Changes are saved into the file as you work. | Saves and watches the file. |
| `error` | The last write failed. The file still holds what it held before. | Unsaved changes go to a draft. The write is retried after 3, 6, 12, 24 and 48 seconds, then every 60 seconds; `saveNow()` retries at once. |
| `conflict` | The file cannot be used: it has been unreadable for 10 seconds, or it now holds a different workspace. | Nothing is written; unsaved changes go to a draft. Watching continues, and a readable file of this workspace ends the conflict. `overwrite()` replaces the file. |
| `readonly-newer` | The data was written by a newer Planfile than this app. | See below. |
| `unsupported` | This browser has no file pickers (anything but Chrome and Edge on desktop). | Like `unlinked`: unsaved changes go to a draft, and `downloadCopy()` is the way to save. |

`readonly-newer` comes about in two ways:

- **The page was loaded with newer data.** `store.readonly` is true. The store shows what this app understands of the data and refuses every change. The engine does not link, save or draft. Every `file` method that would change something fails with `E_READONLY`, `downloadCopy()` and `discardDraft()` included; `unlink()` and `snapshots()` still answer.
- **The linked file became newer while the page was open** (another tab or device saved with a newer app). Saving stops, `reload-required` is emitted, and `status.error.code` is `E_NEWER_SCHEMA`. The store still accepts changes, which go to a draft; `downloadCopy()` and `mergeFrom()` still work; `link`, `pickAndLink`, `open`, `saveNow`, `saveAs`, `newWorkspace`, `overwrite` and `updateApp` reject with `E_READONLY`. Reloading the page is the way out. (`unlink()` also leaves the state, for `unlinked`; this app can then not link that file again.)

### 5.2 Linking

**`file.link(handle)`** first asks the browser whether the file may be written without a question (`queryPermission`; a handle without that method counts as granted, one whose answer throws as not granted) (P2).

**Not granted:** nothing is read from the file and nothing is written to it. The file the tab was linked to until now is let go, the state becomes `needs-permission` with the new file's name in `status.fileName`, and the promise resolves with that status. Unsaved changes go to a draft meanwhile. `reconnect()`, called from a click, then asks the browser and links the file by the table below.

**Granted:** the engine reads the file and decides, first match wins:

| What is in the file | Result |
| --- | --- |
| No data block, or a data block that is not a Planfile workspace | Rejects with `E_NOT_PLANFILE`. Nothing changes. |
| Data with a schema newer than this app | Rejects with `E_NEWER_SCHEMA`. (An older schema with no migration to this one: `E_MIGRATION`.) |
| Exactly the data text this page was loaded with, or last read or wrote | Links. Nothing is merged. Saves if the workspace is dirty. |
| The same workspace (the same `docId`, not `null`) in another state | Keeps a snapshot, merges the file into memory (one change event with the origin `merge`, then number repair), links, and saves if memory now holds more than the file. |
| Anything else: another `docId`, or no `docId` on either side | Rejects with `E_DIFFERENT_DOC`. `open()` is the way to load another workspace. |

It resolves with the status once the first save, if one was needed, has been tried. A save that failed does not reject the link: the status then says `error` or `needs-permission`. Other rejections: `E_VALIDATION` when the argument is not a handle, `E_READONLY` in `readonly-newer`, and whatever `getFile()` throws (a `DOMException` such as `NotFoundError`). A rejected `link` leaves the tab as it was, linked to the file it had. The app code in the file plays no part: a file whose build differs from the running app links normally, and a save never rewrites it (P3).

**`file.pickAndLink()`** calls `showOpenFilePicker`, asks for write permission while the click still counts, and then calls `link`. When the user refuses that question the result is `needs-permission`, as above. It rejects with `E_STATE` when the browser has no picker, and with the browser's `AbortError` when the user closes the picker.

**Remembered files (P1).** After a successful link the handle is stored in the IndexedDB database `planfile-handles`, under the workspace's `docId` and the file's name. It stays there when the tab moves on to another file (`link`, `open`, `saveAs`, `newWorkspace`), so that a page loaded from the first file later still finds it; only `unlink()` removes it. When a page boots, the engine uses a remembered handle only if its name is the page's own file name and the file still holds exactly the data text the page was loaded with. (In Chrome all `file://` pages share one storage area; without both checks a copy of a file would write into the original.) If the browser still grants access, the page is `linked` before `ready`; if not, it is `needs-permission`.

**`file.reconnect()`** asks the browser for permission on the waiting file (`requestPermission`). It must be called from a click. It rejects with `E_STATE` in any state but `needs-permission`, and with whatever `requestPermission` throws. When the browser refuses, it resolves with the unchanged status. When the browser grants, what follows depends on how the engine came to wait:

| The engine waits since | `reconnect()` then |
| --- | --- |
| `link` or `pickAndLink` with a file that was not granted | Links the file as `link` does: every row of the table above applies, the merge and the rejections included. When it rejects, the tab ends `unlinked` (`unsupported` without pickers), with its unsaved work in memory and in the draft. |
| Boot, for a remembered file | Links, if the file still holds exactly the data text the page was loaded with. Otherwise it rejects with `E_DIFFERENT_DOC` and the tab is `unlinked`; `link` the file again to merge it, if it still holds this workspace. |
| `open` with a file that was not granted, or a write or a look at the linked file that failed for lack of permission | Enters `linked` and saves what is unsaved. |

It resolves with the status.

**`file.unlink()`** lets go of the file, linked or waiting, removes its remembered handle, and resolves with the status: `unlinked`, or `unsupported` in a browser without pickers. Unsaved changes stay in memory and go to a draft.

```js browser
const status = await planfile.file.link(handle)
status.state                              // → 'linked'
status.fileName                           // → 'planfile.html'
status.dirty                              // → false
await planfile.file.link(notesHandle)     // rejects E_NOT_PLANFILE
await planfile.file.link(otherHandle)     // rejects E_DIFFERENT_DOC
await planfile.file.link('planfile.html') // rejects E_VALIDATION
planfile.file.status.fileName             // → 'planfile.html'
await planfile.file.reconnect()           // rejects E_STATE
const after = await planfile.file.unlink()
after.state                               // → 'unlinked'
```

A file the browser has not granted, and the click that grants it:

```js browser
const waiting = await planfile.file.link(lockedHandle)
waiting.state                             // → 'needs-permission'
waiting.fileName                          // → 'planfile.html'
planfile.store.tx('Add board', (t) => t.create('board', { name: 'Made while waiting' }))
planfile.file.status.dirty                // → true
const status = await planfile.file.reconnect()   // in a real page: from a click
status.state                              // → 'linked'
status.dirty                              // → false
```

**A file on a WebDAV server** (`docs/DECISIONS.md` 43). When the page was loaded over http(s) from a server that takes writes by WebDAV, boot links the file at the page's own address; the state is then `linked` without a click, in any browser. `file.server` says what an interface needs to know, as a new object on every read:

| Field | Value |
| --- | --- |
| `at` | `{ host, address, own, cloud }` while the linked file is on a server, else `null`. `own`: it is the file this page was loaded from. |
| `offer` | `'yes'` when the server of this page takes writes, `'auth'` when it may after a sign-in, else `null`. |
| `host` | The server this page came from. |
| `address` | The address this workspace was connected to last, or `''`. |

**`file.connectServer({ address, user, password, how })`** links to a file on a server and resolves with the status. Without `address` it is the page's own file. `how` is `'link'` (the default: the file holds this workspace), `'open'` (show what the file holds instead, as `open` does) or `'create'` (write this workspace to an address that has no file yet). It rejects as `link`, `open` and `saveAs` do, with `E_VALIDATION` for an address that cannot be used, and with the server codes of [section 8](#8-errors). `file.unlink()` lets go of a server too; the page's own server is then not linked at boot until `connectServer()` is called again. In `needs-permission`, `file.reconnect()` from a click lets the browser ask for the sign-in of the page's own server; for another address call `connectServer` with a new password.

**A file in Dropbox or Google Drive** (`docs/DECISIONS.md` 44) is linked in the same way; `file.server.at` then has `cloud: 'dropbox'`, `'drive'`, `'nextcloud'` or `'s3'` (the last two: `docs/DECISIONS.md` 46), and `address` is `''`. `file.server.waits` is `null`, or `{ code, message, service }` when the page could not reach the file it belongs to at load; `file.retryCloud()` tries again.

`file.cloud` is the sign-in: `services` (`[{ id, name, fields }]`), `info(id)` (`{ ready, signedIn, known, app }`; `known`: something is kept for it in this browser), `begin(id, { key, secret })` (resolves with `{ url, code, show(), finish(code, signal) }`: `show()` opens the page of the service and needs a click; `finish()` ends the sign-in, with the code the person pasted when `code` is `''`), `list(id)` (`[{ id, name, modified, used, second, … }]`; `used`: this page saves into it, or is about to connect to it; `second`: it is the second place), `look(id, file)` (reads a file without connecting: `{ rev, name, cards, savedAt, same }`, where `same` means that it is this workspace), `remove(id, { id, rev })` (deletes that version of a file, in Drive into the trash; `E_STATE` for the file this page uses, `E_SERVER_MOVED` when it was changed since `look()`), `visit(page)` (opens a page of Google's console on which the app for Drive is made: `'project'`, `'api'`, `'consent'`, `'scopes'`, `'audience'` or `'clients'`; needs a click), `signOut(id)` (the keys stay) and `forget(id)` (the keys go too, and what `anyway` allowed).

**`file.connectCloud({ service, how, file, name, anyway, home })`** makes a file there the main place, for a page that has no file on this computer. Beside such a file use `connectSecond` (`docs/DECISIONS.md` 58). It links to a file there and resolves with the status. `how` is `'link'` or `'open'` with `file` out of `list()`, or `'create'` with the `name` of a new file. S3 storage that takes no notice of `If-Match` is refused with `E_SERVER_CARELESS`, whose `info.file` is the file it was found out with; `anyway: true` uses such storage all the same, from then on in this browser (`docs/DECISIONS.md` 55). `home: true`, with `how: 'open'`: the connected file on this computer, in which nothing was made yet (`file.blank`), takes that workspace in and stays the main place, with the storage as the second one; `E_STATE` when there is no such file. `file.unlink()` also makes the page forget it.

**From a storage to the file on this computer:** `link()`, `pickAndLink()` and `saveAs()` with a local file make the storage that was the main place the second one, by themselves. The local file is merged when it holds this workspace, takes it in when nothing was made in it yet, and is refused with `E_DIFFERENT_DOC` otherwise. While it may not be written, `link()` rejects with `NotAllowedError` and the storage stays the main place.

**A second place** (`docs/DECISIONS.md` 57). While the page saves into a file, wherever that is, it can save into one more in Dropbox, Google Drive, Nextcloud or S3. It goes there about ten seconds after the last change and is looked at every half minute; what other devices saved there is merged into the workspace and goes on into the main file. The main file never waits for it, and `file.status` says nothing about it. One second place for each workspace, remembered in this browser.

| Call | What it does |
| --- | --- |
| `file.second` | `null`, or `{ cloud, host, id, name, state, savedAt, error }`. `state`: `'saved'`, `'behind'` (changes follow), `'saving'`, `'signin'`, `'paused'` (a person is needed; the file is left as it is) or `'error'` (it tries again by itself). `savedAt`: when the two were last equal, to the minute. A `status` event says that it changed. |
| `file.connectSecond({ service, how, file, name, anyway, old })` | Saves there too, and resolves with `file.second`. `how`: `'link'` with `file` out of `list()`, which has to hold this workspace, or `'create'` with a `name`. `anyway` as for `connectCloud`. Rejects with `E_STATE` without a main file, or for the main file itself; after any failure the second place is the one it was. |
| `file.retrySecond({ old })` | Looks and saves there now; resolves with `file.second`, also when that failed. |
| `file.leaveSecond()` | Saves there no longer. The file stays as it is. `file.unlink()` does this too. |

`E_STALE` means that this workspace and that file were apart for longer than `purgeDays`, and the file holds live records from before then that are not here: new, or deleted here so long ago that this is forgotten. `info` is `{ entries, cards, since }`. Nothing is merged or written until `old` says what to do with them: `'merge'` takes them in, `'delete'` marks them as deleted, for every other device too. The rest of the file is merged either way, and both sides are kept as snapshots first.

### 5.3 Saving

While `linked`, the engine saves by itself (S6): a change schedules a write 400 ms later; changes that keep coming force a write 2,000 ms after the first unsaved one; a change that arrives during a write is written 250 ms after it finishes. A save that a timer asked for gives way when another save came to an end while it waited its turn on the queue; what that one left unsaved goes out 250 ms after it. When the page is hidden or left, the pending save is flushed.

A save:

1. writes nothing when the content in memory equals the file's content (S7): an idle app never touches the file. Stamps are content, so a change followed by its undo is still a change and is written, once;
2. looks at the file first, and merges any outside change before writing (S2, [5.4](#54-outside-changes));
3. sets the header: `rev` one more than the larger of memory and disk, `savedAt`, `savedBy`, `hlc`;
4. puts the new data text and the title into the file text it last read, leaving every other character alone;
5. checks that the text about to be written holds exactly the intended data (S3), writes it in one atomic step (S4), and reads it back. A failed or interrupted write leaves the old file intact.

**`file.saveNow()`** flushes the pending save, without giving way as a timer's save does, and resolves with the status when it is done. Where saving is not possible (`unlinked`, `needs-permission`, `unsupported`) it writes the draft at once instead. It resolves with the status even when the write failed; it rejects only with `E_READONLY`. Bind it to Ctrl+S.

**When a write fails (S8)** the workspace stays dirty, an `error` event is emitted, the draft is written, and the state becomes `error` (retrying) or, for a permission failure, `needs-permission` (no retries: the user has to click).

**Leaving the page (S9).** With unsaved changes, the engine first writes the draft; the browser's "leave this page?" question appears only when that was not possible.

**Two tabs on one file (W6).** Each write is surrounded by a Web Lock where the browser has them, and each tab merges what the other wrote. Both tabs end with the same content and no edit is lost, with or without locks.

```js browser linked
const seen = []
const off = planfile.on('status', (s) => seen.push(s.state + (s.dirty ? ' dirty' : ' clean') + (s.saving ? ' saving' : '')))
planfile.store.tx('Add card', (t) => t.create('card', { list: 'l_todo', title: 'New card' }))
planfile.file.status.dirty      // → true
const status = await planfile.file.saveNow()
off()
status.dirty                    // → false
seen                            // → ['linked dirty', 'linked dirty saving', 'linked clean']
const again = await planfile.file.saveNow()   // nothing changed: nothing is written
again.lastSavedAt === status.lastSavedAt      // → true
```

### 5.4 Outside changes

While `linked` and visible, the engine looks at the file every second, and again whenever the window gets the focus or the tab becomes visible (W1). A hidden tab does not look; it catches up when it is shown. A change is noticed through the file's modification time and size.

| What the engine finds | What it does |
| --- | --- |
| The same text | Nothing. |
| No readable data block | Someone may be half-way through writing. It looks again on every poll; after 10 seconds it enters `conflict` and emits `error` (W2). |
| A newer schema | Stops saving and enters `readonly-newer` ([5.1](#51-status-and-states)) (W4). |
| A different workspace (another `docId`) | Enters `conflict` with `E_DIFFERENT_DOC`. It neither merges nor writes. The one exception is a workspace that had no `docId` when the page loaded: two tabs on a fresh file each make one, and the one in the file is adopted. The exception ends once the file has held this tab's `docId`, untouched, for about ten looks. |
| The same content | Takes the file's text as the new starting point for saves; memory is untouched (W3). |
| Other content, **with the header the engine last saw** | A hand edit: something that does not maintain the header changed the data. The engine adopts it: changed values get a fresh stamp, new records get their stamps, and a record whose line is gone is deleted. Then it merges (W5). An adopted edit beats an unsaved edit to the same field in this tab (G11). |
| Other content, **with another header** | Another Planfile writer saved: another tab, the command-line tool, a sync tool bringing another device's copy. The engine merges, field by field; nothing missing from the file is treated as deleted (G9). |

Whenever the app code in the file is no longer the code it was, with or without a change to the data, the engine emits `app-changed`.

A merge reaches the interface as one change event with the origin `external`. Values that an unsaved local edit lost are written to the journal first ([5.5](#55-the-conflict-journal)). The engine then saves only if memory holds something the file does not. After a hand edit it always does, once, because the new stamps must reach the file; after another writer's save that already holds everything, it does not write.

There is no "which version do you want?" question. The merge decides, the same way on every device, and the journal records what lost.

**Leaving `conflict` (W7).** Once the file is readable again and holds this workspace, the engine merges and carries on. **`file.overwrite()`** forces the issue: it keeps a snapshot of what the file holds now (when that can be read and is not simply what the engine last saw), and then writes a complete new file from the running app and the data in memory. Whatever the file held and memory does not is gone from the file, and the app code in the file becomes the running app's. It resolves with the status; a failed write shows there, not as a rejection. It rejects with `E_STATE` when no file is linked (`unlinked`, `needs-permission`) and with `E_READONLY`.

### 5.5 The conflict journal

`planfile.journal` is an array of `{ at, id, field, kept, discarded, source }`: at time `at`, a merge kept the value `kept` for `field` of record `id` and discarded the value `discarded` that this tab held. Each entry is also emitted as a `conflict` event, just before the change event of the merge. The journal holds the last 200 entries and is not kept across reloads.

| `source` | The merge was with | What is recorded |
| --- | --- | --- |
| `disk` | an outside change to the linked file | only unsaved local edits that lost: values that differed from what the file last held |
| `link` | a file being linked | the same |
| `draft` | a restored draft | the same |
| `merge` | `file.mergeFrom()` | every value this tab held (other than "no value") that lost |

Counters (`ws.cardSeq`) are never recorded. A save from another tab that simply brings newer values therefore leaves the journal empty.

**A buried edit.** When the other side deleted a record that this tab had an unsaved edit on, the deletion wins: the record becomes a tombstone that still holds the edit. The journal records this as one entry for the field `deleted`, with `kept: true` and `discarded: false`. Restoring the record brings the edit back into view. (A deletion of a record this tab had not touched is not recorded, except by `mergeFrom`, which records every deletion the other copy brings in this form.)

In the example an outside writer removes a card's line from the file while this tab has an unsaved rename of that card:

```js browser linked
const { extractDataText, parseDataText, serializeData } = planfile.core
const heard = new Promise((resolve) => planfile.on('conflict', resolve))
planfile.store.tx('Rename card', (t) => t.update('c_docs', { title: 'Write the docs' }))

const text = await (await handle.getFile()).text()     // the outside writer: a hand edit that
const dataText = extractDataText(text)                 // removes the line and leaves the header alone
const data = parseDataText(dataText)
data.records = data.records.filter((r) => r.id !== 'c_docs')
const writable = await handle.createWritable()
await writable.write(text.replace(dataText, serializeData(data)))
await writable.close()

const entry = await heard
Object.keys(entry)                  // → ['at', 'id', 'field', 'kept', 'discarded', 'source']
entry.id                            // → 'c_docs'
entry.field                         // → 'deleted'
entry.kept                          // → true
entry.discarded                     // → false
entry.source                        // → 'disk'
planfile.journal.length             // → 1
planfile.store.get('c_docs')        // → undefined
planfile.store.tx('Restore card', (t) => t.restore('c_docs'))
planfile.store.get('c_docs').title  // → 'Write the docs'
```

### 5.6 Drafts

While the workspace is dirty and cannot be saved (`unlinked`, `needs-permission`, `error`, `conflict`, `unsupported`, or `readonly-newer` after the file became newer), the engine keeps the unsaved data text as a draft in `localStorage`, at most once a second, on `saveNow()`, and when the page is hidden or left (K1). A draft above 1,000,000 characters goes to the IndexedDB database `planfile-drafts`. A successful save removes the draft (K2).

**Where the draft is kept.** The key follows the file, so that the page which is loaded next finds it:

- `planfile:draft:<docId>` once the file holds a `docId`. "The file" is the linked file as the engine last read or wrote it, or the text the page was loaded with when nothing was ever linked.
- `planfile:draft:new:<page address>` while the file holds none: a fresh file that has never been saved. The `docId` the workspace gets in memory with its first edit does not change the key; the first save into the file does, and a draft that is still needed then moves to the new key. (A file without a `docId` that `open()` brought into the tab is not the page's own file: its draft goes under the `docId` its first edit mints.)

An interface never reads these keys. They matter for one thing: every copy of a workspace opened in the same browser profile shares the `docId` key, so a draft made in one copy is offered in the other too.

When a page boots, and after `open()`, the engine looks for a draft of the workspace (K3). A page whose file holds a `docId` looks under that key; when a booting page finds nothing there, it also looks under its `new:` key and takes a draft whose data carries the same `docId` (a draft written before the file's first save). One that would change nothing is deleted silently. Any other is announced with `draft-found` and waits: the engine never restores a draft unasked. Until it is restored or discarded, new drafts include it and a save does not remove it.

A draft found under the `new:` key by a file that still has no `docId` comes from the same fresh file, so its `docId` is not compared: it is merged even when an edit made before the decision has given the workspace another `docId`, and the workspace keeps the `docId` it has.

| Member | Does |
| --- | --- |
| `file.draft` | `{ at, baseMatches }` for the waiting draft, or `null`. `at` is when it was written. `baseMatches` is `false` when the draft was made on another version of the file than the one now loaded. |
| `file.restoreDraft()` | Merges the draft into the workspace as one change (origin `merge`; not undoable). Resolves with `{ changes, conflicts }`: the number of records changed and of journal entries made. The result is saved, or drafted, like any other change. Rejects with `E_STATE` when no draft is waiting. |
| `file.discardDraft()` | Deletes the draft. Resolves with nothing. |

The example ran on a page that had been reloaded after an unsaved rename of the workspace:

```js browser draft
planfile.file.draft.baseMatches            // → true
typeof planfile.file.draft.at              // → 'string'
planfile.store.get('ws').name              // → undefined
const result = await planfile.file.restoreDraft()
result                                     // → { changes: 1, conflicts: 0 }
planfile.store.get('ws').name              // → 'Typed before the reload'
planfile.file.draft                        // → null
planfile.file.status.dirty                 // → true
await planfile.file.restoreDraft()         // rejects E_STATE
```

### 5.7 Snapshots

The engine keeps copies of the data text in the IndexedDB database `planfile-snapshots` (K4): before a migration, before merging another file (`link`, `mergeFrom`), before `updateApp`, before `overwrite` (the text being replaced), at the first save of a session and at most once every 10 minutes of saving after that. It keeps the newest 20 per workspace.

| Method | Does |
| --- | --- |
| `file.snapshots()` | Resolves with the snapshots of this workspace, newest first: `[{ id, docId, at, reason, size }]`. `reason` is `save`, `merge`, `migration`, `update-app` or `overwrite`; `size` is the length of the data text. An empty array when storage is unavailable. Snapshots that this page kept before the workspace had a `docId` (the migration snapshot of a file that was never saved) have `docId: null`; they are listed too, until the page is reloaded. After that they are still stored and `restoreSnapshot(id)` still takes their id. |
| `file.restoreSnapshot(id)` | Makes the live records equal to the snapshot's, in one undoable transaction (label `'Restore snapshot'`). Records made since are deleted, records deleted since are restored, counters are not lowered. Resolves with the number of records changed. Rejects with `E_NOT_FOUND` for an unknown id, `E_DIFFERENT_DOC` for a snapshot of another workspace, and `E_READONLY` on a read-only store. |

```js browser linked
const snaps = await planfile.file.snapshots()
snaps.length                 // → 1
snaps[0].reason              // → 'save'
Object.keys(snaps[0])        // → ['id', 'docId', 'at', 'reason', 'size']
planfile.store.tx('Delete card', (t) => t.remove('c_docs'))
await planfile.file.restoreSnapshot(snaps[0].id)    // → 1
planfile.store.get('c_docs').title                  // → 'Write docs'
planfile.store.undo()                               // → { applied: 1, skipped: 0 }
planfile.store.get('c_docs')                        // → undefined
await planfile.file.restoreSnapshot('no-such-id')   // rejects E_NOT_FOUND
```

All browser storage is best effort (K5). When `localStorage` or IndexedDB is unavailable the engine keeps working without drafts, snapshots or remembered files, and emits `storage-unavailable` once.

### 5.8 Other files

**`file.downloadCopy()`** builds a complete file from the running app and the current data, hands it to the browser as a download named after the workspace (`<name>.html`; `Planfile.html` for a workspace without a name), and returns the file's text. It is synchronous, works in every browser and in every state, and changes nothing: a dirty workspace stays dirty. It throws `E_READONLY` when the page was loaded with newer data. Like a save, it checks the text it built before handing it out (S3), for an unchanged workspace as for a changed one, and throws `E_SERIALIZE` without downloading anything when that text would not give its data back. Only a page from a hand-made file, whose styles or script spell the data block's marker, gets that.

**`file.downloadText(name, text, type)`** hands the browser a text as a download, for a list or a report that another program reads: `downloadText('Hours.csv', text, 'text/csv')`. It is no copy of the workspace. It changes nothing, works in every state, a read-only one included, and returns the file name, without the characters a name cannot hold.

**`planfile.folder(name)`** is a folder on this computer that an app fills with files that do not belong into the workspace, such as receipts. The person chooses where, and in it the app has a folder called `name` and writes nowhere else. The same name gives the same object. The browser remembers the choice for this workspace, under its `docId`, as it does with the file (P1). The workspace holds paths and never the place: on another computer the folder is somewhere else, or not there, and a page has to say so.

- `state` is `'none'` (nobody has chosen one), `'ready'`, `'prompt'` (known, and the browser wants a click first, as after a new start), `'lost'` (not there now, such as a drive that is not connected) or `'unsupported'` (Firefox, Safari and phones). `ready()` settles with it once the remembered one was looked at, and `onChange(listener)` tells of changes and returns a function that ends it. `place` is the name of what was chosen, or `null`.
- `choose()` opens the picker, beside the linked file when it is on this computer, and `allow()` asks the browser to let the page in again. Both need a click and resolve with whether it worked. `forget()` ends the use of it, and what is in it stays.
- `save(path, blob)` writes a file. `path` is a list, the folders on the way and the name: `save(['2027', '2027-01-15 Fontshop.pdf'], blob)`. It resolves with where the file is, `'2027/2027-01-15 Fontshop.pdf'`: without the characters a name cannot hold, and with a number when the name is taken. **Nothing is ever overwritten or deleted.** The same bytes under the same name are the same file. It is read back in its length before the promise resolves, and a write that fails leaves nothing behind.
- `file(path)` resolves with the `File`, or with `null` when there is none, also for a path that would lead out of the folder. `list()` resolves with the paths of all files in it.
- `download(path, blob)` hands the file over as a download, for a browser without folders, and returns its name. `show(path, file)` opens a PDF or a picture in a tab, and returns `false` for any other kind: a web page from somebody else could run something. It needs a click.

What needs the folder rejects with `E_STATE` while there is none or the browser asks, and with the browser's own error when the disk refuses.

**`file.saveAs({ separate, handle })`** writes a complete file (the running app and the current data) into another file and links to that one. The file that was linked before is left as it is. Without `handle` it calls `showSaveFilePicker`.

- Without `separate`, the new file is another copy of the same workspace: the same `docId`. The two can be merged later.
- With `separate: true` the copy gets a new `docId` and is a workspace of its own from then on. A change event with the label `'docId'` and no changes is emitted.

It resolves with the status. It rejects with `E_STATE` when there is no picker and no `handle`, `E_VALIDATION` when `handle` is not a handle, `E_READONLY`, the browser's `AbortError` when the picker is closed, and with the write's own error when the file cannot be written (the `docId` is then put back). `saveAs` and `newWorkspace` do not ask about permission and never wait in `needs-permission`: they write first, and a handle the browser has not granted makes them reject with the browser's `NotAllowedError`, the tab staying linked to the file it had. (A handle fresh from `showSaveFilePicker` is granted.)

**`file.newWorkspace(name, { handle })`** makes an empty workspace with the given name and a new `docId`.

- With a picker or a `handle`: the file is written, unsaved work of the current workspace is kept as its draft, the new workspace replaces the current one in this tab (a change event with the origin `load`; undo is cleared), and the engine links to the new file. Resolves with the status.
- In a browser without pickers, and with no `handle`: the new file is downloaded and the promise resolves with **the file's text**. The tab keeps the workspace it had.

`name` must be valid for the workspace's `name` field (a string), otherwise `E_VALIDATION`. No name, or an empty one, gives an unnamed workspace whose title is `Planfile`. When the new file cannot be written the promise rejects with the write's error and the tab keeps the workspace it had. Closing the picker rejects with the browser's `AbortError`.

```js browser linked
const status = await planfile.file.newWorkspace('Second workspace', { handle: newHandle })
status.state                               // → 'linked'
status.fileName                            // → 'copy.html'
planfile.store.get('ws').name              // → 'Second workspace'
planfile.store.list('board').length        // → 0
planfile.store.header.rev                  // → 1
planfile.store.canUndo                     // → false
await planfile.file.newWorkspace(201, { handle: newHandle })   // rejects E_VALIDATION
const after = await planfile.file.overwrite()   // rewrites the whole file from the running app
after.state                                // → 'linked'
```

**`file.open(handle)`** replaces the workspace in this tab with the file's (P4). Unsaved work is first kept as a draft of the old workspace, where a page loaded from the old file will find it. Then the file is loaded (a change event with the origin `load`; undo is cleared), the engine links to it, looks for a draft of that workspace, and saves if loading had to migrate or repair anything. Without an argument it calls `showOpenFilePicker` and asks for write permission while the click still counts. It resolves with the status and rejects like the first two rows of the linking table, plus `E_VALIDATION`, `E_STATE` (no picker) and `E_READONLY`.

Two cases to know:

- **The browser has not granted write access to the file.** `open` reads first, so the workspace is loaded all the same; the state is then `needs-permission` at once, not `linked`, and `reconnect()` from a click finishes the link.
- **The file holds exactly what the tab already holds** (the tab's own file, opened again). Undo and redo are cleared like after any load, and one change event with the origin `load` and no changes says so. The file engine sends it, to `planfile.on('change', …)` only ([4.5](#45-change-events)), and only when there was something to undo or redo.

```js browser linked
const seen = []
planfile.on('change', (e) => seen.push(e.origin + ', ' + e.changes.length + ' changes'))
planfile.store.canUndo                    // → true
const status = await planfile.file.open(handle)   // the file this tab is linked to, unchanged
status.state                              // → 'linked'
seen                                      // → ['load, 0 changes']
planfile.store.canUndo                    // → false
await planfile.file.open(handle)          // nothing to undo this time: no event
seen.length                               // → 1
```

```js browser
const status = await planfile.file.open(lockedHandle)   // readable, but not granted for writing
status.state                              // → 'needs-permission'
status.fileName                           // → 'planfile.html'
(await planfile.file.reconnect()).state   // → 'linked'
```

**`file.mergeFrom(handleOrText)`** merges another copy of this workspace into it: the conflict copy a sync tool left behind, a backup, a download (N4). It takes a handle, the text of a file, or a data text. It keeps a snapshot first, merges (one change event with the origin `merge`), repairs card numbers, and resolves with `{ changes, conflicts }`. The result is then saved, or drafted, like any other change. A merge cannot be undone; the snapshot is the way back. It rejects with `E_VALIDATION` (neither a handle nor a text), `E_NOT_PLANFILE`, `E_NEWER_SCHEMA`, `E_MIGRATION`, and `E_DIFFERENT_DOC` when the other file is another workspace. A copy that has no `docId` yet is accepted.

**`file.updateApp(sourceText, { force })`** replaces the app code in the linked file with the app of another Planfile file and keeps the data (`docs/SPEC.md` section 12.3). `sourceText` is the whole text of that other file.

**`file.downloadCopy({ app })`** downloads this workspace with the app of the file text `app` instead of this page's own. It throws what `updateApp` throws for a text it cannot use.

**`planfile.updates`** (`docs/DECISIONS.md` 45) knows about new versions. `info` is `{ current, version, newer, put, auto, at }`: the version this page runs, the latest release (or `null`), whether that is newer, whether its notice was put away, whether the page looks by itself, and when GitHub last answered. `check()` asks now; `load()` resolves with `{ version, build, text }`, whose `text` is a source for `updateApp`; `show(what)` opens a page of the project: `'notes'` (the release, the default), `'home'` or `'report'`; `putAway()`; `setAuto(on)`. The event `update` says that `info` may have changed.

1. It checks the source: it must have both code blocks, a build id and a schema at least as new as the data's. An older build is refused unless `force` is true; "older" is judged against the app in the file, not the running page, and the schema check comes first and cannot be forced. The same build is accepted, and handled like any other: the file is written and `reload-required` is emitted. (The command-line `update-app` writes nothing in that case.)
2. It keeps a snapshot.
3. It writes the source's app with this workspace's data and title, through the normal save path.
4. It emits `reload-required` with `{ reason: 'app-updated' }` and resolves with the status.

The page keeps running the old app, and keeps saving into the new file, until it is reloaded. The new app migrates the data when it boots. It rejects with `E_STATE` unless the state is `linked` or `error`, or when the file cannot be written at the moment; with `E_NOT_PLANFILE` (the source lacks a code block, a build id or a schema, or spells the data block's marker more than once, which no file Planfile wrote does), `E_NEWER_SCHEMA` (the source app is older than the data) or `E_OLDER_BUILD` for an unsuitable source; with `E_READONLY`; and with the write's own error, in which case the state is unchanged.

```js browser linked
const text = planfile.file.downloadCopy()
planfile.core.extractDataText(text) === planfile.core.serializeData(planfile.store.data())   // → true

const { parseDataText, serializeData } = planfile.core
const copy = parseDataText(serializeData(planfile.store.data()))   // the data as plain JSON
copy.records.push({ id: 'c_phone', type: 'card', list: 'l_todo', title: 'Added on the phone' })
const merged = await planfile.file.mergeFrom(serializeData(copy))
merged                                             // → { changes: 1, conflicts: 0 }
planfile.store.get('c_phone').title                // → 'Added on the phone'
planfile.store.canUndo                             // → true
await planfile.file.mergeFrom(otherHandle)         // rejects E_DIFFERENT_DOC
// canUndo is still true: a merge is not an undo step, and it leaves the steps that were there
```

```js browser linked
const docId = planfile.store.docId
const status = await planfile.file.saveAs({ separate: true, handle: newHandle })
status.state                                // → 'linked'
status.fileName                             // → 'copy.html'
planfile.store.docId === docId              // → false
await planfile.file.link(handle)            // rejects E_DIFFERENT_DOC
const opened = await planfile.file.open(handle)
opened.fileName                             // → 'planfile.html'
planfile.store.docId === docId              // → true
planfile.store.canUndo                      // → false
```

```js browser linked
let reason = null
planfile.on('reload-required', (e) => { reason = e.reason })
const source = await (await appHandle.getFile()).text()   // another Planfile file: the new app
const status = await planfile.file.updateApp(source)
status.state     // → 'linked'
reason           // → 'app-updated'
planfile.version // → '2026.12.5'
```

## 6. planfile.core

Eight pure functions from `src/core`, for an interface that wants to inspect or compare workspace data. They work on plain data objects of the shape `docs/FORMAT.md` describes and never touch the store or the file. Use `store.data()` to get the current data.

| Function | Returns | Throws |
| --- | --- | --- |
| `parseDataText(text)` | The data object a data text holds, as parsed: nothing is repaired or checked beyond the top level. Accepts any layout. | `E_NOT_PLANFILE` |
| `serializeData(data)` | The data text, in the canonical layout: the header line, then one record per line in file order. | |
| `extractDataText(html)` | The data text inside a file's text, or `null` when there is no data block. | |
| `renderFile({ css, js, build, schema, title, dataText })` | The text of a complete file. `css`, `js` and `dataText` go in verbatim; `title` and `build` are HTML-escaped. | |
| `keyBetween(a, b)` | An ordering key strictly between two keys; `null` is an open end. | `E_ORDER` |
| `mergeData(a, b, { force })` | `{ data, report }`: the two copies joined by the rules of `docs/FORMAT.md` section 13. | `E_DIFFERENT_DOC`, `E_MIGRATION` |
| `adoptExternal(base, disk, stamp)` | `disk` with a stamp on every difference from `base` that has none: the treatment a hand edit gets. | |
| `diffData(from, to)` | The changes that turn one data object into the other, in the shape of a change event's `changes`. | |

Notes:

- `mergeData` is commutative, associative and idempotent on content. It refuses two different non-null `docId`s unless `force` is true, and two different schemas always (`E_MIGRATION`). It does not repair card numbers. `report` is `{ changes, onlyA, onlyB }`: `changes` has one `{ id, field, winner, tie, a, b }` for every field whose values differed on a record both sides hold (`winner` is `'a'` or `'b'`; `tie` is true when the stamps were equal); `onlyA` and `onlyB` are the ids of records only one side has.
- `adoptExternal` takes a stamp, not a time: a string that is newer than every stamp in both copies (`docs/FORMAT.md` section 6). A record of `base` that is missing from `disk` comes back deleted. Only use it where the rule of [5.4](#54-outside-changes) applies: `disk` must be `base` plus hand edits.
- `keyBetween` throws `E_ORDER` when `a` is not below `b` or when a key is not one this scheme makes. The store does this work in `t.move`; an interface rarely needs it.

```js node
const { parseDataText, serializeData, extractDataText, renderFile, keyBetween } = window.planfile.core
const dataText = serializeData(store.data())
dataText.split('\n')[1]                            // → '"records":['
parseDataText(dataText).records.length             // → 8
parseDataText('{"format":"something else"}')       // throws E_NOT_PLANFILE
const html = renderFile({ css: 'body{}', js: 'void 0', build: '0.1.0+0123456789ab', schema: 1, title: 'A & B', dataText })
extractDataText(html) === dataText                 // → true
html.includes('<title>A &amp; B</title>')          // → true
extractDataText('<p>not a workspace</p>')          // → null

keyBetween(null, null)    // → 'a0'
keyBetween('a0', null)    // → 'a1'
keyBetween(null, 'a0')    // → 'Zz'
keyBetween('a0', 'a1')    // → 'a0V'
keyBetween('a1', 'a0')    // throws E_ORDER
```

```js node empty
const { mergeData, adoptExternal, diffData } = window.planfile.core
const header = { format: 'planfile', schema: 1, docId: 'w_example', rev: 1, savedAt: null, savedBy: null, hlc: '0my11a96x00aaaa' }
const a = { ...header, quarantine: [], records: [
  { id: 'c_1', type: 'card', list: 'l_1', pos: 'a0', title: 'Fix login', c: '0my11a96x00aaaa' },
  { id: 'c_2', type: 'card', list: 'l_1', pos: 'a1', title: 'Write docs', c: '0my11a96x00aaaa' },
] }

// Another device renamed c_1, marked it done and added c_3, and saved: its changes carry stamps.
const b = { ...header, rev: 2, hlc: '0my11a9af00bbbb', quarantine: [], records: [
  { id: 'c_1', type: 'card', done: true, list: 'l_1', pos: 'a0', title: 'Fix the login page', c: '0my11a96x00aaaa', fu: { done: '0my11a9af00bbbb', title: '0my11a9af00bbbb' } },
  { id: 'c_2', type: 'card', list: 'l_1', pos: 'a1', title: 'Write docs', c: '0my11a96x00aaaa' },
  { id: 'c_3', type: 'card', list: 'l_1', pos: 'a2', title: 'Only in b', c: '0my11a9af00bbbb' },
] }
const { data, report } = mergeData(a, b)
data.records.map((r) => r.title)      // → ['Fix the login page', 'Write docs', 'Only in b']
data.rev                              // → 2
report.onlyB                          // → ['c_3']
report.changes.map((c) => c.field + ': ' + c.winner)   // → ['done: b', 'title: b']
report.changes[1]                     // → { id: 'c_1', field: 'title', winner: 'b', tie: false, a: 'Fix login', b: 'Fix the login page' }
mergeData(a, { ...b, docId: 'w_other' })                // throws E_DIFFERENT_DOC

// A hand edit of `a`: the header untouched, a title changed, the line of c_2 removed, a line typed in.
const edited = { ...header, quarantine: [], records: [
  { id: 'c_1', type: 'card', list: 'l_1', pos: 'a0', title: 'Fix login today', c: '0my11a96x00aaaa' },
  { id: 'c_new', type: 'card', list: 'l_1', title: 'Typed in' },
] }
const adopted = adoptExternal(a, edited, '0my11b00000' + '0ext')
adopted.records.find((r) => r.id === 'c_1').fu     // → { title: '0my11b000000ext' }
adopted.records.find((r) => r.id === 'c_2').deleted   // → true
adopted.records.find((r) => r.id === 'c_new').c    // → '0my11b000000ext'
adopted.records.find((r) => r.id === 'c_new').pos  // → 'a2'

diffData(a, adopted).map((c) => c.kind + ' ' + c.id + ' ' + c.fields.join(','))   // → ['update c_1 title', 'delete c_2 deleted', 'create c_new list,pos,title']
```

## 7. Events

`planfile.on(event, fn)` adds a listener and returns a function that removes it. A listener that throws is reported with `console.warn` and does not disturb the engine or the other listeners.

| Event | When | Payload |
| --- | --- | --- |
| `ready` | Once, when boot has finished. A listener added later never hears it: use `planfile.whenReady`. | The status, as `file.status` gives it. |
| `change` | After every change to the store, and once from the file engine: when `file.open()` loaded a file that changed nothing but cleared undo or redo. | The change event of [section 4.5](#45-change-events). |
| `status` | Whenever a field of `file.status` has changed. | The status. |
| `error` | A write failed (every attempt, retries included); the linked file became unusable (`conflict`); watching the file failed (once per run of failures); boot could not finish looking for a draft or a remembered file. | `{ code, message, cause }`. `code` is an engine code or a `DOMException` name; `cause` is the error object. |
| `conflict` | A merge discarded a value this tab held, or buried an unsaved edit under a deletion. Not the same thing as the `conflict` state, which is announced by `status` and `error`. | The journal entry: `{ at, id, field, kept, discarded, source }` ([5.5](#55-the-conflict-journal)). |
| `app-changed` | The app code in the linked file was replaced from outside (another tab's `updateApp`, the command-line tool, a newer copy from a sync tool). | `{ build }`: the build id now in the file, or `null` if it cannot be read. |
| `reload-required` | This app must not go on as it is. | `{ reason }`: `'newer-schema'` (the linked file now has a newer schema; saving has stopped) or `'app-updated'` (`updateApp` replaced the app in the file). |
| `draft-found` | A draft of unsaved changes exists that would change the workspace: at boot, and after `open()`. | `{ at, baseMatches }`, the same as `file.draft`. |
| `clock-skew` | The data holds a stamp more than 24 hours ahead of this device's clock. Emitted once, until the skew has gone. Checked at boot, after every merge, when an outside writer changed nothing in the linked file but its header, and after `open()`. | `{ stamp, at }`: the highest stamp seen, and the time now (ISO 8601). |
| `storage-unavailable` | `localStorage` or IndexedDB failed. Emitted once per page load. | `{ message }`. |

**Events raised during boot** (`draft-found`, `clock-skew`, `storage-unavailable`, a `status`) are held back and delivered right after `ready`, before `whenReady` resolves. A listener added after that reads `file.status` and `file.draft` instead.

```js
planfile.on('status', (status) => showStatus(status))
planfile.on('draft-found', (draft) => offerDraft(draft.at, draft.baseMatches))
planfile.on('conflict', (entry) => showConflict(entry))
planfile.on('reload-required', (e) => askToReload(e.reason))
planfile.on('app-changed', (e) => askToReload('new app ' + e.build))
planfile.on('error', (e) => showError(e.code, e.message))
```

## 8. Errors

Every error the engine raises on purpose is a `PlanfileError`: an `Error` whose `name` is `'PlanfileError'`, with a stable string `code`, a `message` for people, and sometimes `info`, an object with the ids or fields involved. The class is not on `window.planfile`; test `err.code`.

| Code | When |
| --- | --- |
| `E_NOT_PLANFILE` | A text is not a workspace: no data block, not JSON, `format` is not `planfile`, `schema` is not a whole number, `records` or `quarantine` is not a list. From `core.parseDataText`, `file.link`, `file.open`, `file.mergeFrom`; from `file.updateApp` when the source lacks a code block, a build id or a schema, or spells the data block's marker more than once; in `planfile.bootError`; in `status.error` when the linked file is unreadable. |
| `E_NEWER_SCHEMA` | The data's schema is newer than the app: `file.link`, `file.open`, `file.mergeFrom`; `file.updateApp` when the source app is older than the data; in `status.error` after the linked file became newer. |
| `E_MIGRATION` | Data with an older schema and no migration to the app's schema: `file.link`, `file.open`, `file.mergeFrom`, and `planfile.bootError` for the page's own data. Also `core.mergeData` on two copies with different schemas. |
| `E_DIFFERENT_DOC` | Two different workspaces: `file.link`, `file.mergeFrom`, `file.restoreSnapshot`, `core.mergeData`; `file.reconnect` when the remembered file no longer matches the page, or when the file that waited for its click turns out to hold another workspace; in `status.error` when the linked file now holds another workspace. |
| `E_VALIDATION` | A value the store cannot accept: a wrong kind, a name that is not a type, field or id, `deleted` in a patch, conflicting arguments to `t.move`, removing `ws`, a `tx` without a function. Also a `file` method given something that is not a handle, and an invalid name for `file.newWorkspace`. |
| `E_NOT_FOUND` | No live record has the id given to `t.update` or `t.move` (or to their `before` or `after`); no record at all has the id given to `t.remove` or `t.restore`; `file.restoreSnapshot` with an unknown id. |
| `E_REQUIRED` | `t.create` without a required field; `t.update` clearing a required field or `pos`; `t.move` with `parent: null`. |
| `E_REF` | A `ref` field, a new member of a `set` field, or the `parent` of a move names no live record of the right type. |
| `E_EXISTS` | `t.create` with an id that a record, live or deleted, already has. |
| `E_READONLY` | A change to a read-only store; a writing `file` method in `readonly-newer` ([5.1](#51-status-and-states)). |
| `E_STATE` | The operation is not possible now: a transaction inside a transaction, `t` used after its transaction, a store method called inside a transaction; a picker method in a browser without pickers; `file.reconnect` outside `needs-permission`; `file.overwrite` with no linked file; `file.updateApp` without a linked, readable file or while the file cannot be written; `file.restoreDraft` with no draft; `file.restoreSnapshot` when a record has another type in the snapshot than it has now. |
| `E_ORDER` | `core.keyBetween` given keys that are out of order or not of its scheme. The store handles this itself by rebalancing. |
| `E_SERIALIZE` | The engine's own check of the text it was about to write failed (S3). Nothing was written and the draft is kept. Appears in `status.error` and the `error` event for a save and for `file.overwrite`; `file.saveAs` and `file.newWorkspace` reject with it and `file.downloadCopy` throws it. It means a bug in the engine, or a page from a hand-made file whose styles or script spell the data block's marker. |
| `E_OLDER_BUILD` | `file.updateApp` with a source whose build is older than the file's, without `force`. |
| `E_SERVER_AUTH` | A server wants a sign-in, or did not accept it. In `status.error` the state is `needs-permission`. |
| `E_SERVER_REFUSED` | A server does not allow the request, does not speak WebDAV, or accepted a file and did not store it. |
| `E_SERVER_GONE` | There is no file at the address. |
| `E_SERVER_MOVED` | The file changed during the write. A save deals with it itself; `connectServer` with `how: 'create'` rejects with it when there is a file already. |
| `E_SERVER_FULL`, `E_SERVER_DOWN` | No room on the server; no answer, or a server that cannot answer now. |
| `E_SERVER_CARELESS` | An S3 storage takes no notice of `If-Match`, so two devices could overwrite each other. |
| `E_SERVER_TAG` | A server at a typed address does not show the page a strong ETag. |
| `E_STALE` | The second place was away for longer than deleted records are remembered, and holds old ones that are not here: `file.connectSecond`, and `file.second.error`. |
| `E_USAGE`, `E_IO` | The command-line tool only (`docs/AGENTS.md`): a wrong command line; a disk failure the operating system gave no code for. |

Errors that are not `PlanfileError`s also reach the interface, from the browser. They have a `name` and no string `code`: `AbortError` when the user closes a picker (not a failure; ignore it), `NotAllowedError` and `SecurityError` for refused permission (`file.saveAs` and `file.newWorkspace` reject with it when their handle is not granted; `link` and `open` answer `needs-permission` instead), `NotFoundError` for a file that was moved or deleted, `QuotaExceededError` for a full disk. In `status.error` and in the `error` event, `code` holds that name. To handle both kinds:

```js
try {
  await planfile.file.pickAndLink()
} catch (err) {
  if (err.name === 'AbortError') return            // the picker was closed
  if (err.code === 'E_DIFFERENT_DOC') return offerToOpenInstead()
  showError(err.code || err.name, err.message)
}
```

## 9. The test seam

The app has one seam for tests (`docs/SPEC.md` section 10.1). If `window.__planfileTest` exists when the app script runs, the engine uses its `handleStore` in place of the IndexedDB database of remembered handles:

```js
handleStore.get(key)            // → a handle or undefined
handleStore.put(key, handle)
handleStore.delete(key)
```

Each method may answer directly or with a promise. `key` is `<docId>\u001f<file name>`, with the text `null` for a workspace that has no `docId` yet; when the `docId` under the linked handle changes (the first save of a fresh file writes the one its first edit minted; `saveAs({ separate: true })` given the very handle object the tab is linked to makes a new one), the engine stores the handle under the new key and deletes the old one. It deletes a key at no other time but in `unlink()`. A handle the seam returns is used only if its `name` is the page's file name and its file holds the data text the page was loaded with, exactly as for a real remembered handle.

The seam exists because a test's fake handle cannot be stored in IndexedDB. With it, a test can hand a freshly loaded page a handle that needs permission (here `fakeHandle` is such a fake, made before the app boots, whose `queryPermission` answers `'prompt'`):

```js seam
window.__planfileTest = {
  handleStore: {
    get: (key) => window.fakeHandle,
    put: (key, handle) => undefined,
    delete: (key) => undefined,
  },
}
```

The page then boots in `needs-permission` with the fake's name in `status.fileName`, and `file.reconnect()` links it. No seam is needed for the same thing after boot: `link` and `open` take such a handle directly and answer `needs-permission` ([5.2](#52-linking)).

Everything else a test needs is the public surface above: tests pass handles to `link`, `open`, `saveAs` and `newWorkspace` instead of clicking pickers. The helpers the browser tests install in the page (`window.__t`, the fake handle of `tests/lib/fake-handle.mjs`) belong to the test harness, not to the app; `docs/INTERNALS.md` describes them.

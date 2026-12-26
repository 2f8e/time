# Planfile internals: module contracts

This file fixes the interfaces between modules so they can be written in parallel. `docs/SPEC.md` says **what** the engine must do; this file says **which module does it and with what signature**. If the two disagree, the spec wins; tell the coordinator.

## Rules for everyone working in this repo

- Read `docs/SPEC.md` sections 3 and 5.1 first. They hold the environment and module rules.
- Shell: never pipe through `head` or `tail` (it hangs here). `cp` is interactive: use `/bin/cp -f`. `cat` is aliased: read files with the Read tool. Keep shell commands short. Use absolute paths.
- Touch only the files you were assigned. If you need a change in someone else's file, make the smallest possible `Edit` (never rewrite the file), and say so in your final report.
- Do not run `git` commands that change anything. The coordinator commits.
- Source modules (`src/**`, `tests/lib/next-migration.js`) obey spec 5.1: single-line `import { a, b as c } from './x.js'` only; `export function`, `export async function`, `export const`, `export class` only; no default exports, no `export { }` lists, no dynamic import, no top-level await, no cycles. The text `</script` and `<!--` must never appear in `src/**` (write `'</scr' + 'ipt>'`).
- `src/core` is pure: no `window`, `document`, `navigator`, `localStorage`, `indexedDB`, `Date.now()`, `new Date()` without an argument, or `Math.random()`. Time and randomness come in as `now` (function returning ms) and `rand` (function returning [0,1)).
- No dependencies. Node built-ins only in `tools/` and `tests/`.
- Unit tests: `tests/unit/m<N>-<topic>.test.mjs`, standalone scripts using `tests/lib/assert.mjs` (`const t = suite('name')`, `t.ok`, `t.eq`, `t.throws`, `await t.rejects`, `t.done()` as the last statement). Run one with `node tests/unit/<file>`. Name each assertion after the rule it proves where one applies, for example `t.eq(a, b, 'G3 tie resolves to larger JSON')`.
- Finish only when your own tests pass. Report: files written, rules covered by tests, anything you could not do, every edit to a file you did not own.

## Already written (read them, do not rewrite)

`src/core/version.js`, `errors.js` (`PlanfileError(code, message, info)`), `env.js`, `json.js` (`cmp`, `stableStringify`, `sameValue`, `escapeForScript`, `freezeDeep`, `hashText`, `escapeHtml`), `clock.js`, `ids.js`, `registry.js`, `record.js`, `migrate.js`, `tests/lib/assert.mjs`, `tests/lib/next-migration.js`, `src/app/main.js` (placeholder).

## Data shapes

- **Raw data**: what `JSON.parse` of the data text gives. `{ format, schema, docId, rev, savedAt, savedBy, hlc, ...unknownHeaderKeys, records: [...], quarantine: [...] }`. Records are whatever the file held.
- **Normalised data**: same header; `records` is an array of canonical frozen records (`canonRecord`), each valid per R8/R9; `quarantine` is an array of verbatim entries. Records may still lack `c` or `pos`.
- **Filled data**: normalised data in which every record has `c` and every ordered record has `pos`. The store, `mergeData` and `serializeData` work on filled data.
- **Header** = every key except `records` and `quarantine`. **Bookkeeping** = `rev`, `savedAt`, `savedBy`, `hlc`. **Content** = everything else (F13).
- A fresh workspace: `rev` 0, `savedAt` null, `savedBy` null, `hlc` = `SEED_STAMP`, `docId` null, one record `{ id: 'ws', type: 'workspace', c: SEED_STAMP }`.

## Error codes

`E_NOT_PLANFILE`, `E_NEWER_SCHEMA`, `E_MIGRATION`, `E_DIFFERENT_DOC`, `E_VALIDATION`, `E_NOT_FOUND`, `E_REQUIRED`, `E_REF`, `E_READONLY`, `E_ORDER`, `E_SERIALIZE`, `E_EXISTS` (id already used), `E_STATE` (operation not possible in the current file state), `E_OLDER_BUILD`, `E_USAGE` (CLI).

## src/core/order.js

```js
export function keyBetween(a, b)      // a, b: key or null. Returns a key strictly between. Throws PlanfileError('E_ORDER') if a >= b or either key is not one this scheme can extend.
export function keysBetween(a, b, n)  // n ascending keys strictly between a and b, short and evenly spread. keysBetween(null, null, n) is what a rebalance uses.
```
Rules R5, R6. Fractional indexing, base 62 (`0-9A-Za-z`, code-unit order), integer part with a length-prefix letter (`a0` … `az`, `b00` …; `Zz` downwards for prepends), fraction never ending in `0`. First key: `keyBetween(null, null) === 'a0'`.

## src/core/format.js

```js
export const BOOKKEEPING                  // ['rev', 'savedAt', 'savedBy', 'hlc']
export const HEADER_ORDER                 // ['format', 'schema', 'docId', 'rev', 'savedAt', 'savedBy', 'hlc']
export function emptyData(schema)         // a fresh workspace (filled data), see "Data shapes"
export function parseDataText(text)       // → raw data. Normalises \r\n, trims. Throws E_NOT_PLANFILE when it is not JSON, `format` is not 'planfile', `schema` is not an integer, or `records` is not an array. A missing `quarantine` becomes [].
export function headerOf(data)            // plain object of all header keys
export function sameHeader(a, b)          // true when every header key is equal (bookkeeping included). Rule G9.
export function sortRecords(records)      // new array in F9 order (compareRecords from registry.js)
export function serializeData(data)       // filled data → data text, exactly F8 to F12. Uses recordLine() so unchanged records cost nothing (S10). Quarantine entries are written as escapeForScript(JSON.stringify(entry)).
export function contentKey(data)          // a string equal for two data objects exactly when their content is equal (F13): like serializeData but without the bookkeeping keys
export function locateDataBlock(html)     // { start, end } of the block body, or null (F2, indexOf only)
export function extractDataText(html)     // the body with \r\n normalised and trimmed, or null when there is no block
export function spliceFile(html, dataText, title)   // replace the block body (F3) and the first <title> before it (F5); every other character untouched. Throws E_NOT_PLANFILE when there is no block.
export function renderFile({ css, js, build, schema, title, dataText })   // the canonical file text, exactly the layout in spec 6.1
export function extractParts(html)        // { css, js, build, schema (integer), title } or null. css: text of the style element with id planfile-css; js: text of the script element with id planfile-js (ends at the LAST closing script tag in the file)
export function titleOf(data)             // the workspace name from the `ws` record, or 'Planfile'
```
Header line (F8, F12): the seven `HEADER_ORDER` keys in that order (missing ones written as `null`), then unknown header keys in code-unit order, then a comma and newline. The template lives inside this module as string pieces, because `renderFile` must run in the browser and in Node; there is no `src/shell.html` (recorded in `docs/DECISIONS.md`). F7 must hold: the build calls `renderFile`.

## src/core/normalise.js

```js
export function normaliseData(raw)        // → { data, problems, changed }
export function fillMissing(data, stamp)  // → { data, changed }
export function quarantineReason(entry)   // why an entry would be quarantined on its own, or null if it looks valid
```
- `normaliseData` applies R8 and R9. `data` is normalised data. A record goes to quarantine whole when: it is not a plain object; `id` fails `isId`; `type` fails `isTypeName`; the id repeats an earlier record's; a key other than the reserved ones fails `isFieldName`; `c` is present and fails `isStamp`; `fu` is present and is not an object of field-name → stamp; a known field fails `normaliseValue`. Existing `raw.quarantine` entries are kept first, in order; newly quarantined records are appended verbatim.
- `problems`: `[{ where: 'quarantine', id, reason, entry }]` for every quarantine entry (old ones use `quarantineReason(entry)`, else `duplicate id <id>: a record has it` when a live record has the entry's id, else `quarantined earlier`; the duplicate wording is added by `store.problems`).
- `changed` is true when any value was repaired (`fixed`), any record was newly quarantined, or the `ws` record had to be added. If no record has id `ws`, add `{ id: 'ws', type: 'workspace', c: SEED_STAMP }`.
- `fillMissing` applies R10: a record without `c` gets `c = stamp`; an ordered record (per `isOrdered(type)`) without `pos` gets a key after the last sibling (siblings: same type, same value of `parentField(type)`), with `fu.pos = stamp` when the record already had a `c`. Returns new canonical records; untouched records keep their identity.

## src/core/merge.js

```js
export function mergeData(a, b, { force = false } = {})   // filled data × 2 → { data, report }
export function adoptExternal(base, disk, stamp)          // → filled data
export function diffData(from, to)                        // → changes
```
- `mergeData`: rules G1 to G8. Field set for a record on both sides = `fieldNames(a) ∪ fieldNames(b)`. Value = `valueOf`, stamp = `stampOf`. A side that neither holds a value for a field nor has an `fu` stamp for it later than its own `c` is silent and never overrides the other side (G2 as amended; `docs/DECISIONS.md` entry 9). `report.onlyA` / `onlyB` are arrays of ids. `rule: 'max'` fields: the larger value (null counts as smaller than any number) and the later stamp. Same id with different `type` (hand edits only): the record whose `recordLine` is larger wins whole. Header: G5; other content header keys present on one side are kept, on both sides the larger `stableStringify` wins; `savedAt` and `savedBy` come from the side with the larger `rev` (ties: the larger `stableStringify`). Result records are canonical and in F9 order; a record that comes out identical to an input record should be that same object. `report = { changes: [{ id, field, winner: 'a' | 'b', tie, a, b }], onlyA, onlyB }`, one entry per field whose values differed on a record present on both sides.
- `adoptExternal`: rule G10. `base` is filled data; `disk` is normalised data whose records may lack `c`; `stamp` is one stamp newer than everything (the caller makes it, client `0ext`). For a disk record that exists in base and lacks `c`, take base's `c` and `fu` first. Then every field whose value differs from base while its effective stamp does not gets `fu[field] = stamp`. A disk record not in base and lacking `c` gets `c = stamp`. A base record missing from disk is added as base's record with `deleted: true` and `fu.deleted = stamp` (a base record already deleted is added unchanged). Ordered records still lacking `pos` are filled as in `fillMissing`.
- `diffData`: `[{ id, type, kind, fields, before, after }]`, comparing by `recordLine`. `kind`: `create` (absent → present), `delete` (`deleted` became true), `restore` (`deleted` became false), `update`, `purge` (present → absent). `fields` lists changed field names (value or stamp). `before`/`after` are the records or null.

## src/core/store.js

```js
export function createStore({ data, clock, now, rand, readonly = false })
```
`data` is filled data. Implements spec section 8 (T1 to T9), 7.7 (R12, R13), 7.8 (R14), R7, R11. `store.get` returns canonical frozen records, so read fields with `valueOf(rec, field)` (also exposed as `store.value(rec, field)`). Beyond the spec's list the store has:

```js
store.header                       // plain copy of the header
store.docId                        // minted as makeId('w', now, rand) by the first transaction that changes anything (F12)
store.setBookkeeping({ rev, savedAt, savedBy, hlc })   // after a save; no event, no version change; E_READONLY in a read-only store
store.setDocId(id)                 // content change: raises version, emits a change event with no record changes
store.applyData(data, origin)      // make the store equal to filled `data` (records, quarantine, content header; rev and hlc become the larger). ONE change event carrying diffData(old, new). Records whose line is unchanged keep their identity. Undo stack untouched. Observes all stamps on the clock. Returns the changes.
store.load(data)                   // applyData with origin 'load', then clears undo and redo
store.replaceLive(data, label)     // K4: one undoable local transaction after which the live (not deleted) records equal data's live records
store.contentKey()                 // contentKey(store.data()), memoised per store.version
store.tx(label, fn, { coalesce, origin })   // origin defaults to 'local'; only 'local' transactions are undoable
```
- Change event: `{ origin, label, changes }` with changes shaped as `diffData` gives them.
- `t.create(type, fields, { id })`: validates with `normaliseValue` (failure → `E_VALIDATION`), checks required fields (`E_REQUIRED`) and that refs point at live records of the right type (`E_REF`); an ordered record with no `pos` is appended to its siblings; a card gets `num`/`cardSeq` (7.8). Unknown types and unknown fields are allowed (R1) as long as names pass `isTypeName`/`isFieldName`. A patch value of `null` clears a field.
- `t.remove` cascades: board → its lists and views → their cards → their checks, comments and links. `t.restore(id)` also restores the records in this record's own subtree whose `deleted` stamp equals this record's (spec 7.7 "the same set").
- `t.move(id, { parent, before, after })`: `before: x` places the record immediately before sibling `x`; `after: x` immediately after; neither appends. R7 rebalance uses `keysBetween(null, null, n)`.
- `store.undo()` / `store.redo()` return `{ applied, skipped }` (T6). A created record is represented in the undo step by the single item `{ id, field: 'deleted', before: true, after: false }`.
- `store.maintain()` (origin `maintenance`): R12 removes records whose `deleted` stamp time is older than `purgeDays` days before `now()` (diff kind `purge`); R13 deletes cards archived longer than `archiveDays` (judged by `archivedAt`). Returns the number of records affected. Settings come from `ws.settings` with `SETTINGS_DEFAULTS`.
- `store.repairNumbers()` (origin `maintenance`): R14. Returns the number of cards renumbered.
- `store.adoptOrphans()` (origin `local`): R11.
- `store.problems`: `[{ where: 'quarantine', id, reason, entry }]` built with `quarantineReason`; an entry that is valid on its own but repeats the id of a live record is reported as `duplicate id <id>: a record has it`. `store.orphans()`: records.
- `store.list(type, { where, deleted = false, archived, orphans = false })`: `where` is `{ field: value }` (compared with `sameValue` against `valueOf`) or a function; `archived: true|false` filters on the `archived` field, undefined means both.
- In read-only mode every method that would change anything throws `E_READONLY` (T9).

## tools/build.mjs

- Entry module: `src/app/main.js`. The bundle holds every module reachable from it, each after its imports. Module variable: `__m_` + repo-relative path without `.js`, non-alphanumerics as `_` (`src/core/clock.js` → `__m_src_core_clock`).
- Output `dist/planfile.html`, written to a temp file and renamed (other processes build concurrently). `--out <file>` overrides the path. Calls `renderFile` from `src/core/format.js` with `dataText = serializeData(emptyData(SCHEMA))` and title `Planfile`.
- `--test-next`: rewrite `APP_VERSION` to `'9999.0.0'` and `SCHEMA` to the real value + 1 inside the bundled text of `src/core/version.js`; force-include `src/core/migrate.js` and `tests/lib/next-migration.js`; after those modules and before the entry module runs, emit `__m_src_core_migrate.migrations[<real SCHEMA>] = __m_tests_lib_next_migration.nextMigration`. The seed data keeps the variant's schema number. Default output for this variant: `dist/planfile-next.html`.
- Also export from `tools/build.mjs` (it must be importable without side effects when not run directly): `export async function buildHtml({ testNext = false, keepComments = false } = {})` returning `{ html, build, schema, unsure }`, and `export async function checkSources()` returning a list of rule violations.
- **The built file holds the code without its comments (rule B7, DECISIONS 40).** Comment the sources as freely as before: the comments cost nothing in the built file. The build leaves them out of the script and the CSS and changes nothing else. A line of code in the built file is the line of the source, character for character, less a comment before or after it. A line that held only a comment is gone. Where a comment stood between two pieces of code there is the white space that stood next to it, or one space, or a line break if the comment held one; in CSS a comment that touched text on both sides is now `/**/`. The only comments in the built script are the ones the bundler writes: `// <path>` above each module, and one `// --test-next …` line in the variant.
- **Tracing a line of the built file back to its source.** Go up from the line to the nearest line that reads `// <path>.js` (`// src/ui/board.js`): that is the file. Under it come `const __m_… = (() => {`, one line that holds all the imports of the module (if it has any), and then the module's own lines, in their order and unchanged, less the comment-only lines, down to `return { … };`. So search that file for the text of the line; if the text occurs more than once, the lines around it say which. Two things differ besides the comments: where an `import` statement stood there is a lone `;`, and the word `export` is gone. Line numbers do not carry over, the text does. The build knows the exact line (`stripJsComments(src).lines[i]` is the 1-based source line of line `i`, 0-based, of the text without comments) and uses it for its own messages: a build error names the source file and the source line, with or without comments. For a built file whose modules match their sources line for line, build with `--keep-comments`.
- **`--keep-comments`** (option `keepComments` of `buildHtml`, `bundleSources`, `checkBuild`, `intoFile`) bundles the sources as written. It goes with every other switch. The two builds have different build ids (B2 hashes the output) and the same `APP_VERSION`, so `--into` replaces one with the other without `--force`. The tests and `update-app` use the default build. The size limit of B4 is not applied to the build with comments (DECISIONS 41): `--check --keep-comments` prints its size and says so.
- **Where the build is not certain, it keeps the comments.** `tokenize(src)` returns `{ toks, errors, comments, unsure }`: `comments` are `{ s, e, nl }` (offsets; `nl`: it holds a line break), `unsure` the offsets of each `/` it could only guess at: after a `}`, after a `++` or `--` that is not plainly postfix, after `of`, `extends`, `break`, `continue` or `debugger`. A wrong guess could make the inside of a string look like a comment, so `stripJsComments` leaves every comment from the first such `/` to the end of the module, and the build prints `note: <file>:<line>: the comments are kept from this line to the end of the module …` on stderr (exit code 0; `buildHtml` and `checkBuild` return the notes as `unsure`). To get rid of the note, put the regular expression, or what stands before the `/`, in parentheses: `({ a: 1 }.a) / 2`, `for (const m of (/a/g)[Symbol.matchAll](s))`. The unit test fails if a source file has such a place, so in practice it is a test failure with the line in it.
- **The build checks its own work.** For every module it compares the tokens before and after (`firstTokenDifference`: kind, text and the line break before each token) and stops with `<file>:<line>: leaving the comments out changed the code` if they differ; then the whole bundle must parse, as before. An unterminated comment, string or template literal fails the build as `<file>:<line>: cannot be parsed: unterminated …`; in CSS an unterminated comment, string or `url(` as `<file>:<line>: cannot be read: unterminated …` (an unterminated CSS comment used to swallow every rule after it in silence). The forbidden texts of B3 are looked for in each CSS file as written and as it stands without its comments, so a tree builds both ways or neither.
- Also exported, for the tests: `stripJsComments(src)` → `{ text, lines, errors, unsure }`, `stripCssComments(src)` → `{ text, lines, errors }`, `firstTokenDifference(before, after)` → index or -1. `tests/unit/m0-build.test.mjs` runs over every file under `src/` (a new module is covered without a line of test): it parses both texts, compares the tokens, checks the line map, and asks the JavaScript engine to confirm what the tokenizer decided (every `/` it took for a division is replaced by `*`, every regular expression by another, a quote is put behind every comment opener: the module must still parse each time).

## tools/test.mjs and tests/lib

Spec 16.1. Also: before running, build `dist/planfile.html` and `dist/planfile-next.html` (unless `--no-build`). Files run as child processes (`node <file>`), default 4 jobs, default timeout 120 s per file. Files named `…-scale` hold the app to time limits, so they run last and one at a time, whatever `--jobs` says; give a new speed test such a name. Environment passed to tests: `PLANFILE_DIST` (absolute path of `dist/`). Only browser tests need Playwright: if none are selected, do not require it.

`tests/lib/server.mjs`:
```js
export async function startServer()   // → { port, origin, url(path), put(path, text, type?), get(path), close() }; HTTP PUT <path> also replaces an entry; unknown paths 404; text/html; charset=utf-8 by default
```

`tests/lib/browser.mjs`:
```js
export async function launch()        // → { browser, server, newContext(), close() }. Finds playwright-core via PLANFILE_PLAYWRIGHT, then NODE_PATH, then ~/planfile-pw/node_modules; exits with code 3 and a one-line reason when missing. server.put('/planfile.html', dist main) and '/blank.html' are preloaded.
export function distText(name = 'planfile.html')       // text of a file in dist/
export function fileWith(shellHtml, data)              // Node side: spliceFile(shellHtml, typeof data === 'string' ? data : serializeData(data), titleOf)
export async function openApp(ctx, url, { init, wait = true } = {})   // new page; records console errors and page errors in page.errors (array of strings); runs the in-page helper script and optional `init` (a function or string) before any page script; goto; when wait, waits for window.planfile and awaits planfile.whenReady if present
export async function publish(page, server, name = 'planfile.html', path = '/' + name)   // copy the OPFS file's current text to the server (spec 16.1 "standing in for a real file")
```
In-page helpers installed by `openApp` as `window.__t` (all async unless noted):
```js
__t.seed(name, text)          // create/overwrite an OPFS file
__t.read(name)                // its text
__t.write(name, text)         // an outside write: separate handle, createWritable, write, close
__t.handle(name)              // the OPFS FileSystemFileHandle
__t.link(name)                // planfile.file.link(await __t.handle(name))
__t.fake(name, text, opts)    // sync; a fake handle (see below)
__t.saved(timeoutMs = 5000)   // resolves when planfile.file.status is { state: 'linked', dirty: false, saving: false }
__t.until(fn, timeoutMs = 5000, label)   // polls fn() every 50 ms until truthy; rejects with label on timeout
__t.dataOf(htmlText)          // sync; JSON.parse of the data block
__t.sleep(ms)
```
Fake handle (`tests/lib/fake-handle.mjs` exports the source installed into the page): an object with `name`, `getFile()`, `createWritable()`, `queryPermission()`, `requestPermission()`, `isSameEntry()`; plus test controls: `.text` (current content, settable = outside write, bumps lastModified), `.writes` (count of successful closes), `.fail = null | 'close' | 'write' | 'NotAllowedError' | 'getFile'` (next operations reject; `'NotAllowedError'` rejects createWritable with a DOMException of that name), `.permission = 'granted' | 'prompt' | 'denied'`, `.onRequest = () => 'granted'`. `close()` replaces the text atomically; `abort()` discards. `lastModified` strictly increases on every content change.

## src/platform and src/app (milestones 5 to 7)

One owner writes these; the surface is spec sections 10, 11, 12.3 and 15 plus:

- `planfile.whenReady`: a promise that resolves after boot step 7 (draft lookup and remembered-handle check finished).
- `planfile.file.draft`: `{ at, baseMatches }` or null, so a late listener can still see `draft-found`.
- `planfile.file.status` is a fresh plain object on every read.
- Picker-less variants: `file.link(handle)`, `file.open(handle)`, `file.saveAs({ separate, handle })`, `file.newWorkspace(name, { handle })`, `file.mergeFrom(handleOrText)`, `file.updateApp(sourceText, { force })`, `file.downloadCopy()` (returns the file text as well as triggering the download).
- Test seam: `window.__planfileTest.handleStore` (spec 10.1).

Design notes for the persistence owner (worked out with the spec's author):

- Keep `disk = { text, stamp: { m, s }, header, data, key }`: the last file text read or written, its `lastModified`/`size`, its raw header, its data (filled) and `contentKey`. This is the **base**.
- `dirty` in `file.status`: clean is tied to BOTH the store version and the base key (the base can change while the store does not, as when a stale copy replaces the file). Never compute `contentKey` inside a transaction (T8).
- One queue (S1). Save task: maintenance if due → if `store.contentKey() === disk.key` stop → `getFile()`; stamp differs → run the outside-change routine, then re-check the key → build header (`rev = max(memory, disk) + 1`, `savedAt`, `savedBy = clock.client`, `hlc = clock.peek()`) → `spliceFile(disk.text, dataText, title)` → self-check (S3) → write (S4) → `getFile()` → new base.
- Outside-change routine (W2 to W5): read text; no parsable block → remember `brokenSince`, leave the stamp untouched so the next poll retries, and enter `conflict` once 10 s have passed; a readable file clears it. Migrate the disk data if its schema is older. `diskKey = contentKey(normalised disk)`, except that text which migration or normalisation had to change gets a key no store can have, so the workspace stays dirty until it is rewritten (spec 7.6, section 11). Equal to `disk.key` → W3. Otherwise `sameHeader(diskRawHeader, disk.header)` ? `adoptExternal(disk.data, normalised, clock.tick('0ext'))` : `fillMissing(normalised, clock.tick('0ext'))`; `mergeData(store.data(), that)`; journal the `report.changes` entries where an unsaved local edit lost (G12 as amended, DECISIONS 19); `store.applyData(merged, 'external')`; `store.repairNumbers()`; new base = the disk as read (key = `diskKey`); if `store.contentKey() !== diskKey`, write in the same task.
- W6: wrap each task that may write in `navigator.locks.request('planfile:' + docId, …)` when available.
- Remembered handle key: `<docId>\u001f<file name>`; re-store it after a save if `docId` was minted since linking.
- Draft key (K1 as amended, DECISIONS 29): `planfile:draft:<docId>` once the base (the file this page would boot from) holds a docId, `planfile:draft:new:<location.href>` while it holds none.

## Writing browser tests (milestones 5 to 7)

- Read `tests/lib/browser.mjs`, `tests/lib/fake-handle.mjs` and, as worked examples, `tests/browser/m6-save.test.mjs`, `tests/browser/m6-failure.test.mjs` and `tests/browser/m5-boot.test.mjs`. Follow their shape: `launch()`, contexts, `openApp`, `window.__t` helpers, `publish()` before a reload, `close()` before `t.done()`.
- Drive the engine through `window.planfile` (spec section 15) inside `page.evaluate`. The page served at `/planfile.html` uses the origin-private file `planfile.html` as its stand-in real file (spec 16.1). Outside writers are `__t.write(name, text)`; build outside texts in the page with `planfile.core` (`extractDataText`, `parseDataText`, `serializeData`) or in Node with `tests/lib/browser.mjs` `fileWith` and `src/core`.
- File name: `tests/browser/m<N>-<topic>.test.mjs`. Name each assertion after the rule it proves, e.g. `G9 stale copy deletes nothing`.
- Build before running: `node tools/build.mjs` and `node tools/build.mjs --test-next`, then `node tests/browser/<file>`. Other engineers build at the same time; builds are atomic and deterministic. If a build fails because someone is mid-edit, wait a minute and retry.
- No sleep longer than 5 seconds in total per wait; prefer `__t.until(...)`. Tests that need time to pass (retry back-off, 10-minute snapshot spacing, 24-hour maintenance) use Playwright clock control (`page.clock`) installed before the app boots.
- A test must be stable: run your file 5 times in a row, and once through `node tools/test.mjs <filter>` (parallel load), before you report.
- Prove the test can fail: in a scratch copy OUTSIDE the repo (never in the repo), break the feature and check that an assertion goes red.
- If a test fails because the engine disagrees with `docs/SPEC.md`: that is an engine bug. Small and obvious → fix it with ONE minimal `Edit` in `src/` (re-read the exact lines immediately before editing, because other engineers are editing the same files; never rewrite, reformat or move code), then re-run `m5-boot`, `m6-save`, `m6-failure` and your own files, and report the fix (file, function, what, why). Not small, or you are unsure the spec means what you think → do not change the engine; keep the failing assertion exactly as the spec demands, and report it precisely (steps, what happened, what the spec says, where in `src/` you think the cause is). Never weaken, skip or delete an assertion to get green.
- Do not edit other test files, `tests/lib/*` (except a small additive helper, reported), or docs.

## Persistence as built: facts every test writer needs

These are the choices the persistence implementer made where the spec was silent or unsafe. Tests assert these; they are recorded in `docs/DECISIONS.md` too.

- **A hand edit costs one write.** A pure hand edit is adopted and then saved once more, because the new `0ext` stamps must reach disk. After that one write the file is stable.
- **Boot events are held.** Events raised during boot step 6 (`draft-found`, `clock-skew`, `storage-unavailable`, a `status`) are delivered right after `ready` and the workbench mount, before `planfile.whenReady` resolves. A test that needs them hooks `window.planfile` in `init` (see `tests/browser/m5-boot.test.mjs`) or reads `file.draft`.
- **Linking table row 5 is literal.** A page whose docId is null or self-minted that links a file already holding another docId gets `E_DIFFERENT_DOC`. Publish before opening a second page on the same file, or use `open()`.
- **docId adoption.** While a workspace was loaded without a docId, a different docId found in the linked file is adopted and then merged (two tabs minting ids from one pristine file). The window closes after about 10 quiet looks at a file that holds our docId. A page that booted with a docId never adopts: it goes to `conflict` with `E_DIFFERENT_DOC`.
- **Read-back after a write (S5, W6).** `written()` reads the text back and treats a text that is not ours as an outside change; the next two polls compare text even when the stamp is unchanged.
- **Journal (G12) is narrow.** Disk, link and draft merges journal only unsaved local edits that lost (values that differed from the base). `mergeFrom` journals every non-null memory-side loss. Counter fields are never journaled. `source` is `disk`, `link`, `draft` or `merge`.
- **beforeunload (S9).** The handler first writes the draft synchronously and asks the browser only when that fails.
- **Maintenance** runs only when a save is actually going to happen.
- **The first-save snapshot** holds the data text being written, not the previous disk text.
- **Return values.** `saveNow()` resolves with the status even after a failed write and rejects only with `E_READONLY`; in `needs-permission` it only drafts. `mergeFrom()` and `restoreDraft()` resolve `{ changes, conflicts }`. `restoreSnapshot()` resolves the change count. `downloadCopy()` is synchronous. `unlink()` returns to `unsupported` when there are no pickers. `reconnect()` outside `needs-permission` rejects `E_STATE`.
- **Error codes.** `status.error.code` and the `error` event code are the PlanfileError code or the DOMException name (`NotAllowedError`), never a number.
- **`updateApp`** accepts a source with the same build, needs a linked readable file, and rejects without changing state if the write fails.
- **Remembered handle with docId null** is stored under `null\u001f<name>` and re-keyed once the docId is minted.
- **Boot error page.** `window.planfile` is only `{ version, build, schema, bootError, on, whenReady }`; the download link has `data-test="download-data"`.
- **Booted read-only.** Every writing method, including `downloadCopy()` and `discardDraft()`, rejects with `E_READONLY`.
- **Undecided drafts.** A found draft that was neither restored nor discarded is not removed by a save; new drafts are written merged with it.
- **`open()` and `newWorkspace()`** park unsaved work under the OLD workspace draft key; it surfaces when a page boots from that old file.
- **Undo never makes a workspace clean.** An undo is a new transaction with a new stamp, and stamps are content (F13), so change + undo costs one write. On a pristine page the minted docId stays as well.
- **Poll failures.** A non-permission poll failure emits one `error` event and leaves the state `linked`; the next save attempt moves it to `error`.
- **Lock names.** `planfile:file:<name>` while the base has no docId, `planfile:<docId>` after.
- **Not yet exercised by anyone before this wave:** the S3 failure branch, K4 pruning and 10-minute pacing, 24-hour maintenance, S8 intervals past 3 s.

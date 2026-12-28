# Planfile engine: build specification

Spec version 2, 2026-12-24. "Planfile" is a working name (decision D1).

## 0. How to use this document

You are building the engine of a new, standalone project-management app. You have none of the conversation that produced this spec, so everything you need is here.

**Set up first:**

1. Create the project directory named in decision D2 and run `git init` in it.
2. Copy this file into it as `docs/SPEC.md`. It was written at `/home/necro/code/offidia/docs/planfile-engine-spec.md`. From then on `docs/SPEC.md` is the copy you work from.

**Then:**

- Build in milestone order (section 17). Each milestone ends with one command that must exit 0.
- Words in capitals (MUST, MUST NOT, SHOULD, MAY) are requirements in the usual sense.
- Keep `docs/PROGRESS.md` up to date: one checkbox per rule in this spec, ticked when a test proves it. A resumed session starts by reading it.
- When this spec is silent, choose the simplest behaviour that keeps the rules in sections 6, 9 and 10, and record the choice in `docs/DECISIONS.md`.
- When this spec is wrong (an API does not behave as described), prove it with a failing probe, write the finding in `docs/DECISIONS.md`, and adapt. Do not silently weaken a rule.

**Goal statement** (what "done" means): `node tools/test.mjs` exits 0 with zero `FAIL` lines, `node tools/build.mjs --check` exits 0, every box in `docs/PROGRESS.md` is ticked, and the documents listed in section 16.6 exist.

**Rule prefixes.** Each rule has an id that is unique in this document:

| Prefix | Subject | Section |
| --- | --- | --- |
| D | Decisions | 2 |
| B | Build | 5 |
| F | File format | 6 |
| R | Records | 7 |
| T | Transactions and the store | 8 |
| G | Merge | 9 |
| P | Linking to a file | 10.3 |
| S | Saving | 10.4 |
| W | Watching for outside changes | 10.5 |
| K | Drafts and snapshots | 10.6 |
| N | New files and browsers without pickers | 10.7 |
| V | Versions | 12 |
| C | Command-line tool | 13 |

Milestones are written M0 to M7.

## 1. What this is

Planfile is a project-management app that lives in one HTML file. The file holds the app and the data. Opening it in a browser shows the workspace; in Chrome or Edge the app writes changes back into the same file as you work. There is no server, no account and no install.

It is modelled on [offidia](https://github.com/cr545l/offidia) (MIT), a note-taking app built the same way. Planfile does projects and leaves documents to offidia. A kanban plugin for offidia already exists at `/home/necro/code/offidia/plugins/kanban/main.js`; its user interface will be ported onto this engine later (section 18). That port is not part of this goal.

**The engine** is everything under the user interface:

1. the file format and a build that produces the single HTML file;
2. a record store with transactions, change events and undo;
3. a merge function, so two copies of a workspace can be combined without losing work;
4. file persistence: linking to the file on disk, safe saves, noticing outside changes, drafts when saving is impossible;
5. boot, schema migrations and replacing the app code in an existing file;
6. a command-line tool that reads and changes workspace files, for scripts and coding agents;
7. a plain "workbench" screen that exercises all of it, and the test suite.

### 1.1 Why an engine first

The plugin hit three walls that came from living inside another app: a 256 KB cap on one board, undo that could not hear keystrokes, and whole-board overwrites when two devices saved. The engine exists to remove those. Its three hard problems are a save path that can never corrupt the file, a data shape that merges, and a way for outside tools to edit the data safely. Get those right before any real interface exists.

The intended way to use two devices is to let an ordinary file-sync tool (Syncthing, Dropbox, a shared drive) carry the HTML file. The merge rules make that safe: when the file changes underneath a running app, the app merges instead of overwriting.

### 1.2 Non-goals for this goal

- The product interface (boards with drag and drop, card dialog, filters). Only the workbench in section 14.
- Attachments, images and any binary data.
- Network sync built into the app (cloud drives, peer to peer). WebDAV, Dropbox, Google Drive, S3 and Nextcloud were on this list and have been added since: `docs/DECISIONS.md` 43, 44 and 46.
- Mobile apps, plugins, encryption or passwords, translations, an activity log, notifications.
- Rich documents. Card descriptions are stored as Markdown text and that is all.

## 2. Decisions baked in

The person who commissioned this did not confirm these. They are the recommended defaults. Change them here before starting; do not change them midway.

| # | Decision | Default |
| --- | --- | --- |
| D1 | Name and format id | Product "Planfile"; format id `planfile`; global `window.planfile` |
| D2 | Project directory | `/home/necro/code/planfile` (new; not the offidia folder) |
| D3 | Shape | One HTML file per workspace; a workspace holds many boards |
| D4 | Stack | Plain JavaScript (ES2022), no runtime dependencies, no framework, no TypeScript. Build and tests use Node built-ins only |
| D5 | Merge | Field-level last-writer-wins from day one. Cost: about 15% larger files |
| D6 | Browsers | Chrome and Edge on desktop save in place. Others can open, edit into a draft, and download a copy |
| D7 | Labels and members | Shared by the whole workspace, not per board |
| D8 | Version control | Commit at the end of each milestone as `M<n>: <summary>` |
| D9 | Licence | MIT. Reimplement offidia's ideas; if any offidia code is copied, keep its copyright notice |
| D10 | Record types in schema 1 | Boards, lists, cards, checklist items and labels are used now. Comments, members, sprints, links and saved views are defined now so later features need no migration, but nothing uses them yet. Delete them from section 7.5 if a narrower product is wanted |

## 3. Environment and working rules

- Machine: Linux under WSL2, Node 24.22. Windows Chrome is available for the manual checklist only.
- Shell habits that matter here: do not pipe command output through `head` or `tail` (it hangs on this machine); `cp` is interactive, so use `/bin/cp -f`; `cat` is aliased to another tool, so read files with your file-reading tool. Keep each shell command short.
- Windows Chrome cannot link files under `\\wsl.localhost\…`. Anything a human must open with the file picker goes under `/mnt/c/Users/necrogami/planfile-test/`.
- Automated browser tests use `playwright-core`, which is not committed. Find it through `PLANFILE_PLAYWRIGHT` (a `playwright-core` folder or a `node_modules` folder that contains it), then `NODE_PATH`. It is not installed anywhere durable on this machine, so install it outside the repo: `mkdir -p ~/planfile-pw && cd ~/planfile-pw && npm init -y && npm i playwright-core`. Chromium builds already exist in `~/.cache/ms-playwright`; if the installed `playwright-core` wants a different one, run `npx playwright-core install chromium` in that folder. `PLANFILE_CHROMIUM` overrides the browser path.
- Verified on this machine on 2026-12-24, in Chromium at `http://127.0.0.1` (first in version 156, then by the M0 probe in Playwright's Chromium 161): an origin-private file system handle supports `createWritable`; `close` replaces the file; `abort` leaves the file unchanged; `queryPermission` returns `granted`; a handle survives a round trip through IndexedDB; `showOpenFilePicker` and `navigator.locks` exist. Tests rely on this (section 16.3). M0 repeats the probe.

## 4. Glossary

- **Workspace**: one user's set of boards; one file.
- **Shell**: the file's text with the data block's body and the title text removed. It is the app.
- **Data block**: the `<script>` element holding the workspace as JSON.
- **Data text**: the exact characters inside the data block.
- **Record**: one JSON object in the data (a card, a list, a label).
- **Stamp**: a sortable timestamp string saying when and where a field was last written.
- **Content**: the data without its bookkeeping header fields (rule F13). "Equal", "dirty" and "differs" always refer to content.
- **Linked**: the app holds a writable handle to a workspace file.
- **Base**: the data the app last read from or wrote to the linked file.

## 5. Repository layout and build

```
package.json            "type":"module", "private":true, no dependencies; scripts: build, test
src/shell.html          the file template (section 6.1)
src/css/*.css           styles, concatenated in the order listed in src/css/order.txt
src/core/*.js           pure logic: no DOM, runs in Node and the browser
src/platform/*.js       browser APIs: file handles, IndexedDB, localStorage, shell capture
src/app/*.js            the workbench (section 14)
tools/build.mjs         writes dist/planfile.html
tools/test.mjs          test runner
tools/planfile.mjs      command-line tool (section 13), what it does is in src/cli/
tests/unit/*.test.mjs   Node tests of src/core and the CLI
tests/browser/*.test.mjs  Playwright tests of the built file
tests/lib/              assertion helper, test server, fake handle, fixture generator
docs/                   SPEC.md, FORMAT.md, API.md, AGENTS.md, MANUAL-TEST.md, PROGRESS.md, DECISIONS.md
dist/                   build output, not committed
```

### 5.1 Source modules

Source files are ES modules so Node can import `src/core` directly in tests. To keep the build dependency-free they follow strict rules, which the build checks and fails on:

- Imports are named and relative only: `import { a, b as c } from './x.js'`. No default exports, no `export *`, no dynamic import, no top-level `await`, no import cycles.
- Exports are declarations only: `export function`, `export const`, `export class`. An exported binding is never reassigned.
- `src/core` MUST NOT reference `window`, `document`, `navigator`, `localStorage` or `indexedDB`.
- Functions in `src/core` that need the time or random numbers take them as arguments (`now()` and `rand()`), so tests are repeatable. One module, `src/core/env.js`, supplies the real ones.

### 5.2 Build

`node tools/build.mjs` produces `dist/planfile.html`:

1. Order modules so each comes after what it imports.
2. Wrap each module as `const __m_<name> = (() => { <body without the export keyword>; return { <its exports> } })()` and turn each import into `const { a, b: c } = __m_<other>`.
3. Wrap the whole in one strict-mode function and place it in the template's script element; concatenate the CSS into the style element.
4. Insert the seed data (an empty workspace with `docId` null, stamps from client `0bld` at time zero) and the build id.

The script and the CSS go in without the comments of the sources (rule B7). The build does not minify.

Rules:

- **B1 Deterministic.** The same sources produce the same bytes. No timestamps in the output.
- **B2 Build id.** `<version>+<first 12 hex of sha256(css + js)>`, where version is `APP_VERSION` in `src/core/version.js`. `SCHEMA` (an integer, starting at 1) lives in the same file.
- **B3 Safe embedding.** The build fails if the script contains `</script` or `<!--`, or the CSS contains `</style`, in any letter case.
- **B4 `--check`.** Builds twice in memory, compares, runs B3 and the module rules, and says how large the output is. *(Amended, DECISIONS 63: there was a size limit, and there is none now.)*
- **B5 `--test-next --out <file>`.** Builds a variant for tests only: version `9999.0.0`, `SCHEMA + 1`, and `tests/lib/next-migration.js` registered as the migration from the current schema. That migration adds the field `note: "migrated"` to the workspace record.
- **B6 `--into <file>`** (added in M7). Replaces the app in an existing workspace file and keeps its data, using the code from section 12.3.
- **B7 No comments in the output** (added, DECISIONS 40). The built script and the built CSS hold the code of the sources without their comments and are otherwise unchanged: no name is shortened, two lines are never joined. In the script a tab stands for every two spaces of indentation *(DECISIONS 48)*.
  - A line that held only a comment is dropped. A comment at the end of a line goes with the spaces before it; a comment at the start of a line goes with the spaces after it, and the indentation stays.
  - Where a comment stood between two pieces of code, the white space next to it stays; where there was none, one space is put in (`a/**/b` gives `a b`), and in CSS the empty comment `/**/`. A comment that held a line break leaves a line break.
  - A comment is removed only where the build is certain that it is one: text inside a string, a template literal, a regular expression or a CSS `url(…)` is never a comment. Where the build cannot tell whether a `/` divides or starts a regular expression, it keeps every comment from there to the end of the module and prints a line starting with `note:` on stderr; the build still succeeds.
  - The script without comments MUST consist of the same tokens as the sources, with a line break between two tokens where the sources had one; the build checks this for every module and fails otherwise.
  - An unterminated comment, string or template literal, and in CSS an unterminated comment, string or `url(`, fails the build with the file and the line.
  - A message of the build that names a line names the line of the source file.
  - The line `// <path>` that the build writes above each module stays; it names the source file of the lines under it.
  - `--keep-comments` builds with the comments in, for comparison. It goes with `--out`, `--check`, `--test-next` and `--into`, and B1 to B6 hold for both builds. The two differ in their size and their build id (B2), not in what they do.
- Line endings are `\n`. The output is UTF-8 without a byte order mark. Commit a `.gitattributes` with `*.html text eol=lf`.

## 6. File format

`docs/FORMAT.md` is the published version of sections 6 and 7. Outside tools rely on it, so it is a compatibility contract.

### 6.1 Anatomy

```html
<!DOCTYPE html>
<!--
PLANFILE: … a note for whoever reads the file as text …
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="planfile-build" content="0.1.0+3fa9c1d2e4b6">
<meta name="planfile-schema" content="1">
<title>Workspace name</title>
<style id="planfile-css">…</style>
</head>
<body>
<div id="planfile-app"></div>
<script type="application/planfile+json" id="planfile-data">
…data text…
</script>
<script id="planfile-js">…</script>
</body>
</html>
```

- **F1** The data block comes before the app script, so the script reads it synchronously.
- **F2** The data block is located by the exact text ` id="planfile-data"` (leading space included), then the next `>`, then the next `</script>`. Use `indexOf`, not a regular expression or the DOM, when working on file text.
- **F3** The body of the data block is a newline, the data text, a newline. Readers normalise `\r\n` to `\n` and trim before comparing or parsing.
- **F4** Inside the data text every `<` is written `\u003c`, and U+2028 and U+2029 are written as escapes. Nothing else is escaped beyond JSON's own rules. Non-ASCII characters are written as themselves.
- **F5** The first `<title>` before the data block holds the workspace name (or `Planfile` when it is empty), HTML-escaped. A save updates it.
- **F6** The data block is plain JSON that a person can read and edit in a text editor. No compression and no base64.

### 6.2 Two ways to produce file text

- **Splice** (linked saves): take the text read from disk, replace the data block body and the title, leave every other byte alone. The app code on disk is never rewritten by a normal save.
- **Canonical render** (no file to splice into): `renderFile({ css, js, build, schema, title, dataText })` fills the template. The app captures `css`, `js`, `build` and `schema` from its own page at boot, before anything changes the page.

**F7 Round trip.** For a freshly built file, `renderFile` with the captured parts and the file's own data text reproduces the file byte for byte. Never serialise the live DOM (`outerHTML`); it is not the file.

### 6.3 Data text

The data text is one JSON object laid out one record per line, so that a diff shows one line per changed record and line-based tools (git, editors, coding agents) work well.

```
{"format":"planfile","schema":1,"docId":"w_0mxk3v9q2k4h7p","rev":42,"savedAt":"2026-12-24T03:00:00.000Z","savedBy":"a7fz","hlc":"0mxk3w01c00a7fz",
"records":[
{"id":"ws","type":"workspace","cardSeq":12,"name":"Website redesign","c":"0mxk3v9q200a7fz"},
{"id":"b_0mxk3v9q2aaaaa","type":"board","name":"Sprint board","pos":"a0","c":"0mxk3v9q200a7fz"},
{"id":"c_0mxk3v9q2k4h7p","type":"card","list":"l_0mxk3v9q2bbbbb","num":12,"pos":"a3","title":"Fix login","c":"0mxk3v9q200a7fz","fu":{"title":"0mxk3w01c00a7fz"}}
],
"quarantine":[
]}
```

- **F8 Layout.** Line 1 is the header fields followed by a comma. Then `"records":[`, one record per line with a trailing comma on all but the last, `],`, then `"quarantine":[`, its entries one per line, and `]}`. A writer MUST produce exactly this. A reader MUST accept any valid JSON with these keys, so hand edits that break the layout still load.
- **F9 Record order.** Records are grouped by type in the registry's order (section 7.5), and sorted by `id` within a type. Engine-made ids begin with a creation time, so new records append within their group.
- **F10 Key order in a record.** `id`, `type`, then field keys in code-unit order, then `c`, then `fu` (its keys in code-unit order).
- **F11 Omissions.** A field equal to its schema default, or `null`, is omitted. An omitted field can still have a stamp in `fu`: that stamp is what makes clearing a field merge correctly. An `fu` entry equal to `c` is omitted; an empty `fu` is omitted.
- **F12 Header.** `format` is the literal `planfile`. `schema` is an integer. `docId` identifies the workspace across copies; it is `null` in a freshly built file and is minted by the first transaction that changes anything. Header keys appear in the order shown; unknown header keys are preserved after them in code-unit order.
- **F13 Content and bookkeeping.** `rev` (a save counter), `savedAt`, `savedBy` (the saver's client id) and `hlc` (the highest stamp the file has seen) are bookkeeping. They are written only by a save and are ignored whenever two copies are compared. Everything else is content. A save sets `rev` to one more than the larger of the `rev` in memory and on disk.
- **F14 Size.** The engine MUST handle 10 MB of data text. Above 32 MB it warns; it does not refuse.

## 7. Data model

### 7.1 Records

A record is a flat JSON object. Reserved keys are `id`, `type`, `c` and `fu`. Every other key is a field. Field names match `[a-z][A-Za-z0-9]{0,31}` and are never a reserved key.

- `id`: unique across all types; matches `[A-Za-z0-9_-]{1,40}`. Engine-made ids are `<type letter>_<9 base36 digits of the creation time in ms, zero padded><5 random base36 characters>`. Outside tools may use any unique id.
- `c`: the stamp of creation.
- `fu`: a map from field name to the stamp of that field's last write. A field with no entry was last written at `c`. This is the field's **effective stamp**.
- Deletion is a field: `deleted: true`. A deleted record stays in the file as a tombstone so the deletion can merge (section 7.7).

**R1 Unknown is preserved.** Unknown fields on known types, and records of unknown types, are kept verbatim, merged like any other, written back in canonical order, and ignored by indexes. The engine never drops data it does not understand. (The plugin's loader dropped unknown fields; do not copy that.)

### 7.2 Stamps and the clock

A stamp is 15 characters: 9 base36 digits of milliseconds since the epoch (zero padded), 2 base36 digits of a counter, and a 4-character client id from `[0-9a-z]`. Stamps compare as plain strings.

- **R2 Hybrid clock.** `tick()` returns a stamp greater than every stamp this clock has issued or observed: the time part is the later of the wall clock and the last stamp's time; the counter restarts at 0 when the time advances and otherwise increments (rolling into the next millisecond past 1295). `observe(stamp)` raises the high-water mark. On load the clock observes the header's `hlc` and every stamp in the data.
- **R3 Client id.** Random for each page load and each CLI run. Two tabs on one file are therefore two clients. Ids beginning with `0` are reserved: `0ext` (outside edits adopted by the app), `0mig` (migrations), `0bld` (build-time seed).
- **R4 Skew.** A stamp more than 24 hours ahead of the wall clock is accepted but reported through a `clock-skew` event.

### 7.3 Ordering keys

Ordered things (boards, lists in a board, cards in a list, checklist items) carry a string field `pos` matching `[0-9A-Za-z]{1,64}`. Order is by `(pos, id)`, comparing code units.

- **R5** `keyBetween(a, b)` returns a key strictly between `a` and `b`; `null` means an open end. Between any two different keys this function has produced, another key can always be produced.
- **R6** 10,000 appends in a row (`keyBetween(last, null)`), or 10,000 prepends, yield keys of at most 8 characters. Plain midpoint keys fail this. The usual answer is fractional indexing with a length-prefixed integer part (`a0`, `a1`, … `az`, `b00`, …) followed by a fraction; reimplement it, do not add a dependency.
- **R7 Rebalance.** When a move would create a key longer than 32 characters, finds two neighbours with equal `pos`, or cannot produce a key between them (hand-written keys), the same transaction first rewrites every sibling's `pos` to evenly spaced short keys.

### 7.4 Field kinds and merge rules

Each field in the registry has a kind and a merge rule.

| Kind | Stored as | Notes |
| --- | --- | --- |
| `string` | string | trimmed; of any length (DECISIONS 65) |
| `text` | string | long text (Markdown), of any length |
| `int`, `number` | number | finite |
| `bool` | boolean | default false |
| `date` | `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` | local, no zone |
| `instant` | ISO 8601 UTC string | |
| `ref` | id string | names the target type |
| `set` | array of id strings | unique, sorted; names the target type |
| `enum` | string | from a fixed list |
| `json` | any JSON | opaque to the engine and merged as one value |

Merge rules: `lww` (the later stamp wins; the default) and `max` (the larger value wins regardless of stamps; for counters).

### 7.5 Types in schema 1

Every type also has `deleted` (bool). "Ordered" means it has `pos`. The letter in brackets is the id prefix.

- **workspace** (exactly one, id `ws`): `name` string 200; `cardSeq` int, rule `max`; `keyPrefix` string 8; `settings` json. Known settings: `purgeDays` (default 90) and `archiveDays` (default 0, meaning never).
- **board** [b] (ordered): `name` string 200; `desc` text; `hideTicks` bool; `archived` bool.
- **list** [l] (ordered within `board`): `board` ref board, required; `name` string 200; `wip` int; `doneRule` bool; `collapsed` bool; `archived` bool.
- **card** [c] (ordered within `list`): `list` ref list, required; `title` string 500, required; `desc` text; `num` int; `labels` set of label; `assignees` set of member; `due` date; `start` date; `done` bool; `doneAt` instant; `estimate` number; `cover` string 20; `archived` bool; `archivedAt` instant; `sprint` ref sprint; `template` bool; `recur` json.
- **check** [k] (ordered within `card`): `card` ref card, required; `text` string 500; `done` bool.
- **comment** [m]: `card` ref card, required; `body` text; `author` ref member.
- **label** [t]: `name` string 60; `color` enum of `green yellow orange red purple blue teal pink gray`, default `gray`.
- **member** [u]: `name` string 100; `color` same enum.
- **sprint** [s]: `name` string 200; `start` date; `end` date; `state` enum of `planned active closed`, default `planned`.
- **link** [n]: `from` ref card, required; `to` ref card, required; `kind` enum of `blocks relates`, default `relates`.
- **view** [v] (ordered within `board`): `board` ref board, required; `name` string 200; `config` json.

A card's board is its list's board; cards do not store it. Registry order for F9: workspace, member, label, sprint, board, list, card, check, comment, link, view, then unknown types by name.

### 7.6 Loading: normalise or quarantine

- **R8** A record that is not an object, lacks a valid `id` or `type`, repeats an earlier id, or has a known field whose value cannot be normalised, goes to quarantine whole. Quarantined entries are written back verbatim in the `quarantine` array on every save, are never modified or dropped by the engine, and are listed by `store.problems` with a reason.
- **R9 Normalisation** is limited to these lossless cases: trim surrounding whitespace on `string` fields; a numeric string for `int` or `number`; a full ISO datetime for a `date` field (keep the date, and the time if not midnight); a single id for a `set` field; duplicate or unsorted `set` members. Anything else is quarantine.
- **R10 Missing pieces** are legal in hand-written records. A record without `c` is given one from the clock with client `0ext`. An ordered record without `pos` is placed after its siblings and given a key.
- **R11 Orphans.** A record whose required `ref` points at a missing or deleted record is valid but an orphan. Orphans are excluded from ordinary queries and listed by `store.orphans()`. `store.adoptOrphans()` moves orphan cards into a list named "Recovered" on their last known board, or on the first board.

Changes made by R9 and R10 make the workspace dirty; they reach disk with the next save (see section 11).

### 7.7 Deletion and maintenance

- Deleting sets `deleted: true`. Deleting a board, list or card also deletes what it contains, in the same transaction. Restoring clears the flag on the same set. A deleted record keeps all its fields until it is purged, so it can be restored.
- `store.maintain()` runs the two rules below. The app calls it before the first save of a session and at most once every 24 hours after that. Its changes are not undoable.
- **R12 Purge.** A record deleted more than `settings.purgeDays` ago is removed from the data. Document the consequence: a copy that stayed offline longer than `purgeDays` can bring a purged record back.
- **R13 Archive clean-up.** When `settings.archiveDays` is above 0, cards with `archived` true and `archivedAt` older than that many days are deleted.

### 7.8 Card numbers

Creating a card sets `num` to `ws.cardSeq + 1` and raises `cardSeq`, in the same transaction.

**R14 Number repair.** Two copies can hand out the same number. `store.repairNumbers()` finds live cards that share a `num`: the card with the smallest `(c, id)` keeps it and the others, in `(c, id)` order, take `cardSeq + 1` onward. It changes nothing when there are no duplicates. It runs after every merge is applied to a store (section 10.5 and the CLI's `merge`). It is **not** part of `mergeData`, which must stay a pure field-by-field merge.

## 8. Store

The store holds the normalised records in memory and is the only way the app changes them. Published in `docs/API.md`.

```js
store.get(id, { deleted = false })            // a frozen record, or undefined
store.list(type, { where, deleted, archived, orphans })   // array; ordered types by (pos, id), others by id
store.children(parentId, type)                // through the ref index, ordered
store.tx(label, (t) => { … }, { coalesce })   // the only way to change records
store.undo()  store.redo()  store.canUndo  store.canRedo
store.undoLabel  store.redoLabel              // the label of the step each would act on, or null
store.subscribe(fn)                           // returns an unsubscribe function
store.version                                 // integer, raised by every change that has an effect
store.data()                                  // the canonical data object
store.problems  store.orphans()  store.adoptOrphans()
store.maintain()  store.repairNumbers()
```

Inside a transaction: `t.create(type, fields, { id })` returns the id; `t.update(id, patch)`; `t.remove(id)`; `t.restore(id)`; `t.move(id, { parent, before, after })` sets the parent ref and computes `pos`.

- **T1 Atomic.** If the function throws or a value fails validation, nothing changes and nothing is emitted. Errors are `PlanfileError` with a stable `code` (for example `E_VALIDATION`, `E_NOT_FOUND`, `E_REQUIRED`, `E_REF`, `E_READONLY`).
- **T2 One stamp per transaction.** Every field written in a transaction gets the same stamp. A transaction that changes nothing issues no stamp, records no undo step and emits nothing.
- **T3 Immutable records.** `get` returns frozen objects. An update replaces the record object; untouched records keep their identity, so an interface can compare by reference.
- **T4 Change events.** One event per transaction: `{ origin, label, changes: [{ id, type, kind, fields, before, after }] }`. `origin` is `local`, `undo`, `redo`, `external`, `merge`, `maintenance` or `load`. `kind` is `create`, `update`, `delete` or `restore`.
- **T5 Indexes.** Lookups by type, by each `ref` field and by `set` membership are maintained incrementally. `children` MUST NOT scan all records.
- **T6 Undo.** Each `local` transaction records, per field, the value before and after. Undo is a new transaction that restores each field's old value only if its current value still equals the transaction's new value; other fields are skipped and the result reports how many. Undoing a create deletes the record. This keeps undo correct after a merge. The stack holds 200 steps, is not saved, is not cleared by merges, and is cleared when a different workspace is loaded.
- **T6a Final.** A transaction with `final` is no step of undo. The records it changed, and those named in it, leave every step of undo and redo; a step nothing is left of goes. *(Added in the skeleton, 2026.12.14: what was sent cannot be taken back by pressing Undo twice.)*
- **T7 Coalescing.** Transactions with the same `coalesce` key within 1500 ms share one undo step (typing in a title).
- **T8 Speed.** With 20,000 cards loaded, a one-field update takes under 10 ms at the median, measured in the browser test.
- **T9 Read-only.** When the data's schema is newer than the app (section 11), `store.tx` throws `E_READONLY`.

## 9. Merge

`src/core/merge.js` is pure. It is the reason the format has stamps.

```js
mergeData(a, b)                  // → { data, report }
adoptExternal(base, disk, now)   // → disk with stamps on every unstamped difference
diffData(from, to)               // → the changes that turn one into the other
```

### 9.1 `mergeData`

- **G1** A record present on one side is taken as is.
- **G2** For a record on both sides, fields merge one by one. A side *speaks* about a field when it holds a value for it, or has an `fu` stamp for it later than its own `c` (a clear). Otherwise it is *silent*, and a silent side never overrides the other. When both sides speak, the later effective stamp wins. `max`-rule fields take the larger value and the later stamp. The merged `c` is the smaller of the two. Each kept value keeps its effective stamp, written into `fu` when it differs from the merged `c`. (Spec version 2 said an omitted field counts as its default written at `c`. That is not associative when two copies of a hand-written record were given different `c`; see `docs/DECISIONS.md` entry 9.)
- **G3 Ties.** Equal stamps with different values (possible only after hand edits) resolve to the value whose canonical JSON text is larger.
- **G4** Deletion is the `deleted` field and merges by G2. A later edit to another field does not bring a deleted record back.
- **G5 Header.** Two different non-null `docId`s throw `E_DIFFERENT_DOC` unless `{ force: true }`; a null `docId` takes the other side's. `schema` must match (migrate first). `rev` and `hlc` are each the larger of the two.
- **G6** The quarantine arrays are united, without exact duplicates, and sorted by their JSON text.
- **G7 Convergence.** On content, `mergeData` is commutative, associative and idempotent. The unit tests prove this with at least 2,000 random cases that include omitted fields, deletions, ties, `max` fields and differing `c`.
- **G8** The `report` lists, per record and field, which side won and every tie, so an interface can show what was overridden.

### 9.2 Outside edits

An editor, a script or a coding agent may change values without touching stamps. Whether the app may treat a difference as "the outside tool meant this" depends on who wrote the file.

- **G9 When to adopt.** Compare the header on disk with the base's header, key by key, bookkeeping included.
  - **Identical headers:** whatever changed the file does not maintain the header, so it was a hand edit made on top of the base. Run `adoptExternal(base, disk)`, then `mergeData(memory, adopted)`.
  - **Different headers:** another Planfile writer saved (another tab, the CLI, another device through a sync tool, or a restored older copy). It stamped its own changes. Run `mergeData(memory, disk)` only. Nothing missing from disk is treated as deleted.
- **G10 What adopting does.** For each field whose value on disk differs from the base while its stamp does not, the field gets a fresh stamp with client `0ext`. A record on disk and not in the base, lacking `c`, gets one. A record in the base and missing from disk is marked deleted with a fresh stamp.
- **G11** An adopted outside edit therefore beats an unsaved local edit to the same field, because its stamp is newer.
- **G12 Conflict journal.** Whenever a merge discards a value that was in memory, the engine records `{ at, id, field, kept, discarded, source }`, keeps the last 200 in memory, and emits a `conflict` event. Keeping them across reloads is not required. *(Amended, see DECISIONS 19: for merges with the disk, on linking and from a draft, "a value that was in memory" means an unsaved local edit, that is, a value that differed from the base; otherwise every save from another tab would fill the journal. `mergeFrom` records every non-null memory-side loss. Counter fields are never recorded. `source` is `disk`, `link`, `draft` or `merge`.)*

Why G9 matters: without it, a tab whose newer save was overwritten by a stale copy would see its own new cards "missing from disk" and delete them. Browser test 9 covers this.

## 10. Persistence

### 10.1 Seams

All disk access goes through an object with this shape, which is the subset of `FileSystemFileHandle` the engine needs:

```js
handle.name
handle.getFile()            // → { text(), lastModified, size }
handle.createWritable()     // → { write(data), close(), abort() }
handle.queryPermission?.({ mode })   handle.requestPermission?.({ mode })   handle.isSameEntry?.(other)
```

`file.link(handle)` accepts any such object. `file.pickAndLink()` is a thin wrapper that calls `showOpenFilePicker` and then `link`. Tests never call a picker: they pass an origin-private file system handle (a real one) or `tests/lib/fake-handle.mjs` (for injecting failures and permission answers).

One test seam is allowed in the app: if `window.__planfileTest` exists at boot, the engine uses its `handleStore` (`{ get(key), put(key, handle), delete(key) }`) in place of IndexedDB for remembered handles. Fake handles cannot be stored in IndexedDB; this lets a test hand one to a freshly loaded page.

### 10.2 States

`file.status` is `{ state, dirty, saving, fileName, lastSavedAt, error }`. `dirty` means the content in memory differs from the base (or, when unlinked, from what the page booted with). States:

- `unlinked`: no handle. Edits go to the draft.
- `needs-permission`: a handle exists but the browser wants a click. `file.reconnect()` asks.
- `linked`: saving in place.
- `error`: the last write failed; retrying.
- `conflict`: the file on disk cannot be read as a workspace.
- `readonly-newer`: the data's schema is newer than this app.
- `unsupported`: the browser has no file pickers.

### 10.3 Linking

`file.link(handle)` reads the file and decides, first match wins:

| What is in the file | Result |
| --- | --- |
| Not a Planfile file, or the data block does not parse | Reject with `E_NOT_PLANFILE` |
| `schema` newer than the app | Reject with `E_NEWER_SCHEMA` |
| Data text equal to the text this page booted with or last wrote | Link. Save if dirty |
| The same non-null `docId` as memory | Merge the file into memory (`mergeData`), link, save if the result differs from the file |
| Anything else | Reject with `E_DIFFERENT_DOC` |

- **P1 Remembered handles.** After a successful link, store the handle under `<docId>\u001f<file name>` (IndexedDB database `planfile-handles`). On boot, use a remembered handle only if its `name` equals the last segment of `location.pathname` (decoded) **and** the file's data text equals the text this page booted with. All `file://` pages share one storage origin in Chrome, so without both checks a copy of a file would write into the original.
- **P2 Permission.** If `queryPermission` says `granted`, link without asking. Otherwise enter `needs-permission` and wait for `file.reconnect()`, which must be called from a click.
- **P3 App code is not the linker's business.** Linking and saving never change the app code in the file, and a file whose build differs from the running app links normally. Only `schema` matters.
- **P4 Opening another workspace.** `file.open(handle)` replaces the workspace in this tab with the file's: if dirty, the current data is first kept as a draft (K1); then the file is loaded (origin `load`, undo cleared) and linked. It rejects the first two rows of the table the same way.
- `file.unlink()` forgets the handle and returns to `unlinked`.

### 10.4 Saving

- **S1 One queue.** Every disk read and write runs on a single promise chain, so the app never mistakes its own write for an outside change.
- **S2 Check first.** Immediately before a write, `getFile()` and compare `lastModified` and `size` with the values recorded after the last read or write. If they differ, do not write; handle it as an outside change (section 10.5), which saves the merged result itself if one is needed.
- **S3 Self-check.** Before writing, extract the data block from the text about to be written and confirm it equals the intended data text and parses. If not, abort with `E_SERIALIZE` and keep the draft.
- **S4 Atomic write.** `createWritable()`, one `write` of a `Blob`, `close()`. On any error call `abort()`. Never use `keepExistingData`. A failed or interrupted write MUST leave the old file intact.
- **S5** After `close()`, `getFile()` again and record its `lastModified` and `size`; the written data becomes the base. *(Amended, see DECISIONS 17: the engine also reads the text back. A text that is not the one it wrote is treated as an outside change, and the next two polls compare text even when the stamp is unchanged. Without `navigator.locks` another tab can close its own write between our `close()` and our `getFile()`.)*
- **S6 Pace.** A change schedules a write 400 ms later; continuous changes force one after 2,000 ms; a change that arrives during a write triggers another 250 ms after it finishes. `file.saveNow()` flushes (Ctrl+S).
- **S7 No change, no write.** If the content in memory equals the base's content, nothing is written. An idle app never writes.
- **S8 Failures.** The workspace stays dirty and the draft is kept. Retry after 3, 6, 12, 24, 48 and then every 60 seconds. `NotAllowedError` and `SecurityError` stop retrying and enter `needs-permission`. Every failure emits an `error` event with the cause.
- **S9 Leaving.** While dirty and not yet drafted, `beforeunload` asks the browser to confirm *(as built, DECISIONS 21: it first writes the draft synchronously, and asks only when that fails)*. On `pagehide` and when the page becomes hidden, write the draft synchronously if it fits and flush the save.
- **S10 Line cache.** Because records are immutable (T3), cache each record's serialised line by object identity. Serialising 20,000 cards after a one-card change MUST take under 150 ms.

### 10.5 Outside changes

- **W1 Polling.** While linked and visible, `getFile()` every 1,000 ms, and on every window focus, through the queue in S1. `FileSystemObserver` MAY be added as a speed-up; it never replaces polling.
- **W2 Mid-write.** On a changed `lastModified` or `size`, read the file. If the data block is missing or does not parse, someone is mid-write: retry every second for 10 seconds, then enter `conflict`.
- **W3 Same content.** If the content on disk equals the base's, only the app code, the layout or the timestamp changed. Take the disk text as the new base. If the app code changed, emit `app-changed` so the interface can suggest a reload.
- **W4 Newer schema.** If the file's `schema` is now newer than the app, stop saving, keep unsaved changes as a draft, enter `readonly-newer` and emit `reload-required`.
- **W5 Merge.** Otherwise merge by G9, apply the result to the store as one change with origin `external`, run `repairNumbers()`, take the disk data as the new base, and save only if the content in memory now differs from it. There is no "which copy do you want" prompt; the merge decides and the conflict journal records what lost.
- **W6 Tabs.** Where `navigator.locks` exists, hold the lock `planfile:<docId>` around each read-merge-write so two tabs on one file take turns. Two tabs editing one file MUST converge to the same content with no edit lost, with or without the lock.
- **W7 Leaving `conflict`.** Polling continues; a readable file ends the conflict through W5. `file.overwrite()` takes a snapshot of the unreadable text if storage allows, then writes the canonical file (section 6.2) from the running app and the data in memory.

### 10.6 Drafts and snapshots

- **K1 Draft.** While dirty and unable to save (`unlinked`, `error`, `needs-permission`, `unsupported`, `conflict`), keep the current data text in `localStorage` as `{ at, baseHash, text }`, written at most once a second and on `pagehide`. The key is `planfile:draft:<docId>` once the file this page would boot from holds a docId, and `planfile:draft:new:<location.href>` while it holds none. *(Amended, DECISIONS 29. Version 2 said "the docId the page booted with", which stranded a draft written after a pristine file's first save: the reloaded page boots with the docId and never looks under the `new:` key. "The file this page would boot from" is the base: the text last read from or written to the linked file, or the boot text when the page was never linked. A page that boots with a docId and finds nothing under its own key also looks under the `new:` key and takes a draft whose data carries the same docId.)* `localStorage` is synchronous, so it survives a closing window. Above 1,000,000 characters, or if `localStorage` refuses, use IndexedDB database `planfile-drafts` and leave a marker in `localStorage`.
- **K2** A successful save removes the draft.
- **K3 On boot**, if a draft exists: when merging it would change nothing, delete it silently. Otherwise emit `draft-found` with its time and whether its base matches the file. `file.restoreDraft()` applies `mergeData(current, draft)` as one change; `file.discardDraft()` deletes it. Never restore without being asked. *(Amended, DECISIONS 29: a draft found under the `new:` key comes from the same pristine file, so its docId is not compared. An edit made before deciding mints a second docId; the draft is still merged, with `force`, and is never overwritten by a draft that lacks its work.)*
- **K4 Snapshots.** Keep data texts in IndexedDB database `planfile-snapshots`: before a migration, before replacing the app, before merging another file, at the first save of a session, and at most once every 10 minutes after that. Keep the newest 20 per `docId`. `file.snapshots()` lists them; `file.restoreSnapshot(id)` makes the store's live records equal the snapshot's in one undoable transaction. Types a part calls `lasting` are an exception: what is here of them stays.
- **K5** All browser storage is best effort. If it is unavailable the engine keeps working and emits `storage-unavailable` once.
- **K6 Hashing.** Change detection uses a small synchronous hash implemented in `src/core` (not `crypto.subtle`, which is asynchronous and absent in some contexts). It is not a security feature.

### 10.7 New files, and browsers without pickers

- **N1** `file.downloadCopy()` builds the canonical file from the running app and the current data and downloads it, named after the workspace. This works in every browser and is the only way to save where pickers do not exist.
- **N2** `file.saveAs({ separate })` uses `showSaveFilePicker`, writes the canonical file and links to it. With `separate: true` the copy gets a new `docId`.
- **N3** `file.newWorkspace(name)` is `saveAs` with an empty workspace and a new `docId`. With no picker it downloads instead.
- **N4** `file.mergeFrom(handleOrText)` merges another copy of the same workspace into this one (the conflict copy a sync tool leaves behind), after a snapshot, using `mergeData` and `repairNumbers()`.
- Like `link`, each picker-using method has a variant that takes a handle, so tests can call it.

## 11. Boot

In this order, before the first render:

1. Capture `css`, `js`, the build id and the schema number from the page. Read the data text and remember it as the boot text.
2. Parse the header. If `format` is wrong or the JSON does not parse, show a plain error with a "download data" link; never write.
3. If `schema` is newer than `SCHEMA`: state `readonly-newer`. Build the store from what the current registry understands, read-only (T9). The engine MUST NOT link, save or draft.
4. If `schema` is older: snapshot the data text if storage allows, then migrate (section 12.1).
5. Normalise and quarantine (section 7.6), build the store, observe every stamp.
6. Look for a draft (K3) and a remembered handle (P1).
7. Emit `ready`.

**Boot MUST NOT write to the file.** Changes made by migration or normalisation make the workspace dirty; they reach disk with the first save after linking.

## 12. Versions

### 12.1 Schema migrations

`src/core/migrate.js` holds `migrations[n]`, a pure function from schema `n` data to schema `n + 1` data, applied in sequence to plain data before normalisation.

- **V1 Deterministic.** A migration never reads the wall clock or random numbers. A migrated field carries the stamp of the field it was derived from; a field with no source uses the record's `c` with the client part replaced by `0mig`. Two devices that migrate the same file get the same data, so their merge changes nothing.
- **V2** Schema 1 has no real migration yet. The framework is proven with the test migration of rule B5.

### 12.2 Compatibility promises

- **V3** A newer app always reads older schemas. An older app never writes a newer schema. Unknown fields and types survive a round trip through any app with the same schema number (R1).

### 12.3 Replacing the app in a file

`file.updateApp(sourceText)` takes the text of another Planfile HTML file:

1. Validate it: both code blocks, a build id, and a `planfile-schema` at least as new as the current data. Refuse an older build unless `{ force: true }`. *("Older" is judged against the app in the file, not the running page, and the schema check comes first and cannot be forced; DECISIONS 26.)*
2. Snapshot.
3. Write the source's shell with this workspace's data text and title spliced in, through S1 to S5.
4. Emit `reload-required`. The new app migrates the data when it boots.

`node tools/build.mjs --into file.html` and the CLI's `update-app` share this code.

## 13. Command-line tool

`node tools/planfile.mjs <command>` (Node 20 or later, no dependencies) uses `src/core` directly. (Since DECISIONS 60 the commands are in `src/cli`, there are more of them, and a release holds the tool as one program for each system.) It is how scripts and coding agents change a workspace without hand-editing JSON: it stamps what it writes and updates the header, so a running app that has the file linked merges the change correctly (G9). Published in `docs/AGENTS.md` with examples.

| Command | Does |
| --- | --- |
| `new <out.html> --name <name> [--from <html>]` | A new workspace from a built file (default `dist/planfile.html`) |
| `info <file>` | Header, build id, record counts, problems |
| `validate <file>` | Exit 0 if there is nothing in quarantine and no orphans; otherwise list them and exit 1 |
| `list <file> --type <t> [--where field=value]… [--json]` | Records, ordered |
| `get <file> <id>` | One record as JSON |
| `apply <file> --ops <json or @path or ->` | Run operations as one transaction; print created ids |
| `merge <ours> <theirs> [-o <out>]` | `mergeData` then number repair; writes into `ours` by default |
| `git-merge <base> <ours> <theirs>` | For a git merge driver: apply G9 to each side against the base, merge the two, repair numbers, write into `ours`, exit 0 |
| `update-app <file> --from <html>` | Section 12.3 |
| `export <file> --json or --md` | The data object, or a Markdown outline of boards, lists and cards |

- Operations for `apply`: `{ op: "create", type, fields, id? }`, `{ op: "update", id, fields }`, `{ op: "remove", id }`, `{ op: "restore", id }`, `{ op: "move", id, parent, before?, after? }`.
- **C1** Writes are atomic: write a temporary file beside the target, then rename over it.
- **C2** Every command exits non-zero with a one-line message on failure and never leaves a partly written file.
- **C3** `docs/AGENTS.md` also documents hand-editing: which keys are safe to change, that stamps and the header should be left alone, that deleting a record's line deletes the record, and that `validate` should be run afterwards.

## 14. Workbench

The built file's interface for this goal is a plain test bench, not the product. It exists so a person and the browser tests can drive every engine feature. Keep it under about 600 lines, with minimal styling.

- A status line: state, file name, dirty or saved with the time, build id, schema.
- Buttons: Link file, Reconnect, Save now, Save as, New workspace, Open, Download copy, Merge another file, Update app, Overwrite, Undo, Redo, Restore draft, Discard draft, Snapshots.
- The workspace as nested lists: boards, their lists, their cards, their checklist items. Each has add, rename, delete, move up and down; cards also move between lists and toggle done.
- Panels: problems (quarantine and orphans), the conflict journal, and a raw view of any record.
- Keys: Ctrl+S saves; Ctrl+Z and Ctrl+Shift+Z undo and redo.
- Every control has a stable `data-test` attribute.

## 15. Public surface

```js
window.planfile = {
  version, build, schema,
  store,                     // section 8
  file,                      // section 10: status, link, pickAndLink, reconnect, unlink, open, saveNow, saveAs,
                             // newWorkspace, downloadCopy, mergeFrom, overwrite, updateApp,
                             // snapshots, restoreSnapshot, restoreDraft, discardDraft
  core: { mergeData, adoptExternal, diffData, keyBetween, parseDataText, serializeData, renderFile, extractDataText },
  journal,                   // the conflict journal (G12)
  on(event, fn),             // ready, change, status, error, conflict, app-changed, reload-required,
                             // draft-found, clock-skew, storage-unavailable
}
```

The workbench and the later product interface use only this surface.

## 16. Testing and acceptance

### 16.1 Shape

- Each test file is a standalone Node script. Every assertion prints one line: `ok   <name>` or `FAIL <name> :: <detail>`. A file exits non-zero if it printed any `FAIL` or no assertion at all.
- Every test file name starts with `m<N>-`, the milestone that introduces it.
- `node tools/test.mjs [filter…] [--upto N] [--jobs n] [--timeout s] [--list] [--no-build]` builds first, runs the matching files, prints a summary, and writes full logs to the system temp folder. `--upto N` runs the files of milestones 0 to N. Exit codes: 0 all passed, 1 failures, 2 usage, 3 not ready (Playwright, Chromium or the build missing; say which and how to fix it).
- Unit tests need only Node.
- Browser tests use `tests/lib/server.mjs`, a server on `http://127.0.0.1` with a random port that serves an in-memory map of path to text and accepts `PUT` to replace an entry. One fresh browser context per test file.
- **Standing in for a real file.** A page served at `/planfile.html` links an origin-private handle named `planfile.html` seeded with the same text. Before a reload, the test copies the handle's current text to the server with `PUT`, so the page boots from what was saved, as it would from a real file.
- Tests that depend on time pass `now` into core functions or use Playwright's clock control. No test sleeps longer than 5 seconds.

### 16.2 Unit tests (`tests/unit`)

Cover at least: stamp ordering and the clock (R2 to R4); ids; `keyBetween` including R6, R7 and a random-insert fuzz; data text round trip and layout (F8 to F13) on random data; escaping (F4) with strings containing `</script>`, `<!--` and U+2028; normalise and quarantine (R8 to R11); every store rule (T1 to T7, T9); maintenance (R12, R13) and number repair (R14); each merge rule G1 to G6 and the convergence fuzz (G7); adopting (G9, G10), including the stale-copy case; the test migration (V1); `renderFile` round trip against the built file (F7); each CLI command, including a `git-merge` run on three fixture files.

### 16.3 Browser tests (`tests/browser`)

M5:

1. **Boot.** The built file boots over http and over `file://` with no console errors, state `unlinked`, and `window.planfile` matches section 15.
2. **Migration at boot.** Schema-1 data placed in the `--test-next` shell: the store shows the migrated data, the workspace is dirty, nothing was written.
3. **Newer schema.** The `--test-next` variant's data in the normal shell: `readonly-newer`, and `store.tx` throws `E_READONLY`.
4. **Problems.** A fixture with malformed records, an orphan and unknown fields boots; quarantine and orphans are listed; unknown fields are still there in `store.data()`.

M6:

5. **Save and reload.** Link, make changes, wait for saved, publish to the server, open in a fresh context: the store matches. The file's bytes outside the data block and title are identical to the original's.
6. **Idle.** `saveNow()` with nothing changed leaves `lastModified` and `rev` alone. Two linked tabs left idle for 4 seconds write nothing (S7, F13).
7. **Hand edit.** Rewrite the file from outside with one field changed, one record's line removed, stamps and header untouched: the store shows the change and the deletion, origin `external` (G9, G10).
8. **Both changed.** Change a card's title locally and its due date by hand before the save fires: both survive. Change the same field on both sides: the hand edit wins and the journal records the local value (G11, G12).
9. **Stale copy.** Save new cards, then replace the file from outside with an earlier saved copy (different header): no card is deleted, and the file is saved back with everything (G9).
10. **Two tabs.** Two pages linked to the same handle each add 20 cards concurrently: both end with 40 and equal content. Run once normally and once with `navigator.locks` removed (W6).
11. **Write failure.** With the fake handle failing `close()`: state `error`, the old file text intact, a draft exists, and a later success clears it (S4, S8, K1, K2).
12. **Permission.** The fake handle throws `NotAllowedError` on write: `needs-permission`, no retries, draft kept. A remembered fake handle answering `prompt` at boot: `needs-permission` until `reconnect()` (P2).
13. **Half-written file.** The outside writer leaves a truncated data block for 2 seconds, then a valid one: no conflict, then merged (W2). Left broken for longer: `conflict`, and `overwrite()` repairs the file (W7).
14. **Draft.** Edit while unlinked, reload: `draft-found`; restore merges; discard deletes. A draft that changes nothing is removed silently (K3).
15. **No pickers.** With both pickers removed before boot: `unsupported`; `downloadCopy()` yields a file that boots with the same data (N1).
16. **Newer schema on disk.** Linking a schema-2 file rejects with `E_NEWER_SCHEMA`. A linked file that becomes schema 2: saving stops, `readonly-newer` (W4).
17. **Remembered handle.** After linking and publishing, a reload re-links without a picker. A copy served under another name does not; nor does the same name with different data (P1).
18. **Undo after merge.** Undo a local change after an outside change to another field of the same card: only the local field reverts (T6).
19. **Another workspace.** `link` to a file with a different `docId` rejects with `E_DIFFERENT_DOC`; `open` loads it, clears undo, and leaves the previous unsaved work as a draft (P4).
20. **Snapshots.** A snapshot exists after the first save; restoring it returns the records to that state in one undoable step (K4).

M7:

21. **Replace the app.** `updateApp` with the `--test-next` build: the published result boots with the new build id and the migrated data (section 12.3).
22. **Scale.** A generated workspace of 20 boards, 200 lists and 20,000 cards: boot under 3 s; median one-field transaction under 10 ms; serialise after one change under 150 ms; a full save under 3 s; `mergeData` of two such workspaces under 3 s.
23. **Workbench.** Each control does what it says, driven through `data-test` attributes.

### 16.4 What automation cannot do

The native file picker cannot be clicked by a script. `docs/MANUAL-TEST.md` lists the human checks, using a copy under `/mnt/c/Users/necrogami/planfile-test/`: link with the picker; edit, reload and see the data; reopen and reconnect with one click; edit the file in a text editor while it is open; run `planfile.mjs apply` while it is open; kill the browser mid-edit and reopen. These are not required for the goal to finish, but the picker wrappers MUST be thin enough that nothing else is untested.

### 16.5 Budgets

Timing limits in this spec are pass or fail on this machine and deliberately loose. If one fails, fix the cause; do not raise the limit without recording why in `docs/DECISIONS.md`.

### 16.6 Documents to deliver

`docs/FORMAT.md` (sections 6 and 7, with a full example file), `docs/API.md` (sections 8, 10 and 15), `docs/AGENTS.md` (section 13), `docs/MANUAL-TEST.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`, and a `README.md` saying what the project is and how to build and test it.

## 17. Milestones

The exit command of milestone N is `node tools/test.mjs --upto N`, plus `node tools/build.mjs --check`.

| M | Build | Tests introduced |
| --- | --- | --- |
| M0 | Repository, `package.json`, template, module bundler, an app that boots and shows its build id; test runner, assertion helper, test server | Build rules B1 to B4; the probe of the facts in section 3 |
| M1 | Core: version, stamps and clock, ids, ordering keys, registry, parse and serialise data text, normalise and quarantine, `renderFile` and `extractDataText` | Unit: clock, keys, format, normalise |
| M2 | Store: transactions, indexes, events, undo and redo, orphans, deletion cascade, maintenance, card numbers | Unit: store |
| M3 | Merge: `mergeData`, `adoptExternal`, `diffData`, convergence fuzz | Unit: merge |
| M4 | Migration framework, `--test-next` build, command-line tool; `docs/FORMAT.md` and `docs/AGENTS.md` | Unit: migrate, CLI |
| M5 | Boot order and `window.planfile` with the store wired in; `file` present but only `unlinked` | Browser 1 to 4 |
| M6 | Persistence: seams, linking, save queue, outside changes, drafts, snapshots, download, save-as, open | Browser 5 to 20 |
| M7 | Replacing the app, workbench, scale test, remaining documents | Browser 21 to 23 |

Do not start a milestone while an earlier one has a failing test.

## 18. What comes after (not this goal)

The product interface is a port of `/home/necro/code/offidia/plugins/kanban/main.js` (about 1,100 lines of plain DOM code).

- **Carries over largely as is:** the board, list and card rendering; the pointer drag engine with its long-press touch path and edge auto-scroll; the card dialog; popover menus; text, label, due-date and hide-completed filters; keyboard navigation; multi-line paste into the composer; the Markdown renderer; the archive panel.
- **Replace, because it is offidia-specific:** `commit`, `pack` and `clean` (use `store.tx` and the registry); the plugin's own undo stacks (use `store.undo`); `ctx.update`, `ctx.edit` and view mode; the whole database-view mode (`V`, `viewBoard`, `viewDrop`); the fixed-position layout and spacer that worked around an iframe; `offidia.i18n`, `offidia.ui.toast` and the host's theme variables; the 256 KB limit and its usage meter.
- **Built in the plugin but never exercised, so retest after porting:** the due-date filters; sort by due date; "move all cards"; the `/` shortcut; clean-up of old archived cards; dark theme; touch dragging.
- **Importer:** a plugin board is `{ labels, lists: [{ cards: [{ checklist }] }], archive, purge, seq }`. Mapping it to records is a feature for that later goal.

## 19. Known risks

- **Storage on `file://`.** Chrome shares IndexedDB and `localStorage` across all local files; other browsers differ. P1 and K5 exist for this. Do not assume more than they say.
- **Clock skew.** A device whose clock runs far ahead wins every conflict until others catch up. R4 reports it; nothing prevents it.
- **Race with outside writers.** S2 narrows the window between checking and writing but cannot close it. An outside tool that writes in that window loses its change unless it is a Planfile writer whose data is still in some tab's memory.
- **Unseen changes.** A change is noticed through `lastModified` and `size`. A same-size edit on a file system with coarse timestamps can be missed until the next change.
- **Reverting while open.** Putting an older copy of the file in place while a tab has it linked does not stick: the tab merges and saves its newer state back. Close the tab first, or use a snapshot.
- **Hand deletions.** Removing a record's line deletes it only when nothing else saved in between (G9). The reliable ways are `deleted: true` or the CLI.
- **Rename-replace.** The CLI writes by renaming over the target. If a linked handle on some platform does not see the new file, switch the CLI to an in-place write with a self-check and record it in `docs/DECISIONS.md`.
- **Locked files.** Sync tools and virus scanners on Windows hold files briefly. S8's retries cover it; the draft covers the rest.
- **Purged tombstones.** See R12.
- **The hand-rolled bundler.** Its rules (section 5.1) are restrictive on purpose. If they become a real obstacle, record it in `docs/DECISIONS.md` and propose a change rather than working around the checks.

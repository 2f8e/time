# An app on the skeleton

The skeleton is everything that apps in one self-saving HTML file have in common: the file format, merging, undo, saving into the file, storages, updates, the bar, the menus, Settings, the build, the command-line tool and the tests of all that. An app adds what it is about: its name, its record types, its pages and its commands.

## Start one

```sh
node tools/skeleton.mjs new ../time      # the skeleton's files, and those of examples/list
cd ../time
node tools/build.mjs                     # dist/list.html
node tools/test.mjs                      # the tests that hold for every app, and the app's own
```

Then change `src/parts/app.js`, `package.json`, `src/core/version.js` and the README, and go on from the sample.

## Whose file is it

| The app's | What it is |
| --- | --- |
| `src/parts/app.js` | who the app is: `APP` |
| `src/parts/index.js`, `src/parts/<part>.js` | its record types: `PARTS` |
| `src/parts/<part>-<topic>.js` | what its pages and its commands share: counting, reading what people type, the changes that are one step of undo. Pure, with `now` handed in, so that it is tested in Node |
| `src/parts/migrations.js` | the steps from one schema to the next: `MIGRATIONS` |
| `src/pages/` | its screen: `SCREEN`, with the pages |
| `src/commands/` | its commands: `COMMANDS`, `HELP`, `EXAMPLE`, `outline` |
| `src/css/app.css` | its styles, the last of all |
| `src/core/version.js` | its version and schema |
| `tests/app/unit/`, `tests/app/browser/`, `tests/app/sample.mjs` | its tests, and a small workspace for the tests every app has |
| `docs/app/`, `README.md`, `AGENTS.md`, `CHANGELOG.md`, `package.json` | its documents |

**Everything else in `src/`, `tools/`, `tests/lib/`, `tests/skeleton/` and `docs/` belongs to the skeleton, and an app never edits it.** `skeleton.json` holds the version of the copy and a checksum of each of its files. `node tools/skeleton.mjs check` names what differs, and the app's test run fails with it. A mistake found in an app is put right in the skeleton, with a test, and then every app takes it over with `node tools/skeleton.mjs update --from <folder of the skeleton>`. `update` refuses while the copy has an edit in it.

When an app needs something the skeleton does not offer, the skeleton gets a place where an app can add it. Copying a file of the skeleton to change it is never the way.

## Who the app is: `src/parts/app.js`

The comments in `examples/list/src/parts/app.js` say what each line means. Three decide what happens to files:

- **`family`** names the file format. Apps of one family open, merge and sync each other's files. Those of another refuse them. Never change it once a file exists: the app would refuse its own files.
- **`app`** says which app of the family this is. An update only ever puts the same app in place. The first app of a family has `null`, every other one a word of its own.
- **`repo`** is where the releases are. With `null` the app never asks for one, and says so in Settings.

Apps of one family share `PARTS`, the schema and `MIGRATIONS`. A record of a type an app does not know is kept in the file and saved again as it is, but it is shown nowhere.

## Record types: `src/parts/<part>.js`

A part is a declaration. The code in `src/core` acts on it and knows no type by name.

| Key | Meaning |
| --- | --- |
| `types` | `{ prefix, parent, ordered, fields }` by type. `prefix`: the first letter of its ids, one that no other type has (`w` and `x` are taken). `parent`: the field that names its container, or null. `ordered`: it has a place among its siblings (`pos`) |
| `workspace`, `settings` | fields and settings of the workspace itself |
| `contains` | what is deleted with a record: type → [[type, field], …] |
| `numbered` | types that get a number of their own; two devices that gave the same one are put right |
| `expiring` | types deleted some days after a mark was set |
| `rescued` | types that move elsewhere when their container is gone |
| `counted` | the types a person counts by ("3 cards") |
| `words`, `fieldWords` | what types and fields are called in sentences |

The kinds of fields are in `src/core/kinds.js`. The order of `PARTS`, and of the types in each, is the order in the file. New types go at the end. `src/parts/board.js`, the part of the bench, uses every key.

A field with its default value is not written into the file. Read with `store.value(record, field)`.

A new field or type needs no new schema: older versions keep what they do not know. Raise `SCHEMA` only when what is there already changes its meaning, and add the step to `MIGRATIONS`. An older app then opens the file read-only.

## The screen: `src/pages/index.js`

`SCREEN = { pages, tabs, features, state, diagnostics }`. `src/shell/frame.js` says what each is, and what is in the context `ctx` that every page is handed. A page is `mount(ctx)` → `{ el, paint(), leave() }`. With one page there is no way to choose. With several they are in the bar, on a phone at the lower edge.

`tabs` are the pages of Settings, from `src/shell/settingspages.js`, with those of the app put where they belong. `workspaceTab(more)` takes further rows for "Workspace".

`src/shell/rows.js` has what nearly every page needs: rows that stay the same element while their record is shown, and the keyboard's place on the page.

### Rules

The code names them by number.

1. **The engine's surface only.** `ctx.planfile` and `ctx.store`, as `docs/API.md` describes them. A page never imports from `src/platform`. The pure helpers of `src/core` are fine.
2. **The store is the only source of truth, and it changes underneath you.** Another tab, an edit by hand, the command-line tool or a merge can change, add or delete any record at any moment. A field somebody types in, an open menu and a drag must survive a repaint, and cope with their record being gone.
3. **One action of a person is one `store.tx` with a label** they can read, because Undo shows it. Typing uses `coalesce`. The interface keeps no history of its own.
4. **Read with `store.value(record, field)`** and never change a record you were given.
5. **No HTML strings.** Elements are made with `h()` and `button()`, their attributes written out as a literal, and text goes in as `textContent`. Text in a workspace is not to be trusted. `tests/lib/source-audit.mjs` reads the sources of every app for it.
6. **No `alert`, `confirm` or `prompt`.** An action can be undone instead of confirmed: `ctx.sayUndo(text)`.
7. **Draw only the page on show,** at most once in an animation frame: `ctx.schedule()`.
8. **How somebody looks at things is not content.** It goes into `ctx.state`, which the browser remembers when it can, and never into the file.
9. **The rules of the build** (`docs/INTERNALS.md`): named relative imports on one line, declarations as exports, no cycles. Never write a marker of the file format as one literal.
10. **Every control has a `data-test`,** and what shows a record also has its `id`. Tests use the real pointer and keyboard.
11. **Everything can be done with the keyboard.** Escape closes the topmost layer and gives the focus back. A button that is only an icon has a label.
12. **Small screens and touch.** Nothing scrolls sideways at 320 px, and what is pressed is at least 40 px high on a touch screen.
13. **Modules meet through `ctx.hooks`,** not through imports, and a control whose hook is missing is not shown.

## Commands: `src/commands/index.js`

The tool in every app can already make, check, merge, update and export files, and read and change records (`src/cli`). An app adds what a person does every day. `change()` in `src/cli/files.js` opens the file, runs one change and writes once, or not at all when something fails.

## Tests

| Folder | What it holds |
| --- | --- |
| `tests/skeleton/` | what must be true of every app: its identity, the note in its files, the safety of its pages, the frame, saving. They know the app by what it says of itself |
| `tests/app/` | the app's own |
| `tests/unit/`, `tests/browser/` | the engine. Only the skeleton has them, and they run on the bench |

**The bench** is the app the skeleton builds for itself (`dist/planfile.html`): the record types of Planfile and one plain page. The tests of the engine speak of boards and cards because Planfile's do, and stay the same files.

## A release

Not part of the skeleton yet. An app that is published needs: `.github/workflows/release.yml` as Planfile has it, `repo` in `src/parts/app.js`, and its own name in `tools/native` (`Cargo.toml`, `build-all.sh`, `src/main.rs`, `src/update.rs` say "planfile"). The app fetches `<file>.html` under the tag of the release.

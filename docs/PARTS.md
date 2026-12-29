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
| `src/services/` | what it connects to over the network, if anything: see "Services" |
| `src/commands/` | its commands: `COMMANDS`, `HELP`, `EXAMPLE`, `outline` |
| `src/css/app.css` | its styles, the last of all |
| `src/css/parts/` | the styles that belong to a part, before those of the app |
| `parts.json` | the parts it gives to other apps, and those it took |
| `src/core/version.js` | its version and schema |
| `tests/app/unit/`, `tests/app/browser/`, `tests/app/sample.mjs` | its tests, and a small workspace for the tests every app has |
| `docs/app/`, `README.md`, `AGENTS.md`, `CHANGELOG.md`, `package.json` | its documents |

**Everything else in `src/`, `tools/`, `tests/lib/`, `tests/skeleton/` and `docs/` belongs to the skeleton, and an app never edits it.** `skeleton.json` holds the version of the copy and a checksum of each of its files. `node tools/skeleton.mjs check` names what differs, and the app's test run fails with it. A mistake found in an app is put right in the skeleton, with a test, and then every app takes it over with `node tools/skeleton.mjs update --from <folder of the skeleton>`. `update` refuses while the copy has an edit in it.

When an app needs something the skeleton does not offer, the skeleton gets a place where an app can add it. Copying a file of the skeleton to change it is never the way.

### Parts from other apps

What two apps need, and only they, is written in one of them and used unchanged in the other: record types, their rules, pages, styles and tests. The app it is written in names the files in `parts.json`:

```json
{ "gives": { "time": ["src/parts/time.js", "src/pages/time-week.js", "src/css/parts/time.css", "tests/app/unit/count.test.mjs"] } }
```

`node tools/skeleton.mjs take time --from ../time` puts them at the same places in another app, and writes down there where they came from and what they were. The same command takes over newer ones. Both apps have to stand on the same version of the skeleton. An edited copy is found by `check` and by the tests, and is never replaced without a word; nor is a file that the app has of its own. What a part needs from the app around it, it asks for through `ctx.hooks`, and says so at the top of the file.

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
| `adds` | fields added to a type of another part: `{ <type>: { <field>: kind } }`. That part stays as it is |
| `contains` | what is deleted with a record: type → [[type, field], …] |
| `numbered` | types that get a number of their own; two devices that gave the same one are put right |
| `expiring` | types deleted some days after a mark was set |
| `rescued` | types that move elsewhere when their container is gone |
| `lasting` | types that restoring an older state leaves alone: what was sent or paid since stays |
| `traced` | types whose every move is kept: `{ type, field, into }`. When `field` of a `type` changes, the store writes a record of the type `into`, whose fields are the name of the type (what moved), `from`, `to` and `since` |
| `counted` | the types a person counts by ("3 cards") |
| `words`, `fieldWords` | what types and fields are called in sentences |

The kinds of fields are in `src/core/kinds.js`. The order of `PARTS`, and of the types in each, is the order in the file. New types go at the end. `src/parts/board.js`, the part of the bench, uses every key.

A field with its default value is not written into the file. Read with `store.value(record, field)`.

A new field or type needs no new schema: older versions keep what they do not know. Raise `SCHEMA` only when what is there already changes its meaning, and add the step to `MIGRATIONS`. An older app then opens the file read-only.

## The screen: `src/pages/index.js`

`SCREEN = { pages, records, start, make, find, tabs, features, services, state, diagnostics }`. `src/shell/frame.js` says what each is, and what is in the context `ctx` that every page is handed. A page is `mount(ctx)` → `{ el, paint(), leave() }`. With one page there is no way to choose. With several they are in the bar, on a phone at the lower edge.

`tabs` are the pages of Settings, from `src/shell/settingspages.js`, with those of the app put where they belong. `workspaceTab(more)` takes further rows for "Workspace".

`src/shell/rows.js` has what nearly every page needs: rows that stay the same element while their record is shown, and the keyboard's place on the page.

### Places

What an app with more than a page or two is laid out with. All of it is optional: an app that declares only `pages` with `mount` looks as it always did. `src/shell/places.js` has the addresses, `src/shell/frame.js` what the browser does with them.

- **A page with `views`** instead of `mount`: `views: [{ id, label, icon, mount, count, words }]`. As soon as one page has views, all pages stand at the side with their views beneath them, so that nothing has to be opened to be seen. On a phone the pages are at the lower edge, five at the most, and the views above the page. `count(ctx)` is the number beside a name; `words` are other names that Search finds it by.
- **A record with a page of its own:** `records: { <type>: { page, mount(ctx, at) } }`. `page` is the page it belongs to, or `(ctx, id)` → its id where that depends on the record.
- **Addresses:** `#/page`, `#/page/view`, `#/type/id`, `#/type/id/tab`. `ctx.go(path)` goes there, `ctx.back(path)` goes back, `ctx.where()` says where we are. Back closes a window that is open first. It finds the page as it was left: how far it was scrolled, and what had the focus. A deleted record says so in its place, and can be brought back there. An address holds ids and never a name, for browsers keep a history of addresses.
- **`moved: { '<old>': '<new>' }`**, optional, for an app that is laid out anew: addresses that were kept somewhere still lead there.
- **`start`** is the address the app opens with. Without it, it is the page that was looked at last.
- **New:** `make: [{ id, label, icon, can, run(ctx, about) }]` puts a button "New" into the bar, on every page, and the key `n`. `about` is the record on show: what is new belongs to it where it can.
- **Search:** `find: { <type>: { fields, title, line, path, more, all, icon, mark } }` puts the field into the bar, and the key `/`. `mark(ctx, record)` is the mark of what it is about, `{ text, colour }`, in the place of the icon. It finds the pages of the app as well, and those of Settings: a tab can have `words` for it, as a view has.

### Colours

`src/css/tokens.css` has every colour under a name, for the light and the dark; no other file of the skeleton names one, and an app does well to do the same. The ground (`--pf-board`) carries panels (`--pf-panel`, `--pf-shadow-panel`), and what opens above them is solid (`--pf-surface`). Words are `--pf-text` and `--pf-muted`. Something that is chosen lies on `--pf-accent-soft` or on a solid surface. `--pf-primary` is for the one button a page is there for.

The accent is somebody's own choice, as the theme is: `src/shell/accents.js` has the list and works out the colours, `ctx.state` keeps it as `accent`, and "Colours" in the bar and Settings change it. An app says which it starts with: `state: { usual: { accent: 'orange' } }`. A colour with a meaning, such as late or paid, never follows the accent. `tests/unit/s7-colours.test.mjs` measures that all of it can be read.

What is worked out from a record, such as the colour of a project, goes through `tint(el, name, colour)` of `src/shell/dom.js`: a number is one of the seven colours things are drawn in, `--pf-draw-0` to `-6`, and a colour of the field kind `color` goes by its name.

### Pieces

What pages are put together from, so that a list is a list in every app. Each file says at its top what it takes. `examples/list` uses all but `sheet.js`.

| File | What it has |
|---|---|
| `src/shell/listpage.js` | `listPage`, `createList`: groups, rows, filters in sight, "Show more", an empty list that says what to do. With `columns` it is a table whose headings sort, and a list again where there is no room for one; `search` gives it a field that finds rows, `counts` a number on each filter. A row with a `tick` is ticked off where it stands. `openMenu` for a "⋯" menu, `pageHead` |
| `src/shell/recordpage.js` | `recordPage`: what it belongs to, name, state, facts, the next step as a button, and tabs. `mark` puts its letters beside the name, `above` what stays in sight whatever tab is open; a tab can be ticked off and say how far it is. On a phone the tabs are rows that open as pages |
| `src/shell/forms.js` | `openForm`: a window for something new, with what is needed in sight and the rest under "More". `openFields`: one for a record that has no page of its own. `openMessage`: one that says something at length. The top of the file says what a field can be |
| `src/shell/pieces.js` | `recordField`, `recordCheck`: change a record where it stands, without "Save". `stateMark`, `notice`, `emptyBox`. `tile`: the letters of something on its colour |
| `src/shell/colourpick.js` | `openColours`, `colourButton`: choose a colour for something by its name, or leave it the one it has by itself |
| `src/shell/queue.js` | `createQueue`: what waits for somebody, one thing at a time, with the button that does it, and the others below |
| `src/shell/charts.js` | `figureRow`: a few numbers, each with its last months and the way to its list. `columnChart`: months side by side, read by pointing, by touch and with the arrow keys. `barList`: how much of a whole. `ageChart`: how long each of several things has waited. `limitChart`: what adds up, against what it should not pass |
| `src/shell/dom.js` | `drawing`: lines and shapes behind or between other things, given as numbers. What they mean stands in words beside them |
| `src/shell/picker.js` | `createPicker`, `pickButton`: choose one of many by typing, or make it on the spot |
| `src/shell/calendar.js` | `dayPick`: the calendar behind the button in a field for a day, given to the field as `pick`. `monthPick`: the same for a month, only a year, or a day when somebody knows it (YYYY-MM, YYYY, YYYY-MM-DD). No field for a day or a time is without one |
| `src/shell/clockpick.js` | `momentPick`, `stretchPick`: the same for a moment that has passed, and for a length or from when to when |
| `src/shell/sheet.js` | `drawSheet`, `pictureSheet`: a page to print, from a list of its texts and lines with their places in points. For a preview and for print, or as a JPEG |

On paper (`ctx.print()`, or the browser's own menu) a page is drawn whole, light, and without its buttons; `pf-no-print` leaves out what else has no use there. A text for another program is handed over with `planfile.file.downloadText()`. "Download a copy" holds everything there is; `copyNote` in `src/parts/app.js` can say where to find what is for somebody else.

What exists is changed where it stands; only what is new has a window. A page that uses them has its `h1` with `tabindex="-1"`: that is where the keyboard goes when a page opens, and when what had the focus is gone.

### Printed pages

`node tools/skeleton.mjs take pdf --from <folder of the skeleton>` gives an app what it needs to make a PDF. The app writes one layout, a pure function that gives `{ width, height, pages: [{ ops, foreign }] }`, and all three come from it: `drawSheet()` for the preview and for print, `pdfOf()` for the file. So they cannot differ.

| File | What it has |
|---|---|
| `src/parts/pdf-fonts.js` | `widthOf(text, size, { bold, italic, serif })`: Helvetica, or Times with `serif`. `clean(text)` before anything is measured or drawn |
| `src/parts/pdf-text.js` | `wrap(text, width, size, style, plain)`: a paragraph as lines, with **bold**, *italic* and links in it |
| `src/parts/pdf.js` | the ops a page is made of, at its top; `isForeign(ops)`, `pdfOf(sheet, info, pictures)`, `safeLink(link)` |

- **Colour:** `color: '#1f4e79'` in an op. A filled block is a `rule` as `thick` as it is high, and its `y` is its middle.
- **A link:** `link: 'https://…'` in a text, or in a block to press. Only https, http, mailto and tel are written, anything else is left out. It can be pressed in the PDF. On the screen it is drawn and no more: what is to be pressed there is a button of the page.
- **Letters the fonts of a reader lack,** such as Polish or Japanese ones, make a page `foreign`: it goes into the PDF as a picture (`pictureSheet()`). With `words: true` in `info` its words lie behind it, unseen, and can still be found, copied and read by a program.
- **What was written for a page once is written for ever,** byte for byte: papers that were sent are made again from what is kept of them. Something new has to be asked for by something new in an op or in `info`.

### Services

What an app connects to, such as a service that sends its email, stands in `src/services/`, one file for each, and is given as `SCREEN.services`. A service says what is asked and what an answer means. `src/platform/services.js` does the rest, and is the only file that reaches the network for it:

```js
export const POST = {
  id: 'post', group: 'Email', name: 'Postbox',
  about: '…', purpose: '…',            // in the list under Settings, Connections: beside its name, and above its group
  hosts: ['api.post.example'],         // nothing else can be reached
  steps: ['…'], reach: '…',            // what to do there, and what passes through it
  fields: [{ id: 'key', label: 'Key', secret: true, required: 'Paste the key.' }],
  says: (keys) => 'Connected',         // optional: beside its name once it is
  check: async (request, keys) => ({ ok: true }),       // { refused: true, field, why }; may ask only what is `harmless`
  actions: { send: async (request, keys, letter) => ({ ok: true }) }, // one request that does something, others `harmless`
}
```

`request(path, { host, method, json, form, parts, headers, limit, harmless })` → `{ status, ok, json }`. The body is one of `json`, `form` (names and texts) and `parts` (`[[name, text or { name, type, base64 }]]`). It throws when no answer came, and there is no need to catch that. A field can be one of a few: `options: [{ id, label }]`.

**A sign-in** takes the place of `check` and of the secret field:

```js
  signIn: {
    page: 'https://door.example/ask',                    // opened in a tab of its own; nothing is sent there
    note: 'At the end the browser shows a page that does not open. Copy its address.',
    start: (keys, { state, challenge }) => ({ client_id: keys.client, state, code_challenge: challenge }), // its question mark and what follows
    finish: async (request, keys, { code, verifier }) => ({ ok: true, keep: { refresh, access } }),        // `keep`: stays with the keys
  }
```

`check`, `finish` and the actions may ask only what is `harmless` before the one thing they do, such as renewing a token. An action gets `keep(more)` as its fourth argument and calls it with every new token at once. When the sign-in is over it returns `{ again: true, why }` before anything went out: that is `down`, with `again` for the page.

Several services of one group can be connected: `ctx.services.of('Email')` is the one in use. `ctx.hooks.openSettings('connections', 'Email')` leads to the choice among them, and with the id of one to its form.

`ctx.services.run('Email', 'send', letter, { before })` gives exactly one of `ok`, `refused` (with `why`), `down` (nothing went out), `unknown` (it went out, and no answer settles it), `stopped` (`before()` gave false) and `none` (nothing is connected). **What is `unknown` is never done again without asking somebody.** `before()` is called right before the request that does it: what has to be known if the page is closed in the next moment is kept there.

Keys are in the browser only. Ask for the narrowest key the service has, and say in `reach` what passes through it.

### Files beside the workspace

What is too large for the workspace, such as a photo of a receipt, goes into a folder the person chooses: `ctx.planfile.folder('Receipts')` (`docs/API.md`, 5.8). A record keeps the path. A page says what it can do in each state: choose a folder, let the page in again, or take a download where the browser knows no folders.

### Other tabs

The same file may be open twice, and what one page keeps in the browser reaches the other late, or not at all when the file was opened from disk. What must happen only once is taken first: `await ctx.peers.hold('mail:' + id)` (`src/platform/peers.js`) gives a function that gives it back, or `null` when another tab has it. It is held until the page is closed. `ctx.peers.tell(topic, value)` tells the other tabs, and `ctx.peers.hear(topic, listener)` hears them.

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
13. **Modules meet through `ctx.hooks`,** not through imports, and a control whose hook is missing is not shown. An app that can take in another workspace sets `ctx.hooks.bringIn = (file) => …`: "Merge another file" then leads there when somebody picks one.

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

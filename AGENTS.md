# Working on this app

It is one HTML file that saves into itself, built on the skeleton. Read `docs/PARTS.md` first: it says which files are this app's and which are the skeleton's.

- **Never edit a file of the skeleton here.** `node tools/skeleton.mjs check` names every edit, and the tests fail with one. Put the change into the skeleton, with a test, then run `node tools/skeleton.mjs update --from <folder of the skeleton>`.
- Build with `node tools/build.mjs`, test with `node tools/test.mjs`. Both are needed before a commit, and `node tools/build.mjs --check`.
- **The version is year.month.number**, as Planfile's: the first in a month is 1. Every build that goes into somebody's file gets the next one, in `package.json`, `src/core/version.js` and `CHANGELOG.md`.
- The rules for pages are in `docs/PARTS.md`, "Rules". Those most easily broken: no HTML strings, one action one labelled `store.tx`, no browser dialogs, nothing wider than 320 px, 40 px to press by touch.
- A change in behaviour comes with a test in `tests/app/`, seen to fail without the change.
- Losing somebody's work is the worst thing this app can do.
- **Time belongs to Planfile's family** (`src/parts/app.js`): `src/parts/board.js` is Planfile's list of record types, unchanged, taken from the skeleton (`parts.json`). A change of a shared type, or of the format, is released in both apps before either writes it.
- **What an entry is worth comes from the entry alone**, by the rate it was made with. Nothing about a project ever changes old time, unless a person asks for it (`useNewRate`).
- **Where things are:** `src/parts/time.js` the record types, `time-count.js` lengths and amounts, `time-words.js` reading and writing them, `time-actions.js` every change, `time-report.js` sums and CSV. The commands and the pages use the same functions. The pages are in `src/pages`: `time-*.js` are the screens, `index.js` puts them in their places.
- **What `parts.json` lists under `gives` is used unchanged by Freelancer.** Those files import nothing that is Time's own, and no sentence in them says "customer" (`tests/app/unit/shared.test.mjs`). What they need from an app they ask through `ctx.hooks`: the top of `src/pages/time-common.js`. After a change, take the part over there: `node tools/skeleton.mjs take time --from ../time`.
- **Before a change of a record type is released:** `docs/app/RELEASED.md`.
- **The app never corrects time by itself.** Overlaps and forgotten timers are shown, and a person decides.

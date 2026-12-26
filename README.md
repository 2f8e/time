# Time

What you worked on, for whom, and for how long, in one HTML file that saves into itself. It works offline, needs no server and no account, and shares its file format with [Planfile](https://github.com/2f8e/planfile).

**It is being built.** The command line can do everything below. The page only says how much is in the file, until the next step.

```sh
node tools/planfile.mjs new work.html --name Work
node tools/planfile.mjs projects work.html --add Website --customer Smith --rate 90
node tools/planfile.mjs projects work.html --add Relaunch --customer Smith --fixed 2500
node tools/planfile.mjs start work.html Website --note "Start page"
node tools/planfile.mjs stop work.html
node tools/planfile.mjs log work.html Relaunch 1:30 --day yesterday
node tools/planfile.mjs report work.html --from 2027-01-01 --csv > time.csv
```

A project is billed by the hour or at a fixed price. An entry keeps the rate it was made with, so a new rate never changes what was worked before. For a fixed price the report says what an hour comes to so far.

```sh
node tools/build.mjs        # writes dist/time.html
node tools/test.mjs         # builds, then runs the tests
```

The engine and everything around the pages is an unchanged copy of the skeleton: `docs/PARTS.md`.

MIT licence.

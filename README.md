# Time

What you worked on, for whom, and for how long, in one HTML file that saves into itself. It works offline, needs no server and no account, and shares its file format with [Planfile](https://github.com/2f8e/planfile).

**It is being built.** So far a file saves, syncs and keeps time entries, but there is no page to enter them yet.

```sh
node tools/build.mjs        # writes dist/time.html
node tools/test.mjs         # builds, then runs the tests
```

The engine and everything around the pages is an unchanged copy of the skeleton: `docs/PARTS.md`.

MIT licence.

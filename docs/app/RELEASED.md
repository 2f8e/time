# Time's records in released versions of Planfile

Both apps open each other's files, and the Planfile somebody has may be an old one that knows nothing of time. So before a change of Time's record types goes out:

```sh
node tools/build.mjs
node tests/app/released.mjs ../planfile              # every version since 2026.12.1
node tests/app/released.mjs ../planfile 2026.12.5    # only this one
```

It takes the released files out of the Planfile repository (they are under its tags), opens a file with time in the page of each, adds and deletes cards there, cleans the archive, saves, and joins the result with a copy that Time changed meanwhile. Every record of Time has to come out to the letter.

It is not part of the test run, because it needs that repository.

| Checked on | Versions | Result |
| --- | --- | --- |
| 2026-12-26 | 2026.12.1, 2026.12.2, 2026.12.3, 2026.12.4, 2026.12.5 | All records kept, in every version |

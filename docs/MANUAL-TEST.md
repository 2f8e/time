# Manual test: real Chrome or Edge on Windows

The automated tests hand the engine file handles directly. The browser's own file picker and permission question cannot be clicked by a script, so a person checks them here (`docs/SPEC.md` section 16.4). The run takes about 20 minutes: steps 1 to 11 in Chrome or Edge on Windows, step 12 in Firefox. Fill in the table at the end.

Everything is done in the workbench, the plain page the file shows. Its first line is the status line:

```text
Planfile · state linked · file planfile.html · saved 10:42:07 AM · build 0.1.0+… · schema 1
```

Below, "message line" means the line under the buttons that says what the last action did, and **bold** words are buttons by their visible label. Names are typed into a field that appears in the page and confirmed with Enter.

Four rules for the whole run:

- The files must be on a Windows drive. A file under `\\wsl.localhost\…` cannot be linked.
- The app looks at its file only while its tab is visible. After changing the file from outside, switch to the tab and allow two seconds.
- When a step says "reconnect if asked": if the state is `needs-permission`, click **Reconnect** and allow. Whenever the browser asks whether the page may save changes to a file, allow it, except in step 2.
- F5 reloads the file in the address bar. After **Save as** or **Open** that is not the file the tab is linked to.

## 1. Build and copy

In WSL, in the repository folder:

```sh
node tools/build.mjs
node tools/build.mjs --test-next
mkdir -p /mnt/c/Users/necrogami/planfile-test
/bin/cp -f dist/planfile.html dist/planfile-next.html /mnt/c/Users/necrogami/planfile-test/
```

Expect: each build prints its file, size and build id. `planfile-next.html` is a pretend newer app (version 9999.0.0, schema 2) and is only used in step 11. If the folder already holds files from an earlier run, delete them first.

## 2. Link with the picker

1. Open `C:\Users\necrogami\planfile-test\planfile.html` in the browser (`file:///C:/Users/necrogami/planfile-test/planfile.html`). Expect: `state unlinked · file (no file) · no changes`.
2. Click **Link file**, choose that same `planfile.html`, and when the browser asks whether the page may save changes to it, refuse (Cancel). Expect: `state needs-permission · file planfile.html · no changes`, message line `Link file: needs-permission`, and **Reconnect** is enabled.
3. Click **Reconnect** and allow this time. If the browser offers a choice, allow for this visit only, so that step 4 can show **Reconnect**. Expect: `state linked · file planfile.html · no changes`, message line `Reconnect: linked`. Linking writes nothing: the file's modified time in Explorer is unchanged. (If the browser does not ask a second time, click **Link file** again, allow, and note it in the table.)

## 3. Edit, see "saved", reload

1. Click **+ board**, type `Board A`, Enter. On the board's row click **+ list**, type `To do`, Enter. On the list's row click **+ card** three times, for `First card`, `Second card` and `Third card`. Expect: after each one the status line shows `dirty` for a moment and then `saved` with the time. The cards show `#1`, `#2`, `#3`.
2. Press F5 (reconnect if asked). Expect: the board, the list and the three cards are there, and the state is `linked`.

## 4. Close, reopen, reconnect with one click

1. Close every tab that shows the file, then open the file again. Expect: `state needs-permission · file planfile.html`, the data is shown, and **Reconnect** is enabled. (If it says `linked` at once, the browser still holds the permission, because another tab with a local file is open or it was told to allow on every visit: note that in the table.)
2. Click **Reconnect** and allow. Expect: `state linked` after that one click, without a file picker.

## 5. Edit the file in a text editor while it is open

1. Open `planfile.html` in a text editor now, not earlier: the app has rewritten the file since step 2. The data starts after the line `<script type="application/planfile+json" id="planfile-data">`, one record per line.
2. Make these three changes and save once:
   - in the line of the first card, change `"title":"First card"` to `"title":"First card, edited"`;
   - delete the whole line of `Second card`;
   - under the first card's line add the line `{"id":"c_hand","type":"card","list":"LIST","title":"Added by hand"},` with LIST replaced by the `list` value of the line above (it starts with `l_`).
3. Switch to the browser tab. Expect within two seconds: `First card, edited`; `Second card` is gone; `Added by hand` is last in the list and shows `#?` (a hand-made card has no number); the `saved` time is new, because the app writes once to stamp the edits; `Conflict journal: 0`.
4. Reload the file in the editor. Expect: the second card's line is back, with `"deleted":true`; the new stamps (in `fu` of the changed title and of `deleted`, and `c` of the new card) end in `0ext`; the new card has a `pos`.

## 6. The command-line tool while the app is open

```sh
node tools/planfile.mjs apply /mnt/c/Users/necrogami/planfile-test/planfile.html --ops '[{"op":"create","type":"board","id":"b_cli","fields":{"name":"From the CLI"}},{"op":"create","type":"list","id":"l_cli","fields":{"board":"b_cli","name":"Inbox"}},{"op":"create","type":"card","fields":{"list":"l_cli","title":"Made by planfile.mjs"}}]'
```

Expect: it prints `b_cli`, `l_cli` and a card id. In the tab, within two seconds: a board `From the CLI` with the list `Inbox` and the card `Made by planfile.mjs`, which has the next card number. The `saved` time does not change, because the app has nothing to add to what the tool wrote. `Conflict journal: 0`. Running the command a second time fails with `E_EXISTS` and exit code 1 and changes nothing.

## 7. The same file in two tabs

1. While the first tab shows `saved`, open the file in a second tab (reconnect if asked).
2. In tab one add the card `From tab one` to `To do`. Switch to tab two, wait until the card appears, and add `From tab two`. Switch back to tab one.
3. Put the two tabs in two windows side by side and rename `Third card` in both, one right after the other.

Expect: both tabs show both new cards, with different numbers, and the same name for the renamed card (the later rename); both say `saved`; `Conflict journal: 0`, or one entry in the tab whose rename lost if that rename was not yet saved when the other arrived.

## 8. Kill the browser

To kill: end the browser in Task Manager, or run `taskkill /F /IM chrome.exe` (`msedge.exe` for Edge) in a Windows terminal. This closes every window of that browser.

**While linked.** Add the card `Before the kill`, wait for `saved`, kill the browser, open the file again (reconnect if asked). Expect: the card is there and no draft is offered, because nothing was unsaved. (An edit made less than about half a second before a kill has not reached the file yet: it is missing afterwards, the file is intact, and no draft appears.) Close the tab.

**With unsaved work.** A linked tab saves instead of drafting, so this part uses a copy that is not linked.

1. In Explorer copy `planfile.html` to `draft-test.html` and open the copy. Expect: `state unlinked`.
2. Add the card `Typed before the kill` to `To do`. Expect: `dirty`. Wait ten seconds (the browser writes its storage to disk with a delay), then kill the browser.
3. Open `draft-test.html` again. Expect: the card is not shown; a notice says `A draft of unsaved changes from <time> was found. Restore draft merges it in; Discard draft deletes it.`; **Restore draft** and **Discard draft** are enabled. If no draft is offered, repeat from step 2 with a longer wait and note it in the table.
4. Click **Restore draft**. Expect: the card is back; `dirty`; the message line starts `Restore draft: {"changes":`.
5. Click **Link file** and choose `draft-test.html`. Expect: `state linked`, then `saved`. After F5 the card is there and no draft notice appears.

## 9. Save as, New workspace, Open, Merge another file, Download copy

Continue in the tab that shows `draft-test.html`.

1. Click **Save as** and save as `copy.html` in the test folder. Expect: `state linked · file copy.html`. Add the card `Made in the copy`; wait for `saved`.
2. Tick **Save as: a separate workspace with its own docId**, click **Save as**, save as `separate.html`, and untick the box. Expect: `file separate.html`.
3. Click **New workspace**, type `Second workspace`, Enter, and save as `second.html`. Expect: no boards; `state linked · file second.html`.
4. Click **Open** and choose `planfile.html`. Expect: the workspace of steps 3 to 8, with `Before the kill` and without `Typed before the kill` and `Made in the copy`; `file planfile.html`.
5. Click **Merge another file** and choose `copy.html`. Expect: the message line starts `Merge another file: {"changes":` and ends `"conflicts":0}`; both missing cards appear; `saved`.
6. Click **Merge another file** and choose `separate.html`. Expect: `Merge another file failed. E_DIFFERENT_DOC: the other file holds another workspace`, and nothing changes.
7. Click **Download copy**. Expect: a download named `Planfile.html`. Opened from the download folder it shows the same boards and cards, with `state unlinked`.

## 10. Check the files

Run this before step 11.

```sh
node tools/planfile.mjs validate /mnt/c/Users/necrogami/planfile-test/planfile.html
node tools/planfile.mjs info /mnt/c/Users/necrogami/planfile-test/planfile.html
node tools/planfile.mjs info /mnt/c/Users/necrogami/planfile-test/separate.html
```

Expect from `validate`: `ok: <n> records, nothing in quarantine, no orphans`, exit code 0. Expect from the first `info`: `schema: 1`, a `docId`, a `rev` well above 1, `app build: 0.1.0+…`, a `card:` line whose second number is 1 (the card deleted in step 5), `quarantine: 0`, `orphans: 0`. The second `info` shows another `docId`; `info` on `copy.html` or `draft-test.html` would show the first one.

## 11. Update app

This step comes last and uses a copy, because the newer app changes the data to schema 2, which the tool in this repository does not read. It needs a tab of its own, because the updated app only runs after a reload of the updated file.

1. Open `copy.html` in a new tab. Expect: `state linked · file copy.html` without a file picker, at once or after **Reconnect**: the browser has remembered this file since step 9 saved into it, although that tab moved on to other files.
2. Click **Update app** and choose `planfile-next.html`. Expect: the notice `Reload required (app-updated).` and the message line `Update app: linked`.
3. Press F5 (reconnect if asked). Expect: `build 9999.0.0+… · schema 2`, the same boards and cards (those of step 9.1), and `saved` once the state is `linked`.
4. Click **Update app** and choose `planfile.html`. Expect: `Update app failed. E_NEWER_SCHEMA: the source app understands schema 1 but the data is schema 2`.
5. Run `node tools/planfile.mjs validate /mnt/c/Users/necrogami/planfile-test/copy.html`. Expect: it fails with `E_NEWER_SCHEMA` and exit code 1.

## 12. A browser without file pickers (Firefox)

1. Open `planfile.html` in Firefox. Expect: `state unsupported`; the notice `This browser has no file pickers. Changes are kept as a draft; use Download copy to save them.`; **Link file**, **Save as**, **Open** and **Merge another file** are disabled.
2. Click **+ board**, type `From Firefox`, Enter. Expect: `dirty`, and it stays `dirty`.
3. Press F5. Expect: the board is not shown and the draft notice of step 8 appears. Click **Restore draft**. Expect: the board is back.
4. Click **Download copy**. Expect: a download named `Planfile.html`; opened in Chrome it shows the board `From Firefox`.

## 13. Dropbox and Google Drive

With an app of your own at each (README, "Saving to Dropbox or Google Drive"). Do this once for each service.

1. Open a copy of `planfile.html` from disk. In **Settings**, **Connections**, choose the service, type the keys, sign in. Expect: the list of files, empty the first time.
2. Choose **Put this workspace there as a new file**. Expect: the chip names the file and the service, and the file is there on the service's own site.
3. Add a card. Expect: saved within a few seconds; the file on the site has a new version.
4. Do step 1 in another browser with the same keys, and choose **Use** at the file. Change a card in each within the same second. Expect: both changes in both browsers within half a minute.
5. Reload. Expect: connected again without a question.
6. Go offline, reload, add a card, go online. Expect: the notice that the file was not reached, then the card is saved.
7. Withdraw the app's access on the service's site and add a card. Expect: "Saving is paused" with **Sign in…**, within a few hours at the latest; after signing in the card is saved.
8. In the list of files choose **Put this workspace there as a new file** under another name, then delete the first file with the bin beside it. Expect: what the file holds is shown first; afterwards it is among the deleted files on the service's site.
9. Google Drive only: follow the six steps in the form with a new project. Expect: every link opens the page the step is about, the buttons have the names the step gives them, "Publish app" asks for no review, and the sign-in shows no warning about an unverified app. After 8 days, reload. Expect: still connected.
10. **A second place.** With the page saving into one service, choose **Also save here…** at another one and **Also save into a new file there**. Expect: both rows in Connections say what they are. Add a card; expect it in the second file on that service's site within half a minute. Go offline for a minute, add a card, go online. Expect: both files have it. Open the second file's workspace in another browser (**Use**), change a card there, and expect the change in the first browser within a minute.

11. **Your file first.** In Chrome or Edge, with a page that saves into a storage alone (connect one with **Go on without it**): expect the notice that the workspace is only there. Choose **Choose the file…** and pick the HTML file you opened. Expect: the file chip names that file, and the storage's row says "Also saved here". Close the browser, open the file again, allow saving when asked. Expect: both are connected. When there is a newer version: **Update** in Settings puts it into that file, and nothing is downloaded.

## Results

Browser and version: ____________  Windows version: ____________  Build id: ____________  Date: ____________

| Step | Check | Pass or fail | Notes |
| --- | --- | --- | --- |
| 1 | Both builds made and copied | | |
| 2 | Refused permission gives `needs-permission`; **Reconnect** links; nothing written | | |
| 3 | Edits saved; data there after a reload | | |
| 4 | Reopened; reconnected with one click | | |
| 5 | Hand edit picked up: changed title, deleted line, added line | | |
| 6 | Command-line `apply` picked up; no extra write | | |
| 7 | Two tabs end with the same content | | |
| 8 | Kill while linked: nothing lost. Kill with unsaved work: draft offered and restored | | |
| 9 | Save as, separate copy, New workspace, Open, Merge another file, Download copy | | |
| 10 | `validate` and `info` report a sound file | | |
| 11 | Copy linked without a picker; app updated; data migrated after reload; going back refused | | |
| 12 | Firefox: draft kept and restored; Download copy works | | |

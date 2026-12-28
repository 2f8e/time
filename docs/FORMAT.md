# The Planfile file format

Format id `planfile`, schema 1.

A Planfile workspace is one HTML file. The file holds the app (styles and script) and the data (one JSON object in a `<script>` element). This document describes the data and the few parts of the HTML that a tool may rely on. It is a compatibility contract: a file written by these rules is read correctly by every Planfile app of the same or a newer schema, and merges correctly with other copies of the same workspace.

It is written for two readers:

- someone writing a tool that reads or writes workspace files;
- someone editing a workspace in a text editor.

If you only want to change a workspace from a script, use the command-line tool instead (`docs/AGENTS.md`). It follows every rule below for you.

Words in capitals (MUST, MUST NOT, SHOULD, MAY) are requirements in the usual sense.

## Contents

1. [The file](#1-the-file)
2. [A complete example](#2-a-complete-example)
3. [The data text](#3-the-data-text)
4. [The header, and what "content" means](#4-the-header-and-what-content-means)
5. [Records](#5-records)
6. [Stamps](#6-stamps)
7. [Ordering keys](#7-ordering-keys)
8. [Field kinds](#8-field-kinds)
9. [Record types and their fields](#9-record-types-and-their-fields)
10. [Deletion, tombstones and maintenance](#10-deletion-tombstones-and-maintenance)
11. [Card numbers](#11-card-numbers)
12. [Loading: repair, quarantine, orphans](#12-loading-repair-quarantine-orphans)
13. [How copies merge](#13-how-copies-merge)
14. [Two ways to change a file](#14-two-ways-to-change-a-file)
15. [Versions and compatibility](#15-versions-and-compatibility)

## 1. The file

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

The file is UTF-8 without a byte order mark. Files written by the build use `\n` line endings.

Terms used below:

- **Data block**: the `<script>` element with `id="planfile-data"`.
- **Data text**: the characters inside the data block, with `\r\n` turned into `\n` and surrounding whitespace trimmed.
- **Shell**: everything else in the file except the text of the title. The shell is the app.

Rules:

- **Finding the data block.** Search the file text for the exact string ` id="planfile-data"` (with the leading space). From there find the next `>`; the block's body starts after it. From there find the next `</script>`; the body ends before it. Use plain string search. Do not use a regular expression over the whole file or an HTML parser: the app script further down may contain text that looks like markup.
- **The body** of the data block is a newline, the data text, a newline. A reader normalises `\r\n` to `\n` and trims before parsing or comparing.
- **The note at the top** (since 2026.12.4) tells programs and assistants how to change the file. It is part of the shell and the same in every file of a version. It holds none of the strings a reader searches for. Files of older versions have none; a reader MUST NOT rely on it.
- **The data block comes before the app script**, so the app can read it while the page loads.
- **Escaping.** Inside the data text every `<` is written as the six characters `\u003c`, and the characters U+2028 and U+2029 are written as `\u2028` and `\u2029`. Nothing else is escaped beyond what JSON itself requires. Non-ASCII characters are written as themselves. Because of this rule the data text can never contain `</script>` or `<!--`, and it is still plain JSON: `JSON.parse` reads it without any un-escaping step.
- **The title.** The first `<title>` element before the data block holds the workspace name, HTML-escaped (`&amp;`, `&lt;`, `&gt;`, `&quot;`), or `Planfile` when the workspace has no name. A writer that changes the workspace name SHOULD update it.
- **No compression, no base64.** The data is plain JSON that a person can read and edit.
- **Two meta elements describe the app**, not the data: `planfile-build` is the app's build id (`<version>+<12 hex digits>`), `planfile-schema` is the highest data schema that app understands. The data carries its own schema number in its header (section 4).

A tool that changes the data MUST leave every character outside the data block's body and the title text exactly as it found it. In particular it MUST NOT re-serialise the document through an HTML parser.

## 2. A complete example

This is a real file, made with the command-line tool. Only the app's styles and code are left out, at the two places marked `… elided …`.

```html
<!DOCTYPE html>
<!--
PLANFILE: … a note for whoever reads the file as text …
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="planfile-build" content="0.1.0+afe4c38f9b44">
<meta name="planfile-schema" content="1">
<title>Website redesign</title>
<style id="planfile-css">
… the app's styles, elided …
</style>
</head>
<body>
<div id="planfile-app"></div>
<script type="application/planfile+json" id="planfile-data">
{"format":"planfile","schema":1,"docId":"w_0my11a95v3ai4k","rev":4,"savedAt":"2026-12-24T04:00:33.928Z","savedBy":"bho5","hlc":"0my11a9af00bho5",
"records":[
{"id":"ws","type":"workspace","cardSeq":3,"name":"Website redesign","c":"000000000000bld","fu":{"cardSeq":"0my11a96x00wvwh","name":"0my11a95v00ctoh"}},
{"id":"t_bug","type":"label","color":"red","name":"bug","c":"0my11a96x00wvwh"},
{"id":"b_site","type":"board","name":"Sprint board","pos":"a0","c":"0my11a96x00wvwh"},
{"id":"l_done","type":"list","board":"b_site","doneRule":true,"name":"Done","pos":"a1","c":"0my11a96x00wvwh"},
{"id":"l_todo","type":"list","board":"b_site","name":"To do","pos":"a0","c":"0my11a96x00wvwh"},
{"id":"c_0my11a96xkmyt2","type":"card","deleted":true,"list":"l_todo","num":3,"pos":"a2","title":"Old idea","c":"0my11a96x00wvwh","fu":{"deleted":"0my11a9af00bho5"}},
{"id":"c_0my11a96xrtpo7","type":"card","done":true,"doneAt":"2026-12-24T04:00:00Z","list":"l_done","num":2,"pos":"a0","title":"Write docs \u003cdraft>","c":"0my11a96x00wvwh","fu":{"done":"0my11a9af00bho5","doneAt":"0my11a9af00bho5","list":"0my11a9af00bho5","pos":"0my11a9af00bho5"}},
{"id":"c_0my11a96xwi2c8","type":"card","desc":"Users are logged out after one minute.","due":"2026-12-31","labels":["t_bug"],"list":"l_todo","num":1,"pos":"a0","title":"Fix login","c":"0my11a96x00wvwh","fu":{"desc":"0my11a9af00bho5","estimate":"0my11a9af00bho5"}},
{"id":"k_0my11a9830kd2f","type":"check","card":"c_0my11a96xwi2c8","pos":"a1","text":"Write the patch","c":"0my11a98400ukan"},
{"id":"k_0my11a98334b04","type":"check","card":"c_0my11a96xwi2c8","done":true,"pos":"a0","text":"Reproduce the bug","c":"0my11a98400ukan","fu":{"done":"0my11a9af00bho5"}}
],
"quarantine":[
]}
</script>
<script id="planfile-js">
… the app's code, elided …
</script>
</body>
</html>
```

What to notice:

- Line 1 of the data text is the header. `rev` 4 means the file has been saved four times.
- The workspace record `ws` was created by the build, so its `c` is the build's seed stamp `000000000000bld`. Its name was set later, which is recorded in `fu.name`.
- The two lists appear in id order (`l_done` before `l_todo`). Their order on screen comes from `pos`: `a0` (To do) before `a1` (Done).
- The card "Old idea" was deleted. It is still in the file, with `"deleted":true` and a stamp for that field: a tombstone.
- The card "Write docs <draft>" has its `<` written as `\u003c`. It was moved to the list `l_done` after it was created, so `list` and `pos` have entries in `fu`.
- The card "Fix login" was created with an `estimate`, which was later cleared. The field is gone, but `fu.estimate` remains: that stamp is what lets the clearing win a merge.
- The label `t_bug` has `"color":"red"`. A label with the default colour `gray` would have no `color` key at all.
- The quarantine is empty.

## 3. The data text

The data text is one JSON object, laid out with one record per line so that a diff shows one line per changed record and line-based tools work well.

```
{"format":"planfile","schema":1,"docId":"w_…","rev":42,"savedAt":"…","savedBy":"a7fz","hlc":"…",
"records":[
{…},
{…}
],
"quarantine":[
]}
```

**Layout a writer MUST produce:**

1. Line 1: `{`, the header keys and values (section 4), then a comma.
2. `"records":[`
3. One record per line, each followed by a comma except the last.
4. `],`
5. `"quarantine":[`
6. One quarantine entry per line, each followed by a comma except the last.
7. `]}`

There is no whitespace inside a line other than what the values themselves contain. An empty list is the opening line directly followed by the closing line, as in the example.

**What a reader MUST accept:** any valid JSON object with these keys, in any layout. A file that was re-indented by hand, or whose keys are in another order, still loads. A missing `quarantine` is read as an empty list. The data is rejected only when it is not a JSON object, `format` is not `"planfile"`, `schema` is not a whole number, `records` is not a list, or `quarantine` is present and not a list.

**Record order.** Records are grouped by type, in this order: `workspace`, `member`, `label`, `sprint`, `board`, `list`, `card`, `check`, `comment`, `link`, `view`, `move`, then unknown types by type name. Within a type they are sorted by `id` (comparing UTF-16 code units, as JavaScript's `<` does on strings). Ids made by the engine start with their creation time, so new records are appended within their group.

**Key order within a record.** `id`, `type`, then the field keys in code-unit order, then `c`, then `fu` (its keys in code-unit order).

**Omissions.**

- A field whose value is `null`, or equal to its default (section 8), is not written.
- An entry in `fu` equal to the record's `c` is not written. An empty `fu` is not written.
- A field that is not written can still have an entry in `fu`. That is how a cleared field is recorded.

**Size.** The engine handles 10 MB of data text. Above 32 MB it warns; it does not refuse.

## 4. The header, and what "content" means

The header is every key of the data object except `records` and `quarantine`.

| Key | Value | Meaning |
| --- | --- | --- |
| `format` | the string `planfile` | Identifies the format. |
| `schema` | whole number | The schema the data is written in. This document describes schema 1. |
| `docId` | id string or `null` | Identifies the workspace across copies. `null` in a freshly built file; set to `w_…` by the first change. Two files with the same `docId` are copies of one workspace and can be merged. |
| `rev` | whole number | A save counter. |
| `savedAt` | ISO 8601 UTC string or `null` | When the file was last saved. |
| `savedBy` | 4 characters or `null` | The client id of the writer that saved it (section 6). |
| `hlc` | stamp | The highest stamp this file has seen. At least as large as every stamp in the records. |

The seven keys are written in this order; a missing one is written as `null`. Unknown header keys are preserved and written after them in code-unit order.

**Content and bookkeeping.** `rev`, `savedAt`, `savedBy` and `hlc` are *bookkeeping*. Everything else (the other header keys, the records, the quarantine) is *content*.

- Bookkeeping is written only by a save and is ignored whenever two copies are compared. Two files with the same content and different bookkeeping are equal.
- A writer that changes nothing in the content MUST NOT rewrite the file.
- A save sets `rev` to one more than the larger of the `rev` it has in memory and the `rev` on disk, sets `savedAt` and `savedBy`, and sets `hlc` to the highest stamp it has issued or seen.

The header is also how an app tells who changed the file underneath it (section 14): a file whose header is exactly the one the app last saw was edited by something that does not maintain the header, such as a text editor.

## 5. Records

A record is a flat JSON object.

| Key | Meaning |
| --- | --- |
| `id` | Unique across all types. Matches `[A-Za-z0-9_-]{1,40}`. |
| `type` | The record type. Matches `[a-z][A-Za-z0-9]{0,31}`. |
| `c` | The stamp of the record's creation. |
| `fu` | An object from field name to the stamp of that field's last write. |
| anything else | A field. Field names match `[a-z][A-Za-z0-9]{0,31}` and are never one of the four keys above. |

**Ids.** The engine makes ids as `<type letter>_<9 base-36 digits of the creation time in milliseconds, zero padded><5 random base-36 characters>`, for example `c_0my11a96xwi2c8`. Base-36 digits are `0-9a-z`. An outside tool may use any unique string that matches the pattern, for example `b_site`. The workspace record always has the id `ws`. The type letters are listed in section 9; records of unknown types get the letter `x`.

**Effective stamp.** A field with an entry in `fu` was last written at that stamp. A field with no entry was last written at `c`. This is the field's effective stamp. It applies to fields that are not written too: in the example, `estimate` on "Fix login" has the effective stamp `0my11a9af00bho5`, and `title` has the stamp of `c`.

**Deletion is a field**, `deleted: true` (section 10).

**Unknown data is preserved.** A field the engine does not know on a type it knows, a record whose type it does not know, and a header key it does not know are all kept exactly as written, merged like any other field, and written back. The engine never drops data it does not understand. A value of an unknown field is written back with its inner key order unchanged.

## 6. Stamps

A stamp says when and where a field was written. It is 15 characters from `[0-9a-z]`:

| Characters | Meaning |
| --- | --- |
| 1 to 9 | Milliseconds since the Unix epoch, in base 36, zero padded. |
| 10 and 11 | A counter, in base 36 (`00` to `zz`, 0 to 1295). |
| 12 to 15 | The client id of the writer. |

Example: `0my11a96x00wvwh` is time `0my11a96x`, counter `00`, client `wvwh`.

**Stamps compare as plain strings.** A later write has a larger stamp. That one comparison is the whole conflict rule of the format.

**Client ids.** A writer picks a random client id from `[0-9a-z]{4}` for each run (each page load of the app, each run of the command-line tool), not starting with `0`. Two browser tabs on one file are two clients. Ids that start with `0` are reserved:

| Client | Used for |
| --- | --- |
| `0bld` | The build's seed data. The seed stamp is `000000000000bld` (time zero). |
| `0ext` | Outside edits that carried no stamp and were stamped by the engine when it adopted them. |
| `0mig` | Fields written by a schema migration. |

**Issuing a stamp.** A writer keeps a clock with a time and a counter. To issue a stamp it takes the later of the wall clock and the time of the last stamp it issued or saw. If that moved the time forward the counter restarts at `00`; otherwise the counter goes up by one, and past `zz` it rolls over into the next millisecond. Before it issues anything, a writer MUST have seen the header's `hlc` and every stamp in the data. The result: every stamp a writer issues is larger than every stamp already in the file, even when its wall clock is behind.

**One stamp per change.** Everything written by one transaction (one user action, one `apply` of the command-line tool) carries the same stamp.

**Clock skew.** A stamp more than 24 hours ahead of the reader's wall clock is accepted; the app reports it. A device whose clock runs far ahead wins every conflict until the others catch up. Nothing in the format prevents that.

## 7. Ordering keys

Boards, lists within a board, cards within a list, checklist items within a card, and views within a board are ordered. Each such record has a string field `pos` matching `[0-9A-Za-z]{1,64}`.

**Order is by `pos`, then by `id`**, both compared by code unit (digits sort before upper-case letters, which sort before lower-case letters). Records are siblings when they have the same type and the same container.

Two records may have the same `pos` (two devices each appended a card to the same list). The `id` breaks the tie, so every copy shows the same order.

**Keys the engine makes.** The engine generates keys by fractional indexing in base 62 (digits `0-9A-Za-z`), so that a key can always be made between two others without touching any other record:

- A key is an integer part followed by an optional fraction.
- The integer part starts with a letter that fixes its length: `a` is followed by one digit (`a0` … `az`), `b` by two (`b00` … `bzz`), and so on up to `z`. Going down from `a0`: `Zz` … `Z0`, then `Yzz` … `Y00`, and so on down to `A`.
- The fraction is any digits after the integer part and never ends in `0`.
- The first key is `a0`. Appending gives `a1`, `a2`, …; prepending gives `Zz`, `Zy`, …; inserting between `a0` and `a1` gives `a0V`.

**What an outside tool may write.** Any string that matches the pattern is a valid `pos`; the order rule above is all a reader applies. A hand-written record may leave `pos` out: it is then placed after its siblings when the file is loaded (section 12). A `pos` that does not match the pattern sends the record to quarantine.

**Rebalancing.** When the engine moves a record and would need a key longer than 32 characters, or finds two neighbours with equal `pos`, or cannot make a key between them (keys not of its own scheme), it first rewrites the `pos` of every sibling to short, evenly spaced keys, in the same transaction.

## 8. Field kinds

Every known field has a kind. The kind decides what values are valid and what a reader repairs.

| Kind | Stored as | Valid values | Default |
| --- | --- | --- | --- |
| `string` | string | Any text, on one line by convention, trimmed. No text is too long. | none |
| `text` | string | Long text, Markdown by convention. No text is too long. Not trimmed. | none |
| `int` | number | A finite whole number. | none |
| `number` | number | A finite number. | none |
| `bool` | `true` or `false` | | `false` |
| `date` | string | `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. Local time, no zone. Month 01 to 12, day 01 to 31. | none |
| `instant` | string | ISO 8601 in UTC, ending in `Z`: `YYYY-MM-DDTHH:mm`, optionally `:ss` and a fraction, then `Z`. | none |
| `ref` | id string | The id of a record of the named type. | none |
| `set` | array of id strings | Ids of records of the named type, without repeats, sorted by code unit. | empty |
| `enum` | string | One of a fixed list. | given per field |
| `json` | any JSON value | Opaque to the engine and merged as one value. | none |

"Default: none" means the field has no value unless written. A field equal to its default is not written to the file (section 3), so a `bool` field appears only as `true`, and a `set` only when it has members.

Notes:

- **An empty string is "no value".** For `string` and `text` fields an empty string (for `string`: empty after trimming) is the same as an absent field and is not written.
- **No value is too long.**
- **`ref` and `set` values are not checked against the records on load.** A `ref` that names a missing record makes an orphan only when the field is required (section 12). A `set` may name records that are deleted or no longer exist; a reader should skip those members.
- Every type also has the field `deleted` (`bool`), and every ordered type has `pos` (section 7).

**Repairs a reader makes** when it loads a file. These are the only ones; they are lossless. Any other invalid value of a known field sends the whole record to quarantine (section 12).

| Field kind | Written as | Read as |
| --- | --- | --- |
| `string` | surrounding whitespace | trimmed |
| `int`, `number` | a numeric string, such as `"3"` | the number |
| `date` | a full ISO date-time, such as `2026-12-31T10:30:00Z` or `2026-12-31T00:00:00+01:00` | the date, with the time if it is not midnight: `2026-12-31T10:30`, `2026-12-31`. The zone is dropped, not converted. |
| `set` | a single id string | a set with that one member |
| `set` | repeated or unsorted members | unique and sorted |

`instant` fields are not repaired: anything but a UTC string ending in `Z` is invalid.

**Merge rules.** Each field merges by one of two rules (section 13): `lww`, where the later stamp wins, is the rule for every field except those marked `max`, where the larger value wins whatever the stamps say. `max` is for counters, which must never go down.

## 9. Record types and their fields

Schema 1 defines eleven types. "Ordered within X" means the type has `pos` and its siblings are the records with the same value in the field X. "Required" fields must be present when a record is created through the engine; see the notes after the tables for what a missing one means in a file.

Boards, lists, cards, checklist items and labels are used by the app today. Comments, members, sprints, links and views are defined so that later features need no migration; nothing writes them yet.

The colour list used by two types is: `green`, `yellow`, `orange`, `red`, `purple`, `blue`, `teal`, `pink`, `gray`.

### workspace

Exactly one, with the id `ws`. Id letter `w` (used for `docId`). Not ordered.

| Field | Kind | Notes |
| --- | --- | --- |
| `name` | string | The workspace name; also the file's title. |
| `cardSeq` | int, merge rule `max` | The highest card number handed out (section 11). |
| `keyPrefix` | string | A prefix for card numbers, for display. |
| `settings` | json | Known keys: `purgeDays` (default 90) and `archiveDays` (default 0, meaning never). See section 10. |

### member — id letter `u`

Not ordered. Shared by the whole workspace.

| Field | Kind | Notes |
| --- | --- | --- |
| `name` | string | |
| `color` | enum of the colour list | Default `gray`. |

### label — id letter `t`

Not ordered. Shared by the whole workspace, not per board.

| Field | Kind | Notes |
| --- | --- | --- |
| `name` | string | |
| `color` | enum of the colour list | Default `gray`. |

### sprint — id letter `s`

Not ordered.

| Field | Kind | Notes |
| --- | --- | --- |
| `name` | string | |
| `start` | date | |
| `end` | date | |
| `state` | enum: `planned`, `active`, `closed` | Default `planned`. |

### board — id letter `b`

Ordered (all boards are siblings).

| Field | Kind | Notes |
| --- | --- | --- |
| `name` | string | |
| `desc` | text | |
| `hideTicks` | bool | The cards have no checkbox on screen; the list says whether a card is done. Changes nothing about `done` itself. Since 2026.12.5; older ones keep it and show the checkbox. |
| `archived` | bool | |
| `pos` | ordering key | |

### list — id letter `l`

Ordered within `board`.

| Field | Kind | Notes |
| --- | --- | --- |
| `board` | ref to board | Required. |
| `name` | string | |
| `wip` | int | A work-in-progress limit. |
| `doneRule` | bool | Cards moved here count as done. |
| `collapsed` | bool | |
| `archived` | bool | |
| `pos` | ordering key | |

### card — id letter `c`

Ordered within `list`. A card's board is its list's board; a card does not store it.

| Field | Kind | Notes |
| --- | --- | --- |
| `list` | ref to list | Required. |
| `title` | string | Required. |
| `desc` | text | Markdown. |
| `num` | int | The card's number (section 11). |
| `labels` | set of label | |
| `assignees` | set of member | |
| `due` | date | |
| `start` | date | |
| `done` | bool | |
| `doneAt` | instant | |
| `estimate` | number | |
| `cover` | string | |
| `archived` | bool | |
| `archivedAt` | instant | |
| `sprint` | ref to sprint | |
| `template` | bool | |
| `recur` | json | |
| `pos` | ordering key | |

### check — id letter `k`

A checklist item. Ordered within `card`.

| Field | Kind | Notes |
| --- | --- | --- |
| `card` | ref to card | Required. |
| `text` | string | |
| `done` | bool | |
| `pos` | ordering key | |

### comment — id letter `m`

Not ordered (listed by id, which is by creation time for engine-made ids).

| Field | Kind | Notes |
| --- | --- | --- |
| `card` | ref to card | Required. |
| `body` | text | |
| `author` | ref to member | |

### link — id letter `n`

Not ordered.

| Field | Kind | Notes |
| --- | --- | --- |
| `from` | ref to card | Required. |
| `to` | ref to card | Required. |
| `kind` | enum: `blocks`, `relates` | Default `relates`. |

### view — id letter `v`

A saved view. Ordered within `board`.

| Field | Kind | Notes |
| --- | --- | --- |
| `board` | ref to board | Required. |
| `name` | string | |
| `config` | json | |
| `pos` | ordering key | |

### move — id letter `e`

A card went from one list to another. The app and the command-line tool write one beside every such change, in the same transaction; the time of the move is the time in its stamp `c`. Not ordered. Since 2026.12.6; the schema is the same, and an older app keeps these records as it keeps every type it does not know (section 5).

| Field | Kind | Notes |
| --- | --- | --- |
| `card` | ref to card | Not required, so that a move never becomes an orphan when an older app deletes its card. |
| `from` | ref to list | The list may be deleted, or gone. |
| `to` | ref to list | |
| `since` | UTC instant | Since when the card had been in `from`. Only where no other move says so: it came there before moves were kept, by an older app or by hand. |

Which list a card is in is said by the card alone. The moves are its history and may have gaps: an older app and an edit by hand write none. An outside tool that moves a card may add one, and need not. Deleting a card deletes its moves; the moves of a card that was purged are deleted by maintenance.

### Notes on "required"

- The engine refuses to *create* a record without its required fields, and refuses a `ref` that does not name a live record of the right type.
- A record *in a file* is not rejected for lacking one. A record whose required `ref` is missing, or names a record that does not exist, is deleted, or has another type, is an **orphan** (section 12). A card without a `title` loads as a card with no title.

## 10. Deletion, tombstones and maintenance

**Deleting** a record sets its field `deleted` to `true`. The record stays in the file with all its other fields, as a *tombstone*. It has to stay: a copy of the workspace that has not seen the deletion still holds the record, and the only thing that can tell that copy "this was deleted" is the stamped `deleted` field. A tombstone is hidden from ordinary queries.

**Containment.** Deleting a board, list or card through the engine also deletes what it contains, with the same stamp:

- a board: its lists and views, and what those contain;
- a list: its cards, and what those contain;
- a card: its checklist items, its comments, and the links from or to it.

**Restoring** sets `deleted` back to false (the field is no longer written; its stamp in `fu` stays). Restoring a record through the engine also restores the records of its own subtree that were deleted by the same transaction (those whose `deleted` stamp equals its own), and nothing else.

**A later edit does not bring a deleted record back.** `deleted` merges like any other field. A record deleted on one device and renamed on another ends up deleted, with the new name.

**Purge.** A tombstone whose `deleted` stamp is older than `settings.purgeDays` days (default 90) is removed from the data for good by the app's maintenance. The consequence: a copy of the workspace that stayed offline for longer than `purgeDays` can bring a purged record back when it is merged, because nothing is left to say it was deleted.

**Archive clean-up.** When `settings.archiveDays` is above 0, cards with `archived` true and an `archivedAt` older than that many days are deleted (they become tombstones).

Maintenance runs in the app before the first save of a session and at most once every 24 hours after that. The command-line tool does not run it.

## 11. Card numbers

Creating a card through the engine sets its `num` to `ws.cardSeq + 1` and raises `cardSeq`, in the same transaction.

- `cardSeq` merges by the `max` rule and is never lowered, not by undo and not by restoring a snapshot. A number is not handed out twice by one copy.
- Two copies can each hand out the same number while apart. After a merge, the engine repairs this: among the live cards that share a `num`, the one with the smallest `(c, id)` keeps it, and the others, in `(c, id)` order, take `cardSeq + 1` onward. The repair is not part of the merge itself; the app and the command-line tool run it after every merge.
- A card written by hand has no number unless you write one.

## 12. Loading: repair, quarantine, orphans

When a file is loaded, each entry of `records` is checked in file order.

**Quarantine.** An entry goes to quarantine, whole, when any of these is true:

- it is not a JSON object;
- `id` is missing or does not match the id pattern;
- `type` is missing or does not match the type-name pattern;
- an earlier record in the file already has that `id`;
- a key that is not `id`, `type`, `c` or `fu` does not match the field-name pattern;
- `c` is present and is not a stamp;
- `fu` is present and is not an object from field names to stamps;
- a known field has a value that is invalid for its kind and is not one of the repairs in section 8.

A quarantined entry is appended to the `quarantine` list, verbatim. The engine writes that list back on every save and never changes or drops an entry. The app lists each entry with the reason. To get a record out of quarantine, a person repairs the entry and moves it back into `records` (see `docs/AGENTS.md` for when that is safe to do).

A `null` value for `c`, for `fu` or for an entry of `fu` counts as absent.

**Repairs.** The lossless repairs of section 8 are applied to known fields.

**The workspace record.** If no record has the id `ws`, one is added.

**Missing pieces are legal in hand-written records:**

- A record without `c` is given one, stamped by the loader's clock with the client `0ext`.
- An ordered record without `pos` is placed after its siblings and given a key (several such siblings: in `id` order).

**Orphans.** A record whose required `ref` (section 9) does not name a live record of the right type is valid but an *orphan*. Orphans stay in `records`, are left out of ordinary queries, and are listed by the app and by `validate`. The app can move orphan cards into a list named "Recovered".

Loading never writes. Whatever loading changed (a repair, a new quarantine entry, a stamp or key that was filled in) is written by the next save.

## 13. How copies merge

Two files with the same `docId` are copies of one workspace. They are merged record by record and field by field. The result does not depend on the order in which copies are merged, or on how often.

**Records.** A record present in only one copy is taken as it is. Nothing is ever treated as deleted because it is missing from one copy; only a tombstone deletes.

**Fields.** For a record present in both copies, each field is decided on its own:

- A copy *speaks* about a field when it holds a value for it, or has an entry in `fu` for it that is later than the record's own `c` (the field was cleared). Otherwise it is *silent*.
- A silent copy never overrides the other. Silent and silent stays absent.
- When both speak, the value with the later effective stamp wins.
- At equal stamps with different values (possible only after hand edits), the value whose canonical JSON text is larger wins. Canonical JSON has object keys sorted.
- `max` fields take the larger value and the later stamp.
- The merged `c` is the smaller of the two. Each kept value keeps its effective stamp.

One consequence matters to anyone editing by hand: **a field that was simply removed from a record, with no stamp, is silent.** Another copy that still holds the value brings it back. To clear a field so that it stays cleared, the clearing must carry a stamp (the command-line tool does this when a field is set to `null`).

**Deletion** is the field `deleted` and merges by the same rule.

**Header.** `schema` must be equal; migrate the older copy first. Two different non-null `docId`s are refused; a `null` `docId` takes the other's. `rev` and `hlc` are each the larger of the two; `savedAt` and `savedBy` come from the copy with the larger `rev`. An unknown header key present in one copy is kept; present in both with different values, the one with the larger canonical JSON text is kept.

**Quarantine.** The two lists are united, exact duplicates removed, and sorted by JSON text.

**Two records with one id and different types** (hand edits only): the record with the larger type name wins whole.

## 14. Two ways to change a file

A file can be changed from outside the app in two ways. They are told apart by the header, and they must not be mixed.

### As a writer

A writer does what the app does:

1. Reads the header's `hlc` and every stamp before issuing its own (section 6).
2. Gives every field it writes a stamp: a new record gets `c`; a changed or cleared field of an existing record gets an entry in `fu`.
3. Deletes by setting `deleted` to `true`, with its stamp. It never removes a line.
4. Changes the header: `rev` + 1, `savedAt`, `savedBy`, and `hlc` set to the highest stamp it has seen or issued.
5. Writes the data text in the layout of section 3, replacing only the body of the data block (and the title text if the name changed).
6. Replaces the file in one step (write a temporary file beside it, then rename), so that no reader ever sees half a file.

An app that has the file open sees a header different from the one it last read or wrote, concludes that another writer saved, and merges the file into what it has in memory by the rules of section 13. Nothing missing from the file is treated as deleted.

The command-line tool is such a writer.

### As a hand edit

A hand edit changes values and leaves the header and all stamps alone.

An app that has the file open sees a changed file with exactly the header it last read or wrote, and concludes that the change was made by hand on top of the data it knows (its *base*). It then *adopts* the edit before merging:

- a field whose value differs from the base while its stamp does not gets a fresh stamp with the client `0ext`;
- a record that is in the file and not in the base, and has no `c`, gets one;
- a record that is in the base and missing from the file is marked deleted with a fresh stamp. The exception is a record whose line is still in the file but broken, so that it went to quarantine on this read: it is not deleted, and the broken line waits in quarantine.

Adopted edits carry a stamp newer than anything in the app's memory, so a hand edit beats an unsaved edit to the same field in the app. The app then saves the result, with stamps and a new header.

The `git-merge` command of the command-line tool applies the same rule to each side of a git merge, against the common ancestor.

### What goes wrong when the two are mixed

- **Header changed, values not stamped.** The app takes the file for a writer's save and merges. A value changed without a stamp ties with the app's own copy of the old value and may lose; a field removed without a stamp is silent and comes back; a removed line is not a deletion, and the record comes back.
- **Hand edit, then a writer saves before any app adopted it.** The same: the writer has no base to compare with and cannot know what was changed by hand. It keeps the values it finds and stamps only records that have no `c`.

So: after editing by hand, let an app that has the file open pick the edit up (or run `git-merge`, if the file lives in git) before any writer touches the file. Or do not edit by hand at all, and use a writer.

## 15. Versions and compatibility

**Schema numbers.** `schema` in the header is the schema of the data. `<meta name="planfile-schema">` is the highest schema the app in the file understands. They may differ: an app can sit on older data until it migrates it.

**Promises:**

- A newer app always reads an older schema. It migrates the data in memory when it loads the file and writes the new schema with its next save.
- An older app never writes a newer schema. An app that finds data with a schema above its own shows it read-only and does not save. The command-line tool refuses such a file with `E_NEWER_SCHEMA`.
- Unknown fields, unknown record types and unknown header keys survive a round trip through any app or tool with the same schema number (section 5).

**Migrations are deterministic.** A migration from schema `n` to `n + 1` is a pure function of the data: it never reads the clock or random numbers. A field it derives from another field carries that field's stamp. A field with no source is stamped with the record's `c`, with the client part replaced by `0mig`. Two devices that migrate the same file therefore produce the same data, and merging their results changes nothing. Schema 1 is the first schema; there is no migration yet.

**The app's build id** (`<meta name="planfile-build">`) is `<version>+<first 12 hex digits of the SHA-256 of the app's styles and script>`. Linking and saving never look at it, and never change the app in the file: only `schema` decides whether an app may write a file.

**Replacing the app in a file** keeps the data text and the title and takes everything else from another Planfile file (`update-app` in the command-line tool). The new app must understand a schema at least as new as the data's. The data text is not touched; if the new app has a newer schema, it migrates the data the next time it loads.

**For tool authors.** Check `format` and `schema` before anything else. Refuse to write when `schema` is above what you implement. Preserve what you do not understand: unknown keys in the header, unknown fields, unknown types, and every entry of `quarantine`.

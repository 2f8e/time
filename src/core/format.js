// The file format (spec section 6): the data text (F8 to F13), the data block inside a file's text
// (F2, F3, F5) and the file template (6.1, F7). Works on text only, so it runs in Node and the browser.
import { APP } from '../parts/app.js'
import { SEED_STAMP } from './clock.js'
import { PlanfileError } from './errors.js'
import { GUIDE } from './guide.js'
import { cmp, escapeForScript, escapeHtml } from './json.js'
import { canonRecord, recordLine, valueOf } from './record.js'
import { compareRecords } from './registry.js'

/** F13: header keys written only by a save and ignored whenever two copies are compared. */
export const BOOKKEEPING = Object.freeze(['rev', 'savedAt', 'savedBy', 'hlc'])
/** F12: the header keys every file has, in the order they are written. */
export const HEADER_ORDER = Object.freeze(['format', 'schema', 'docId', 'rev', 'savedAt', 'savedBy', 'hlc'])

const FORMAT = APP.family
const DEFAULT_TITLE = APP.name
const CONTENT_ORDER = Object.freeze(HEADER_ORDER.filter((k) => !BOOKKEEPING.includes(k)))

// Closing tags are assembled from halves so that this source can itself sit inside a script element (B3).
const CLOSE_SCRIPT = '</scr' + 'ipt>'
const CLOSE_STYLE = '</sty' + 'le>'
// The markers a file is searched for are assembled from halves as well: this source is part of the app script,
// and a damaged file that lacks one of them must not find it again further down, inside the app code (12.3).
const DATA_MARK = ' id="' + FORMAT + '-data"'
const TITLE_OPEN = '<title>'
const TITLE_CLOSE = '</title>'
const BUILD_OPEN = '<meta name="' + FORMAT + '-build" content="'
const SCHEMA_OPEN = '<meta name="' + FORMAT + '-schema" content="'
const APP_OPEN = '<meta name="' + FORMAT + '-app" content="' // only in the files of an app that is not the first of its family
const CSS_OPEN = '<style id="' + FORMAT + '-css">'
const JS_OPEN = '<script id="' + FORMAT + '-js">'

// The template of spec 6.1, cut where the six variable parts go. The signs of the comment are in halves as well (B3).
const T_GUIDE = '<' + '!--' + GUIDE + '--' + '>\n'
const T_HEAD = '<!DOCTYPE html>\n' + T_GUIDE + '<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' + BUILD_OPEN
const T_SCHEMA = '">\n' + SCHEMA_OPEN
const T_APP = '">\n' + APP_OPEN
const T_TITLE = '">\n' + TITLE_OPEN
const T_CSS = TITLE_CLOSE + '\n' + CSS_OPEN
const T_DATA = CLOSE_STYLE + '\n</head>\n<body>\n<div id="' + FORMAT + '-app"></div>\n<script type="application/' + FORMAT + '+json"' + DATA_MARK + '>'
const T_JS = CLOSE_SCRIPT + '\n' + JS_OPEN
const T_END = CLOSE_SCRIPT + '\n</body>\n</html>\n'

const ENTITIES = Object.freeze({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })

/** The inverse of escapeHtml, in one pass so that `&amp;lt;` comes back as `&lt;`. */
function unescapeHtml(s) {
  return s.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])
}

/** F5: the text for the title element. */
function titleText(title) {
  return title === undefined || title === null || title === '' ? DEFAULT_TITLE : String(title)
}

function isHeaderKey(k) {
  return k !== 'records' && k !== 'quarantine'
}

/** F4 applied to one JSON value; undefined (and anything JSON cannot hold) is written as null. */
function jsonText(v) {
  const s = v === undefined ? undefined : JSON.stringify(v)
  return s === undefined ? 'null' : escapeForScript(s)
}

/** Header keys outside HEADER_ORDER, in code-unit order (F12). */
function unknownHeaderKeys(data) {
  return Object.keys(data).filter((k) => isHeaderKey(k) && !HEADER_ORDER.includes(k) && data[k] !== undefined).sort(cmp)
}

/**
 * Line 1 of the data text without its trailing comma (F8, F12). It is assembled as text, key by key, because an
 * object would move integer-like keys to the front. `fixed` is HEADER_ORDER, or CONTENT_ORDER for contentKey.
 */
function headerLine(data, fixed) {
  const parts = []
  for (const k of fixed) parts.push('"' + k + '":' + jsonText(data[k]))
  for (const k of unknownHeaderKeys(data)) parts.push(jsonText(k) + ':' + jsonText(data[k]))
  return '{' + parts.join(',')
}

/** F8: the whole data text for a given first line. */
function layout(data, firstLine) {
  const records = sortRecords(data.records)
  const lines = new Array(records.length)
  for (let i = 0; i < records.length; i++) lines[i] = recordLine(records[i])
  const held = data.quarantine || []
  const entries = new Array(held.length)
  for (let i = 0; i < held.length; i++) entries[i] = jsonText(held[i])
  return (
    firstLine + ',\n"records":[\n' + lines.join(',\n') + (lines.length ? '\n' : '') +
    '],\n"quarantine":[\n' + entries.join(',\n') + (entries.length ? '\n' : '') + ']}'
  )
}

/** A fresh workspace (filled data): docId null, bookkeeping at zero, the one `ws` record stamped SEED_STAMP. */
export function emptyData(schema) {
  return {
    format: FORMAT,
    schema,
    docId: null,
    rev: 0,
    savedAt: null,
    savedBy: null,
    hlc: SEED_STAMP,
    records: [canonRecord({ id: 'ws', type: 'workspace', c: SEED_STAMP })],
    quarantine: [],
  }
}

/**
 * Data text → raw data. Accepts any valid JSON with the right keys, whatever its layout (F8 reader side).
 * Throws E_NOT_PLANFILE otherwise. A missing `quarantine` becomes [].
 */
export function parseDataText(text) {
  if (typeof text !== 'string') throw new PlanfileError('E_NOT_PLANFILE', 'the data text is not text')
  const body = (text.indexOf('\r\n') < 0 ? text : text.replace(/\r\n/g, '\n')).trim()
  let data
  try {
    data = JSON.parse(body)
  } catch (err) {
    throw new PlanfileError('E_NOT_PLANFILE', 'the data block is not valid JSON: ' + err.message)
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new PlanfileError('E_NOT_PLANFILE', 'the data block is not a JSON object')
  if (data.format !== FORMAT) throw new PlanfileError('E_NOT_PLANFILE', 'the data block does not have "format":"' + FORMAT + '"')
  if (!Number.isInteger(data.schema)) throw new PlanfileError('E_NOT_PLANFILE', '"schema" is not a whole number')
  if (!Array.isArray(data.records)) throw new PlanfileError('E_NOT_PLANFILE', '"records" is not a list')
  if (data.quarantine === undefined || data.quarantine === null) data.quarantine = []
  else if (!Array.isArray(data.quarantine)) throw new PlanfileError('E_NOT_PLANFILE', '"quarantine" is not a list')
  return data
}

/** A plain object holding every header key that `data` has (everything except records and quarantine). */
export function headerOf(data) {
  const out = {}
  const put = (k) => Object.defineProperty(out, k, { value: data[k], enumerable: true, writable: true, configurable: true })
  for (const k of HEADER_ORDER) if (data[k] !== undefined) put(k)
  for (const k of unknownHeaderKeys(data)) put(k)
  return out
}

/**
 * G9: true when every header key is equal, bookkeeping included. Takes data objects or headers. Two headers are
 * equal exactly when serializeData would write the same first line for them.
 */
export function sameHeader(a, b) {
  return headerLine(a, HEADER_ORDER) === headerLine(b, HEADER_ORDER)
}

/** A new array in F9 order: by type in the registry's order, then by id. */
export function sortRecords(records) {
  return records.slice().sort(compareRecords)
}

/** Filled data → data text, exactly F8 to F12. Record lines come from recordLine(), so unchanged records cost nothing (S10). */
export function serializeData(data) {
  return layout(data, headerLine(data, HEADER_ORDER))
}

/**
 * F13: a string that is equal for two data objects exactly when their content is equal. It is the data text
 * without the four bookkeeping keys, so it costs one join of the cached record lines.
 */
export function contentKey(data) {
  return layout(data, headerLine(data, CONTENT_ORDER))
}

/** F2 with the position of the marker as well. indexOf only: file text is never parsed as HTML. */
function findBlock(html) {
  if (typeof html !== 'string') return null
  const mark = html.indexOf(DATA_MARK)
  if (mark < 0) return null
  const open = html.indexOf('>', mark + DATA_MARK.length)
  if (open < 0) return null
  const end = html.indexOf(CLOSE_SCRIPT, open + 1)
  if (end < 0) return null
  return { mark, start: open + 1, end }
}

/** F2: { start, end } of the data block's body in the file text, or null when there is no block. */
export function locateDataBlock(html) {
  const block = findBlock(html)
  return block ? { start: block.start, end: block.end } : null
}

/** F3: the data text of a file (the block body with \r\n normalised, trimmed), or null when there is no block. */
export function extractDataText(html) {
  const block = findBlock(html)
  if (!block) return null
  const body = html.slice(block.start, block.end)
  return (body.indexOf('\r\n') < 0 ? body : body.replace(/\r\n/g, '\n')).trim()
}

/**
 * Splice (spec 6.2): the same file text with the block body replaced by newline, data text, newline (F3) and the
 * text of the first title element before the block replaced by the escaped title (F5). Every other character is
 * kept. A file with no title before the block only gets the new body. Throws E_NOT_PLANFILE when there is no block.
 */
export function spliceFile(html, dataText, title) {
  const block = findBlock(html)
  if (!block) throw new PlanfileError('E_NOT_PLANFILE', 'the file has no Planfile data block')
  const body = '\n' + dataText + '\n'
  const open = html.indexOf(TITLE_OPEN)
  if (open >= 0 && open < block.mark) {
    const from = open + TITLE_OPEN.length
    const to = html.indexOf(TITLE_CLOSE, from)
    if (to >= 0 && to < block.mark) {
      return html.slice(0, from) + escapeHtml(titleText(title)) + html.slice(to, block.start) + body + html.slice(block.end)
    }
  }
  return html.slice(0, block.start) + body + html.slice(block.end)
}

/**
 * Canonical render (spec 6.2): the file text, exactly the layout of spec 6.1. css, js and dataText go in verbatim.
 * `app`: which app of the family the code is; not given, this one.
 */
export function renderFile({ css, js, build, schema, title, dataText, app = APP.app }) {
  return (
    T_HEAD + escapeHtml(build) + T_SCHEMA + String(schema) + (app === null ? '' : T_APP + escapeHtml(app)) + T_TITLE + escapeHtml(titleText(title)) + T_CSS + css +
    T_DATA + '\n' + dataText + '\n' + T_JS + js + T_END
  )
}

/** The text between `open` (first found at or after `from`) and the next `close`, or null. */
function between(html, open, close, from) {
  const at = html.indexOf(open, from)
  if (at < 0) return null
  const start = at + open.length
  const end = html.indexOf(close, start)
  return end < 0 ? null : html.slice(start, end)
}

/**
 * The parts of a file that renderFile needs, read from its text: { css, js, build, schema, title, app }, or null when
 * a code block, the build id or a whole-number schema is missing. The app script runs to the LAST closing script
 * tag in the file, and is looked for after the data block first so that nothing inside the data can be mistaken
 * for it (a file with no data block is read from the top).
 */
export function extractParts(html) {
  if (typeof html !== 'string') return null
  const build = between(html, BUILD_OPEN, '"', 0)
  const schema = between(html, SCHEMA_OPEN, '"', 0)
  const css = between(html, CSS_OPEN, CLOSE_STYLE, 0)
  if (build === null || schema === null || css === null || !/^[0-9]{1,9}$/.test(schema)) return null
  const block = findBlock(html)
  let at = block ? html.indexOf(JS_OPEN, block.end) : -1
  if (at < 0) at = html.indexOf(JS_OPEN)
  if (at < 0) return null
  const start = at + JS_OPEN.length
  const end = html.lastIndexOf(CLOSE_SCRIPT)
  if (end < start) return null
  // F5: the title is the first one before the data block; the app script may hold the same text further down.
  const top = html.slice(0, block && block.mark < at ? block.mark : at)
  const title = between(top, TITLE_OPEN, TITLE_CLOSE, 0)
  const app = between(top, APP_OPEN, '"', 0)
  return {
    css,
    js: html.slice(start, end),
    build: unescapeHtml(build),
    schema: Number(schema),
    title: title === null ? DEFAULT_TITLE : unescapeHtml(title),
    app: app === null ? null : unescapeHtml(app),
  }
}

/** The workspace name from the `ws` record, or the app's own name when there is none (F5). */
export function titleOf(data) {
  const records = (data && data.records) || []
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (rec && rec.id === 'ws') {
      const name = valueOf(rec, 'name')
      return typeof name === 'string' && name.trim() !== '' ? name : DEFAULT_TITLE
    }
  }
  return DEFAULT_TITLE
}

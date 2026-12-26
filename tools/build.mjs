// Planfile build tool (spec 5.2, rules B1 to B7): a dependency-free ES-module bundler that emits one HTML file.
//
//   node tools/build.mjs                    write dist/planfile.html
//   node tools/build.mjs --out <file>       write somewhere else
//   node tools/build.mjs --check            B4: build twice in memory, compare, run B3 and the module rules, check the size
//   node tools/build.mjs --test-next        B5: the test-only variant (default output dist/planfile-next.html)
//   node tools/build.mjs --into <file>      B6: replace the app in a workspace file and keep its data (spec 12.3);
//                                           with --test-next the variant goes in; --force installs an older build
//   node tools/build.mjs --cli              the command-line tool as one script, for tools/native (dist/planfile-cli.js)
//   node tools/build.mjs --root <dir>       build another source tree (used by the unit tests)
//   node tools/build.mjs --keep-comments    leave the comments of the sources in the output (goes with every form above)
//
// The built file holds the code without its comments (rule B7, DECISIONS 40): see "Leaving the comments out" below
// for what is removed, what is kept, and how a line of the built file is traced back to its source.
//
// Importing this file has no side effects; the command line runs only when it is the process entry point.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { APP } from '../src/parts/app.js'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const ENTRY = 'src/app/main.js'
/** The entry of the command-line tool as one script (DECISIONS 60). */
export const CLI_ENTRY = 'src/cli/native.js'
export const MAX_BYTES = 2 * 1024 * 1024 // B4 as amended (DECISIONS 49): a guard against accidents, to be raised when a feature needs it
export const NEXT_VERSION = '9999.0.0'

const VERSION_FILE = 'src/core/version.js'
const FORMAT_FILE = 'src/core/format.js'
const MIGRATE_FILE = 'src/core/migrate.js'
const NEXT_MIGRATION_FILE = 'tests/lib/next-migration.js'
const ENV_FILE = 'src/core/env.js'
const CSS_DIR = 'src/css'
const CSS_ORDER = 'src/css/order.txt'
const TITLE = APP.name
const USAGE = 'usage: node tools/build.mjs [--out <file>] [--test-next] [--check] [--cli] [--into <file> [--force]] [--root <dir>] [--keep-comments]'

/** Every failure the build reports on purpose. `problems` is the list of one-line messages. */
export class BuildError extends Error {
  constructor(problems, exitCode = 1) {
    const list = Array.isArray(problems) ? problems : [problems]
    super(list.length === 1 ? list[0] : list.length + ' problems\n' + list.map((p) => '  ' + p).join('\n'))
    this.name = 'BuildError'
    this.problems = list
    this.exitCode = exitCode
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading sources. Everything is read as UTF-8 with \n line endings, whatever the checkout did (rule B1).

const absPath = (root, rel) => join(root, ...rel.split('/'))
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function readSource(root, rel) {
  let text
  try {
    text = readFileSync(absPath(root, rel), 'utf8')
  } catch {
    return null
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  return text.replace(/\r\n?/g, '\n')
}

/** Does `rel` name a file, spelled exactly like that? (A case-insensitive file system must not change the result.) */
function isFile(root, rel) {
  let dir = root
  for (const part of rel.split('/')) {
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return false
    }
    if (!names.includes(part)) return false
    dir = join(dir, part)
  }
  try {
    return statSync(dir).isFile()
  } catch {
    return false
  }
}

/** Every .js file under `rel`, as sorted repo-relative paths. */
function listModules(root, rel) {
  let entries
  try {
    entries = readdirSync(absPath(root, rel), { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const e of entries.sort((a, b) => byCodeUnit(a.name, b.name))) {
    if (e.name.startsWith('.')) continue
    if (e.isDirectory()) out.push(...listModules(root, rel + '/' + e.name))
    else if (e.isFile() && e.name.endsWith('.js')) out.push(rel + '/' + e.name)
  }
  return out
}

function lineStarts(src) {
  const starts = [0]
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}
function lineOf(starts, pos) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= pos) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

// ---------------------------------------------------------------------------------------------------------------------
// Tokenizer. Just enough JavaScript to tell code from comments, strings, templates and regular expressions, so that
// the rule checks and the import/export rewriting never look inside a literal or a comment.
//
// Token: { t, v, s, e, nl, d } with t one of 'id' (identifier or keyword), 'priv' (#name), 'num', 'str', 're',
// 'tpl' (one chunk of a template literal; `end` says whether it closes the template) and 'p' (punctuator).
// s/e are offsets, nl is true when a line break precedes the token, d is the bracket depth (an opening bracket and
// its closing bracket carry the depth outside them). Brackets carry `close` / `open` (token indexes) and braces a
// `kind`: 'expr' for an object literal, 'block' for everything else.
//
// Beside the tokens it returns `comments`, one { s, e, nl } per comment in source order (nl: it holds a line break),
// and `unsure`, the offsets of the `/` it could only guess at. Whether a `/` divides or starts a regular expression
// follows from the token before it, and after these the tokenizer does not know enough to be certain:
//   - `}`: a block ends a statement (a regular expression may follow), an object literal or a function expression
//     is an operand (a division follows), and telling them apart takes a parser;
//   - `++` and `--` that are not plainly postfix; the words `of`, `extends`, `break`, `continue` and `debugger`.
// Everything else is decided by the grammar. A wrong guess would throw off everything after it in the module (the
// inside of a string could then be taken for a comment), so nothing that depends on certainty may rely on the text
// from the first such offset on: see stripJsComments. A hashbang line is skipped and is neither a token nor a comment.
// `<!--` and `-->` are punctuators here, as they are in a module; rule B3 keeps the first out of the sources.

const ID_RE = /[$_\p{ID_Start}][$_\u200c\u200d\p{ID_Continue}]*/uy
const NUM_RE = /0[xXoObB][0-9a-fA-F_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?/y
const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
]
/** Keywords after which a `/` starts a regular expression. */
const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'default'])
/** Keywords after which a `{` starts an object literal. */
const OBJECT_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'yield', 'await', 'default'])
/** Punctuators after which a `{` starts a block. */
const BLOCK_AFTER = new Set([')', ']', '}', '{', ';', '=>'])
/** `kw (…)` is a statement head, not a call: what follows the `)` is a statement. */
const PAREN_STATEMENTS = new Set(['if', 'while', 'for', 'with'])
/**
 * Words after which a `/` is a guess: `of` is a keyword only in a for head, `extends` takes an expression but is
 * read as a name here, and the others end their statement, so that what follows on the next line starts a new one.
 */
const UNSURE_AFTER = new Set(['of', 'extends', 'break', 'continue', 'debugger'])
/** White space that is not a line break: tab, VT, FF, the byte order mark and every space separator of Unicode. */
const WHITESPACE = new Set([' ', '\t', '\v', '\f', '\u00a0', '\ufeff', '\u1680', '\u202f', '\u205f', '\u3000'])
for (let c = 0x2000; c <= 0x200a; c++) WHITESPACE.add(String.fromCharCode(c))
const isLineBreak = (c) => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029'
const LINE_BREAK = /[\n\r\u2028\u2029]/
const NEXT_LINE_BREAK = /[\n\r\u2028\u2029]/g

export function tokenize(src) {
  const toks = []
  const errors = []
  const comments = []
  const unsure = []
  const stack = []
  const n = src.length
  let i = 0
  let nl = false
  let sure = true // set by regexAllowed: false when its answer is a guess
  /** Offset of the first line break at or after `from`, or the end of the text. */
  const lineEnd = (from) => {
    NEXT_LINE_BREAK.lastIndex = from
    const m = NEXT_LINE_BREAK.exec(src)
    return m ? m.index : n
  }

  const add = (t, s, e, extra) => {
    const tok = { t, v: src.slice(s, e), s, e, nl, d: stack.length }
    if (extra) Object.assign(tok, extra)
    toks.push(tok)
    nl = false
    return tok
  }
  const dotBefore = (k) => {
    const p = toks[k - 1]
    return !!p && p.t === 'p' && (p.v === '.' || p.v === '?.')
  }
  /** Does a `/` here start a regular expression? Sets `sure` to false when the answer is only the likelier one. */
  const regexAllowed = () => {
    const k = toks.length - 1
    const p = toks[k]
    sure = true
    if (!p) return true
    if (p.t === 'tpl') return !p.end
    if (p.t === 'id') {
      if (dotBefore(k)) return false // a property name, whatever the word
      if (UNSURE_AFTER.has(p.v)) sure = false
      return REGEX_AFTER.has(p.v)
    }
    if (p.t !== 'p') return false
    if (p.v === ')') {
      if (p.open === undefined) return false
      const before = toks[p.open - 1]
      if (!before || before.t !== 'id' || dotBefore(p.open - 1)) return false
      // `if (…)`, `for (…)` and `for await (…)` are statement heads: a statement follows, not an operator
      return PAREN_STATEMENTS.has(before.v) || (before.v === 'await' && isId(toks[p.open - 2], 'for') && !dotBefore(p.open - 2))
    }
    if (p.v === '}') {
      sure = false
      return p.kind !== 'expr'
    }
    if (p.v === '++' || p.v === '--') {
      // postfix for certain only right behind a name or a `]` on the same line; `++/x/.lastIndex` is JavaScript too
      const q = toks[k - 1]
      const operand = !!q && (q.t === 'priv' || isP(q, ']') || (q.t === 'id' && (dotBefore(k - 1) || !REGEX_AFTER.has(q.v))))
      if (p.nl || !operand) sure = false
      return false
    }
    return p.v !== ']'
  }
  const braceKind = () => {
    const k = toks.length - 1
    const p = toks[k]
    if (!p) return 'block'
    if (p.t === 'tpl') return p.end ? 'block' : 'expr'
    if (p.t === 'id') return OBJECT_AFTER.has(p.v) && !dotBefore(k) ? 'expr' : 'block'
    if (p.t !== 'p') return 'block'
    return BLOCK_AFTER.has(p.v) ? 'block' : 'expr'
  }
  /** Offset just past a regular expression literal starting at `from`, or -1 when it does not end on its line. */
  const regexEnd = (from) => {
    let j = from + 1
    let inClass = false
    for (;;) {
      if (j >= n || isLineBreak(src[j])) return -1
      const ch = src[j]
      if (ch === '\\') {
        if (j + 1 < n && isLineBreak(src[j + 1])) return -1
        j += 2
        continue
      }
      if (ch === '[') inClass = true
      else if (ch === ']') inClass = false
      else if (ch === '/' && !inClass) break
      j++
    }
    j++
    while (j < n && /[A-Za-z]/.test(src[j])) j++
    return j
  }
  /** Scan one chunk of a template literal: from `from` up to the closing backtick or the next `${`. */
  const template = (from, tokStart) => {
    let j = from
    while (j < n) {
      const ch = src[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '`') {
        add('tpl', tokStart, j + 1, { end: true })
        i = j + 1
        return
      }
      if (ch === '$' && src[j + 1] === '{') {
        add('tpl', tokStart, j + 2, { end: false })
        stack.push({ ch: '${', k: toks.length - 1 })
        i = j + 2
        return
      }
      j++
    }
    errors.push({ pos: tokStart, msg: 'unterminated template literal' })
    add('tpl', tokStart, n, { end: true })
    i = n
  }

  if (src.startsWith('#!')) i = lineEnd(0)
  while (i < n) {
    const c = src[i]
    if (isLineBreak(c)) {
      nl = true
      i++
      continue
    }
    if (WHITESPACE.has(c)) {
      i++
      continue
    }
    if (c === '/') {
      const c2 = src[i + 1]
      if (c2 === '/') {
        const j = lineEnd(i)
        comments.push({ s: i, e: j, nl: false })
        i = j
        continue
      }
      if (c2 === '*') {
        const j = src.indexOf('*/', i + 2)
        if (j < 0) {
          errors.push({ pos: i, msg: 'unterminated comment' })
          i = n
        } else {
          const broken = LINE_BREAK.test(src.slice(i, j))
          if (broken) nl = true
          comments.push({ s: i, e: j + 2, nl: broken })
          i = j + 2
        }
        continue
      }
      const regex = regexAllowed()
      if (!sure) unsure.push(i)
      if (regex) {
        const e = regexEnd(i)
        if (e > 0) {
          add('re', i, e)
          i = e
          continue
        }
      }
      // otherwise it is a division: handled with the other punctuators below
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      for (;;) {
        // U+2028 and U+2029 may stand in a string; \n and \r may not
        if (j >= n || src[j] === '\n' || src[j] === '\r') {
          errors.push({ pos: i, msg: 'unterminated string' })
          break
        }
        if (src[j] === '\\') {
          j += src[j + 1] === '\r' && src[j + 2] === '\n' ? 3 : 2
          continue
        }
        if (src[j] === c) {
          j++
          break
        }
        j++
      }
      j = Math.min(j, n)
      add('str', i, j)
      i = j
      continue
    }
    if (c === '`') {
      template(i + 1, i)
      continue
    }
    if (c === '(' || c === '[') {
      add('p', i, i + 1)
      stack.push({ ch: c, k: toks.length - 1 })
      i++
      continue
    }
    if (c === '{') {
      add('p', i, i + 1, { kind: braceKind() })
      stack.push({ ch: c, k: toks.length - 1 })
      i++
      continue
    }
    if (c === ')' || c === ']' || c === '}') {
      const top = stack[stack.length - 1]
      if (c === '}' && top && top.ch === '${') {
        stack.pop()
        template(i + 1, i)
        continue
      }
      const want = c === ')' ? '(' : c === ']' ? '[' : '{'
      if (top && top.ch === want) {
        stack.pop()
        const opener = toks[top.k]
        add('p', i, i + 1, c === '}' ? { open: top.k, kind: opener.kind } : { open: top.k })
        opener.close = toks.length - 1
      } else {
        errors.push({ pos: i, msg: 'unbalanced ' + c })
        add('p', i, i + 1)
      }
      i++
      continue
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      NUM_RE.lastIndex = i
      const m = NUM_RE.exec(src)
      const len = m ? m[0].length : 1
      add('num', i, i + len)
      i += len
      continue
    }
    if (c === '#') {
      ID_RE.lastIndex = i + 1
      const m = ID_RE.exec(src)
      if (m) {
        add('priv', i, i + 1 + m[0].length)
        i += 1 + m[0].length
        continue
      }
    }
    ID_RE.lastIndex = i
    const word = ID_RE.exec(src)
    if (word) {
      add('id', i, i + word[0].length)
      i += word[0].length
      continue
    }
    let len = 1
    for (const p of PUNCTUATORS) {
      if (src.startsWith(p, i)) {
        len = p.length
        break
      }
    }
    // `a?.5:b` is a conditional, not optional chaining
    if (len === 2 && c === '?' && src[i + 1] === '.' && src[i + 2] >= '0' && src[i + 2] <= '9') len = 1
    add('p', i, i + len)
    i += len
  }
  if (stack.length) {
    const top = stack[stack.length - 1]
    errors.push({ pos: toks[top.k].s, msg: 'unclosed ' + top.ch })
  }
  return { toks, errors, comments, unsure }
}

// ---------------------------------------------------------------------------------------------------------------------
// Module rules (spec 5.1) and the facts the bundler needs: each import statement and each exported name.

const isId = (tok, name) => !!tok && tok.t === 'id' && tok.v === name
const isP = (tok, value) => !!tok && tok.t === 'p' && tok.v === value
const dotBeforeIn = (toks, k) => isP(toks[k - 1], '.') || isP(toks[k - 1], '?.')

/** Keywords that still need an operand, so a line break after them does not end the statement. */
const NEEDS_OPERAND = new Set(['typeof', 'new', 'in', 'instanceof', 'void', 'delete', 'await', 'yield', 'throw', 'case', 'extends', 'const', 'let', 'var', 'class', 'function', 'else', 'do', 'async', 'of'])
/** Punctuators that cannot continue an expression from the previous line. */
const STARTS_STATEMENT = new Set(['{', '!', '~', '++', '--', ';', '@'])
/** `kw (…) {` opens a block, not a function body. */
const CONTROL_BEFORE_PAREN = new Set(['if', 'for', 'while', 'switch', 'catch', 'with'])
const PURE_GLOBALS = new Set(['window', 'document', 'navigator', 'localStorage', 'indexedDB'])

/** Automatic semicolon insertion, well enough for our purpose: does a line break between `prev` and `tok` end the statement? */
function endsStatement(prev, tok) {
  if (!prev) return false
  let canEnd
  if (prev.t === 'id') canEnd = !NEEDS_OPERAND.has(prev.v)
  else if (prev.t === 'tpl') canEnd = prev.end
  else if (prev.t === 'p') canEnd = prev.v === ')' || prev.v === ']' || prev.v === '}' || prev.v === '++' || prev.v === '--'
  else canEnd = true
  if (!canEnd) return false
  if (tok.t === 'p') return STARTS_STATEMENT.has(tok.v)
  if (tok.t === 'tpl') return false
  if (tok.t === 'id') return tok.v !== 'in' && tok.v !== 'instanceof'
  return true
}

/**
 * Tokenize one module and check it. Returns
 * { rel, src, imports: [{ s, e, line, spec, names: [{ imported, local }] }], exports: [{ name, kind, s, e, line }],
 *   exportNames: Set, exportsOk, problems: [{ file, line, msg }], lex } where `lex` is what tokenize returned.
 */
export function analyzeModule(rel, src) {
  const lex = tokenize(src)
  const { toks, errors } = lex
  const starts = lineStarts(src)
  const problems = []
  const fail = (pos, msg) => problems.push({ file: rel, line: lineOf(starts, pos), msg })
  for (const e of errors) fail(e.pos, 'cannot be parsed: ' + e.msg)

  const imports = []
  const exports = []
  const exportNames = new Set()
  let exportsOk = true
  const dotBefore = (k) => dotBeforeIn(toks, k)

  /** `import` at depth 0, at token k. Returns the index of the last token it consumed. */
  const parseImport = (k) => {
    const tok = toks[k]
    const first = toks[k + 1]
    const shape = "; the only form is import { a, b as c } from './file.js'"
    if (!first) {
      fail(tok.s, 'incomplete import' + shape)
      return k
    }
    if (first.t === 'str') {
      fail(tok.s, 'side-effect import is not allowed' + shape)
      return k + 1
    }
    if (isP(first, '*')) {
      fail(tok.s, 'namespace import (import * as) is not allowed' + shape)
      return k + 1
    }
    if (first.t === 'id') {
      fail(tok.s, 'default import is not allowed' + shape)
      return k + 1
    }
    if (!isP(first, '{') || first.close === undefined) {
      fail(tok.s, 'unsupported import' + shape)
      return k
    }
    const close = first.close
    const names = []
    let ok = true
    let j = k + 2
    while (j < close) {
      const a = toks[j]
      if (a.t !== 'id') {
        fail(a.s, 'unsupported import specifier' + shape)
        ok = false
        break
      }
      let local = a.v
      j++
      if (j < close && isId(toks[j], 'as') && j + 1 < close && toks[j + 1].t === 'id') {
        local = toks[j + 1].v
        j += 2
      }
      if (a.v === 'default') {
        fail(a.s, 'default import is not allowed' + shape)
        ok = false
      }
      names.push({ imported: a.v, local })
      if (j < close) {
        if (!isP(toks[j], ',')) {
          fail(toks[j].s, 'unsupported import specifier' + shape)
          ok = false
          break
        }
        j++
      }
    }
    const from = toks[close + 1]
    const specTok = toks[close + 2]
    if (!isId(from, 'from') || !specTok || specTok.t !== 'str') {
      fail(tok.s, 'unsupported import' + shape)
      return close
    }
    let last = close + 2
    let end = specTok.e
    const after = toks[last + 1]
    if (after && !after.nl && (isId(after, 'with') || isId(after, 'assert'))) {
      fail(tok.s, 'import attributes are not allowed' + shape)
      ok = false
    }
    if (isP(after, ';')) {
      last++
      end = after.e
    }
    const spec = specTok.v.slice(1, -1)
    if (!/^\.\.?\//.test(spec)) {
      fail(tok.s, "import from '" + spec + "' is not relative" + shape)
    } else if (!spec.endsWith('.js') || spec.includes('\\')) {
      fail(tok.s, "import from '" + spec + "' must name a .js file" + shape)
    } else if (ok) {
      imports.push({ s: tok.s, e: end, line: lineOf(starts, tok.s), spec, names })
    }
    return last
  }

  /** `export` at depth 0, at token k. */
  const parseExport = (k) => {
    const tok = toks[k]
    const first = toks[k + 1]
    const only = '; exports are export function, export async function, export const and export class only'
    const bad = (msg) => {
      exportsOk = false
      fail(tok.s, msg + only)
    }
    if (!first) return bad('incomplete export')
    if (isId(first, 'default')) return bad('default export is not allowed')
    if (isP(first, '*')) return bad('export * is not allowed')
    if (isP(first, '{')) return bad('export { } lists are not allowed')
    if (isId(first, 'let') || isId(first, 'var')) return bad('export ' + first.v + ' is not allowed (an exported binding is never reassigned)')
    let j = k + 1
    let kind
    if (isId(first, 'async') && isId(toks[j + 1], 'function')) j++
    if (isId(toks[j], 'function')) {
      kind = 'function'
      j++
      if (isP(toks[j], '*')) j++
    } else if (isId(first, 'class')) {
      kind = 'class'
      j++
    } else if (isId(first, 'const')) {
      kind = 'const'
      j++
      if (isP(toks[j], '{') || isP(toks[j], '[')) return bad('destructuring export is not allowed')
    } else {
      return bad('unsupported export')
    }
    const nameTok = toks[j]
    if (!nameTok || nameTok.t !== 'id') return bad('export without a name')
    if (kind === 'const') {
      // one binding per statement: a comma at depth 0 before the statement ends starts a second declarator
      for (let m = j + 1; m < toks.length; m++) {
        const t = toks[m]
        if (t.d > 0) continue
        if (isP(t, ';')) break
        if (m > j + 1 && t.nl && endsStatement(toks[m - 1], t)) break
        if (isP(t, ',')) return bad('export const with several bindings is not allowed')
      }
    }
    if (exportNames.has(nameTok.v)) return bad('duplicate export ' + nameTok.v)
    exportNames.add(nameTok.v)
    exports.push({ name: nameTok.v, kind, s: tok.s, e: first.s, line: lineOf(starts, tok.s) })
  }

  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k]
    if (tok.t !== 'id' || dotBefore(k)) continue
    const next = toks[k + 1]
    if (tok.v === 'import') {
      if (isP(next, ':')) continue // an object key
      if (isP(next, '(')) {
        // `import(x) { … }` is a method named import; anything else is a dynamic import
        if (next.close !== undefined && isP(toks[next.close + 1], '{')) continue
        fail(tok.s, 'dynamic import() is not allowed')
        continue
      }
      if (isP(next, '.')) {
        fail(tok.s, 'import.meta is not allowed')
        continue
      }
      if (tok.d === 0) k = parseImport(k)
    } else if (tok.v === 'export' && tok.d === 0) {
      parseExport(k)
    }
  }

  // Top-level await: an `await` that no function encloses. (A top-level `return` is caught the same way: the
  // wrapper would accept it, end the module early and silently drop its exports.)
  {
    // one entry per open brace. fn: it is a function body. methods: it is a class body or an object literal, so a
    // name followed by (…) { directly inside it is a method, even when the name is a keyword such as catch or with.
    const braces = []
    const arrows = []
    let fn = 0
    let classAt = -1
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k]
      // an arrow function with an expression body ends where its expression ends
      while (arrows.length) {
        const d = arrows[arrows.length - 1]
        const ended = t.d < d || (t.d === d && (isP(t, ',') || isP(t, ';') || (t.nl && endsStatement(toks[k - 1], t))))
        if (!ended) break
        arrows.pop()
        fn--
      }
      if (t.t === 'p') {
        if (t.v === '{') {
          const p = toks[k - 1]
          let isFn = false
          let methods = t.kind === 'expr'
          if (t.d === classAt) {
            methods = true
            classAt = -1
          } else if (isP(p, '=>')) {
            isFn = true
          } else if (isP(p, ')') && p.open !== undefined) {
            const b = toks[p.open - 1]
            const outer = braces[braces.length - 1]
            const isMethod = !!outer && outer.methods && !!b && b.d === outer.d + 1
            const control = !isMethod && !!b && b.t === 'id' && !dotBefore(p.open - 1) &&
              (CONTROL_BEFORE_PAREN.has(b.v) || (b.v === 'await' && isId(toks[p.open - 2], 'for')))
            isFn = !control
          }
          braces.push({ fn: isFn, methods, d: t.d })
          if (isFn) fn++
        } else if (t.v === '}' && t.open !== undefined) {
          const b = braces.pop()
          if (b && b.fn) fn--
        } else if (t.v === '=>' && !isP(toks[k + 1], '{')) {
          arrows.push(t.d)
          fn++
        }
      } else if (t.t === 'id' && !dotBefore(k)) {
        const next = toks[k + 1]
        if (t.v === 'class' && next && (next.t === 'id' || isP(next, '{'))) {
          classAt = t.d
        } else if (fn === 0 && (t.v === 'await' || t.v === 'return')) {
          // not an object key, and not a method that happens to have this name
          if (isP(next, ':')) continue
          if (isP(next, '(') && next.close !== undefined && isP(toks[next.close + 1], '{') && !isId(toks[k - 1], 'for')) continue
          fail(t.s, t.v === 'await' ? 'top-level await is not allowed' : 'return outside a function')
        }
      }
    }
  }

  // src/core is pure: no browser globals, no clock, no randomness (src/core/env.js supplies the real clock and dice).
  if (rel.startsWith('src/core/')) {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k]
      if (t.t !== 'id' || dotBefore(k)) continue
      if (PURE_GLOBALS.has(t.v)) {
        const p = toks[k - 1]
        const isKey = isP(toks[k + 1], ':') && (isP(p, '{') || isP(p, ','))
        if (!isKey) fail(t.s, 'src/core must not reference ' + t.v)
        continue
      }
      if (rel === ENV_FILE) continue
      if (t.v === 'Date' && isP(toks[k + 1], '.') && isId(toks[k + 2], 'now')) {
        fail(t.s, 'src/core must not use Date.now(); take now() as an argument')
      } else if (t.v === 'Math' && isP(toks[k + 1], '.') && isId(toks[k + 2], 'random')) {
        fail(t.s, 'src/core must not use Math.random(); take rand() as an argument')
      } else if (t.v === 'Date' && isId(toks[k - 1], 'new')) {
        const open = toks[k + 1]
        if (!isP(open, '(') || open.close === k + 2) fail(t.s, 'src/core must not use new Date() without an argument; take now() as an argument')
      }
    }
  }

  // B3, reported against the source line.
  for (const m of src.matchAll(/<\/script|<!--/gi)) {
    fail(m.index, 'B3: the text ' + JSON.stringify(m[0]) + ' must not appear in a module, not even in a comment or a string (write it in two pieces)')
  }

  return { rel, src, imports, exports, exportNames, exportsOk, problems, lex }
}

// ---------------------------------------------------------------------------------------------------------------------
// Leaving the comments out (rule B7, DECISIONS 40). The sources are commented heavily on purpose; the built file does
// not need the comments, and they are about a fifth of the script. The indentation is written with tabs, one for two
// spaces (DECISIONS 48). Nothing else changes: no name is shortened, every line of code stays as written, in the same
// order.
//
// What happens to a comment depends on what shares its line (comments with only spaces between them count as one):
//   - nothing else on its line(s): the line(s) go, line break included;
//   - code before it only: the comment goes, with the spaces before it;
//   - code after it only: the comment goes, with the spaces after it; the indentation stays;
//   - code on both sides: the spaces already there stay as the separator, or one space is put in (`a/**/b` must not
//     become `ab`, nor `1/**/.toFixed()` become `1.toFixed()`); a comment that holds a line break leaves a line break,
//     because a line break is what automatic semicolon insertion looks at (`return`, such a comment, `x`: nothing
//     is returned).
// So wherever a comment stood between two pieces of code there is still white space or a line break, and two lines
// of code are never joined. Any text without white space in it that the output holds, the source held too: leaving
// a comment out cannot form the closing script tag or the HTML comment opener of rule B3.
//
// Tracing a line of the built file back: the nearest line above it that reads `// <path>.js` names the module (those
// lines are written by the bundler, after the comments are gone). The lines under it are the module's own lines, in
// order, less the comment-only lines, so the text of the line is found in that file, behind its indentation. The
// build itself keeps the exact source line of every output line (`lines` below) for its own error messages.

/**
 * Apply the removals. `comments` are { s, e, nl } in order. `between(a, s, e, b, nl)` gives the edit for a comment
 * with code on both sides of it on its line: the comment is src[s, e) and the spaces around it reach from a to b.
 * Returns { text, lines }: `lines[i]` is the 1-based source line that line i (0-based) of the text came from.
 * The spaces next to a comment are never part of a string or a template: a comment starts and ends in code, and
 * nothing but a delimiter, which is not a space, switches between code and text.
 */
function cutComments(src, comments, between) {
  const n = src.length
  const cuts = []
  for (let g = 0; g < comments.length; ) {
    const s = comments[g].s
    let e = comments[g].e
    let nl = comments[g].nl
    // the comments that follow on the same line with nothing but spaces in between go with it
    for (g++; g < comments.length; g++) {
      let x = e
      while (x < n && WHITESPACE.has(src[x])) x++
      if (x !== comments[g].s) break
      e = comments[g].e
      nl = nl || comments[g].nl
    }
    let a = s
    while (a > 0 && WHITESPACE.has(src[a - 1])) a--
    let b = e
    while (b < n && WHITESPACE.has(src[b])) b++
    const first = a === 0 || isLineBreak(src[a - 1]) // nothing before it on its line
    const last = b === n || isLineBreak(src[b]) // nothing after it on its line
    if (first && last) cuts.push({ s: a, e: b === n ? n : b + (src[b] === '\r' && src[b + 1] === '\n' ? 2 : 1), text: '' })
    else if (first && nl) cuts.push({ s: a, e: b, text: src.slice(a, s) }) // the code after it keeps the indentation, on its own source line
    else if (first) cuts.push({ s, e: b, text: '' })
    else if (last) cuts.push({ s: a, e: b, text: '' })
    else cuts.push(between(a, s, e, b, nl))
  }

  const starts = lineStarts(src)
  const lines = []
  let text = ''
  let fresh = true // the output is at the start of a line that has no source line yet
  const copy = (from, to) => {
    if (from >= to) return
    let line = lineOf(starts, from)
    if (fresh) lines.push(line)
    for (let x = src.indexOf('\n', from); x >= 0 && x < to - 1; x = src.indexOf('\n', x + 1)) lines.push(++line)
    fresh = src[to - 1] === '\n'
    text += src.slice(from, to)
  }
  let pos = 0
  for (const cut of cuts) {
    copy(pos, cut.s)
    if (cut.text) {
      // inserted text belongs to the line of the code that follows it
      if (fresh) lines.push(lineOf(starts, cut.e))
      text += cut.text
      fresh = cut.text.endsWith('\n')
    }
    pos = cut.e
  }
  copy(pos, n)
  if (fresh) lines.push(lineOf(starts, n))
  return { text, lines }
}

/**
 * JavaScript without its comments. Returns { text, lines, errors, unsure }: `lines` as cutComments gives it; `errors`
 * are the tokenizer's ({ pos, msg }), and with any of them the text comes back unchanged; `unsure` is -1, or the
 * offset of the first `/` the tokenizer could only guess at: the comments from there on are kept, because being
 * wrong about that `/` would mean taking the inside of a string or of a regular expression for a comment.
 * `lex` is the result of tokenize(src) when the caller has it already.
 */
export function stripJsComments(src, lex = tokenize(src)) {
  const { errors, comments, unsure } = lex
  const limit = unsure.length ? unsure[0] : -1
  if (errors.length) return { text: src, lines: lineStarts(src).map((_, k) => k + 1), errors, unsure: limit }
  const known = limit < 0 ? comments : comments.filter((c) => c.e <= limit)
  const cut = cutComments(src, known, (a, s, e, b, nl) => {
    if (nl) return { s: a, e: b, text: '\n' }
    if (a < s) return { s, e: b, text: '' }
    return { s, e, text: e < b ? '' : ' ' }
  })
  return { text: cut.text, lines: cut.lines, errors, unsure: limit }
}

/**
 * JavaScript with a tab for every two spaces of indentation. Only the white space between a line break and the first
 * token of a line is touched, so the inside of a string or a template stays as it is, and so does the number of lines.
 */
export function tabIndent(src, lex = tokenize(src)) {
  if (lex.errors.length) return src
  let text = ''
  let pos = 0
  for (const tok of lex.toks) {
    const at = src.lastIndexOf('\n', tok.s - 1) + 1
    if (at >= pos && at < tok.s && /^ +$/.test(src.slice(at, tok.s))) {
      const n = tok.s - at
      text += src.slice(pos, at) + '\t'.repeat(n >> 1) + ' '.repeat(n % 2)
      pos = tok.s
    }
  }
  return text + src.slice(pos)
}

/** Index of the first token at which two token lists differ in kind, text or the line break before it; -1 when none. */
export function firstTokenDifference(before, after) {
  const count = Math.max(before.length, after.length)
  for (let k = 0; k < count; k++) {
    const x = before[k]
    const y = after[k]
    // the line break before the very first token says nothing: there is no statement before it to end
    if (!x || !y || x.t !== y.t || x.v !== y.v || (k > 0 && x.nl !== y.nl)) return k
  }
  return -1
}

/** Can `c` be part of a CSS identifier? (`myurl(` is not `url(`.) */
const isCssNameChar = (c) => c !== undefined && (/[-\w]/.test(c) || c > '\u007f')

// CSS without its comments. A comment runs from `/*` to the next `*/`, except inside a string, inside an unquoted
// `url(…)` and behind a backslash, where the same characters are just text. Lines are treated as in JavaScript, with
// one difference: a comment that touches text on both sides (`a/**/b`) shrinks to the empty comment instead of
// becoming a space, because in CSS a space can mean something (`.a/**/.b` is one element, `.a .b` is two) and the
// empty comment is the one separator that changes nothing.
// Returns { text, lines, errors: [{ pos, msg }] }, `lines` as cutComments gives it. An unterminated comment, string
// or url( is an error (the comment would swallow the rest of its file and every file after it), and the text then
// comes back unchanged.
export function stripCssComments(src) {
  const n = src.length
  const comments = []
  const errors = []
  let i = 0
  while (i < n) {
    const c = src[i]
    if (c === '\\') {
      i += 2
    } else if (c === '"' || c === "'") {
      let j = i + 1
      for (;;) {
        if (j >= n || src[j] === '\n' || src[j] === '\r' || src[j] === '\f') {
          errors.push({ pos: i, msg: 'unterminated string' })
          break
        }
        if (src[j] === '\\') j += src[j + 1] === '\r' && src[j + 2] === '\n' ? 3 : 2
        else if (src[j++] === c) break
      }
      i = Math.min(j, n)
    } else if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2)
      if (j < 0) {
        errors.push({ pos: i, msg: 'unterminated comment' })
        break
      }
      comments.push({ s: i, e: j + 2, nl: LINE_BREAK.test(src.slice(i, j)) })
      i = j + 2
    } else if ((c === 'u' || c === 'U') && /^url\($/i.test(src.slice(i, i + 4)) && !isCssNameChar(src[i - 1])) {
      let j = i + 4
      while (j < n && /\s/.test(src[j])) j++
      if (src[j] !== '"' && src[j] !== "'") {
        // unquoted: everything up to the closing parenthesis is the address, `/*` included
        while (j < n && src[j] !== ')') j += src[j] === '\\' ? 2 : 1
        if (j >= n) errors.push({ pos: i, msg: 'unterminated url(' })
      }
      i = Math.min(j, n)
    } else {
      i++
    }
  }
  if (errors.length) return { text: src, lines: lineStarts(src).map((_, k) => k + 1), errors }
  const cut = cutComments(src, comments, (a, s, e, b) => {
    if (a < s) return { s, e: b, text: '' }
    return { s, e, text: e < b ? '' : '/**/' }
  })
  return { text: cut.text, lines: cut.lines, errors }
}

// ---------------------------------------------------------------------------------------------------------------------
// The module graph.

/** Module variable (docs/INTERNALS.md): `__m_` + the repo-relative path without `.js`, non-alphanumerics as `_`. */
export function moduleVar(rel) {
  return '__m_' + rel.replace(/\.js$/, '').replace(/[^A-Za-z0-9]/g, '_')
}

/**
 * Load and check every module reachable from `roots`. `order` lists them so that each comes after what it imports
 * (depth first from the roots, imports in source order: stable for a given set of sources).
 * `rewrite` maps a path to a function applied to that file's text before anything else sees it.
 */
function collectModules(root, roots, rewrite = {}) {
  const mods = new Map()
  const problems = []
  const order = []
  const state = new Map()
  const path = []

  const load = (rel) => {
    let src = readSource(root, rel)
    if (rewrite[rel]) src = rewrite[rel](src)
    const mod = analyzeModule(rel, src)
    problems.push(...mod.problems)
    for (const imp of mod.imports) {
      const target = posix.normalize(posix.join(posix.dirname(rel), imp.spec))
      if (target === '..' || target.startsWith('../')) {
        problems.push({ file: rel, line: imp.line, msg: "import from '" + imp.spec + "' leaves the repository" })
      } else if (!isFile(root, target)) {
        problems.push({ file: rel, line: imp.line, msg: "import from '" + imp.spec + "': " + target + ' does not exist' })
      } else {
        imp.target = target
      }
    }
    return mod
  }
  const visit = (rel) => {
    if (state.has(rel)) return
    state.set(rel, 1)
    path.push(rel)
    const mod = load(rel)
    mods.set(rel, mod)
    for (const imp of mod.imports) {
      if (!imp.target) continue
      if (state.get(imp.target) === 1) {
        const loop = path.slice(path.indexOf(imp.target)).concat(imp.target)
        problems.push({ file: rel, line: imp.line, msg: 'import cycle: ' + loop.join(' -> ') })
        continue
      }
      visit(imp.target)
    }
    path.pop()
    state.set(rel, 2)
    order.push(rel)
  }

  for (const rel of roots) {
    if (!isFile(root, rel)) {
      problems.push({ file: rel, line: 1, msg: 'the module does not exist' })
      continue
    }
    visit(rel)
  }
  for (const mod of mods.values()) {
    for (const imp of mod.imports) {
      const target = imp.target && mods.get(imp.target)
      if (!target || !target.exportsOk) continue
      for (const name of imp.names) {
        if (!target.exportNames.has(name.imported)) {
          problems.push({ file: mod.rel, line: imp.line, msg: imp.target + ' does not export ' + name.imported })
        }
      }
    }
  }
  const vars = new Map()
  for (const rel of order) {
    const v = moduleVar(rel)
    if (vars.has(v)) problems.push({ file: rel, line: 1, msg: 'module name clashes with ' + vars.get(v) + ' (both become ' + v + ')' })
    else vars.set(v, rel)
  }
  return { mods, order, problems }
}

function formatProblems(problems) {
  const sorted = problems.slice().sort((a, b) => byCodeUnit(a.file, b.file) || a.line - b.line || byCodeUnit(a.msg, b.msg))
  const out = []
  for (const p of sorted) {
    const text = p.file + ':' + p.line + ': ' + p.msg
    if (out[out.length - 1] !== text) out.push(text)
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// version.js and the CSS.

const VERSION_LINE = /^export const APP_VERSION = '([0-9A-Za-z.-]+)'$/m
const SCHEMA_LINE = /^export const SCHEMA = (\d+)$/m

/** { version, schema, problems } read from the text of src/core/version.js (never by importing it: rule B1). */
function readVersion(root) {
  const src = readSource(root, VERSION_FILE)
  const v = src === null ? null : VERSION_LINE.exec(src)
  const s = src === null ? null : SCHEMA_LINE.exec(src)
  const problems = []
  if (src === null) {
    problems.push({ file: VERSION_FILE, line: 1, msg: 'the module does not exist' })
  } else if (!v || !s) {
    problems.push({
      file: VERSION_FILE,
      line: 1,
      msg: "must hold the exact lines `export const APP_VERSION = '<version>'` and `export const SCHEMA = <integer>` (the build reads and rewrites them)",
    })
  }
  return { version: v ? v[1] : null, schema: s ? Number(s[1]) : null, problems }
}

/**
 * Text the CSS must not hold, in any letter case. The closing style tag is rule B3. The others are there because the
 * CSS sits before the data block in the file: a script tag, a title tag or the data block's id inside it would make
 * the readers of rules F2 and F5 (which search the file text with indexOf) find the wrong place.
 */
const CSS_FORBIDDEN = new RegExp('<\\/style|<\\/?script|<title| id="' + APP.family + '-data"', 'gi')
const cssProblem = (found) =>
  /^<\/style/i.test(found)
    ? 'B3: the text ' + JSON.stringify(found) + ' must not appear in the CSS'
    : 'B3 (F2, F5): the text ' + JSON.stringify(found) + ' must not appear in the CSS, which sits before the data block'

/**
 * The CSS files named in src/css/order.txt, concatenated in that order, without their comments unless
 * `keepComments`. The forbidden text is looked for in each file as written and as it stands without its comments
 * (a marker with a comment in its middle is as bad as the marker), so that a tree builds both ways or neither.
 */
function readCss(root, keepComments = false) {
  const problems = []
  const parts = []
  const order = readSource(root, CSS_ORDER)
  if (order === null) {
    problems.push({ file: CSS_ORDER, line: 1, msg: 'the file does not exist' })
    return { css: '', problems }
  }
  const seen = new Set()
  order.split('\n').forEach((raw, idx) => {
    const name = raw.trim()
    if (name === '' || name.startsWith('#')) return
    const here = { file: CSS_ORDER, line: idx + 1 }
    if (!/^[A-Za-z0-9._-]+\.css$/.test(name)) return problems.push({ ...here, msg: 'not a .css file name in ' + CSS_DIR + ': ' + name })
    if (seen.has(name)) return problems.push({ ...here, msg: name + ' is listed twice' })
    seen.add(name)
    const rel = CSS_DIR + '/' + name
    const text = isFile(root, rel) ? readSource(root, rel) : null
    if (text === null) return problems.push({ ...here, msg: rel + ' does not exist' })
    const starts = lineStarts(text)
    for (const m of text.matchAll(CSS_FORBIDDEN)) problems.push({ file: rel, line: lineOf(starts, m.index), msg: cssProblem(m[0]) })
    const lean = stripCssComments(text)
    for (const e of lean.errors) problems.push({ file: rel, line: lineOf(starts, e.pos), msg: 'cannot be read: ' + e.msg })
    const leanStarts = lineStarts(lean.text)
    for (const m of lean.text.matchAll(CSS_FORBIDDEN)) problems.push({ file: rel, line: lean.lines[lineOf(leanStarts, m.index) - 1], msg: cssProblem(m[0]) })
    const kept = keepComments ? text : lean.text
    parts.push(kept === '' || kept.endsWith('\n') ? kept : kept + '\n')
  })
  return { css: '\n' + parts.join(''), problems }
}

// ---------------------------------------------------------------------------------------------------------------------
// Bundling.

/**
 * Rewrite one module for the bundle. `head` holds each import as `const { a, b: c } = __m_<other>;`. They go first,
 * as one line, because imports are hoisted: a module may use an imported name above the line that imports it.
 * `body` is the module's text with each import statement replaced by `;` and each `export ` keyword removed. The `;`
 * keeps the statements around the import apart (the line after it may start with `[` or `(`), and the statement's
 * line breaks stay, so every other line keeps its line number.
 */
function transformModule(mod) {
  const head = []
  const edits = []
  for (const imp of mod.imports) {
    const names = imp.names.map((n) => (n.imported === n.local ? n.local : n.imported + ': ' + n.local)).join(', ')
    head.push('const {' + (names ? ' ' + names + ' ' : '') + '} = ' + moduleVar(imp.target) + ';')
    edits.push({ s: imp.s, e: imp.e, text: ';' + '\n'.repeat(mod.src.slice(imp.s, imp.e).split('\n').length - 1) })
  }
  for (const ex of mod.exports) edits.push({ s: ex.s, e: ex.e, text: '' })
  edits.sort((a, b) => a.s - b.s)
  let out = ''
  let pos = 0
  for (const edit of edits) {
    out += mod.src.slice(pos, edit.s) + edit.text
    pos = edit.e
  }
  return { head: head.join(' '), body: (out + mod.src.slice(pos)).replace(/\s+$/, '') }
}

/**
 * A checked module without its comments, indented with tabs: { mod, lines, unsure }. `mod` is the analysis of the lean text, with the
 * import targets of the original; `lines` maps its lines to source lines; `unsure` is null or a one-line note saying
 * from where the comments were kept. The build checks its own work here: the lean text must hold exactly the tokens
 * of the source, each with the same line break (or none) before it. Anything else is a fault in this file, and the
 * build stops rather than ship code it changed.
 */
function leanModule(mod) {
  const cut = stripJsComments(mod.src, mod.lex)
  const lean = analyzeModule(mod.rel, tabIndent(cut.text))
  const starts = lineStarts(mod.src)
  const at = firstTokenDifference(mod.lex.toks, lean.lex.toks)
  if (at >= 0 || lean.problems.length || lean.imports.length !== mod.imports.length) {
    const tok = mod.lex.toks[at]
    throw new BuildError(
      mod.rel + ':' + (tok ? lineOf(starts, tok.s) : 1) +
        ': leaving the comments out changed the code (a fault in tools/build.mjs: build with --keep-comments and report it)',
    )
  }
  lean.imports.forEach((imp, k) => {
    imp.target = mod.imports[k].target
  })
  const unsure = cut.unsure < 0
    ? null
    : mod.rel + ':' + lineOf(starts, cut.unsure) + ': the comments are kept from this line to the end of the module: the build cannot tell ' +
      'whether this / divides or starts a regular expression (put the regular expression, or what stands before the /, in parentheses)'
  return { mod: lean, lines: cut.lines, unsure }
}

/**
 * The modules of `order` as one script: { js, where, unsure }. `where` holds { rel, first, count, lines }: which lines
 * of the script hold which module's text, and (when the comments are left out) the source line of each of them.
 * `before` maps a module to lines that go in front of it; `last` is the script's last statement, after the modules.
 */
function wrapModules(mods, order, { keepComments = false, before = null, last = null } = {}) {
  const lines = ['', '(function () {', "'use strict';"]
  const where = []
  const unsure = []
  for (const rel of order) {
    const lean = keepComments ? null : leanModule(mods.get(rel))
    const mod = lean ? lean.mod : mods.get(rel)
    if (lean && lean.unsure) unsure.push(lean.unsure)
    if (before && before[rel]) lines.push(...before[rel])
    // the two lines the bundler writes itself: they are what names the module in the built file
    lines.push('// ' + rel, 'const ' + moduleVar(rel) + ' = (() => {')
    const text = transformModule(mod)
    if (text.head) lines.push(text.head)
    const body = text.body.split('\n')
    where.push({ rel, first: lines.length + 1, count: body.length, lines: lean ? lean.lines : null })
    for (const line of body) lines.push(line)
    lines.push('return {' + (mod.exports.length ? ' ' + mod.exports.map((e) => e.name).join(', ') + ' ' : '') + '};', '})();')
  }
  if (last) lines.push(last)
  lines.push('})();', '')
  return { js: lines.join('\n'), where, unsure }
}

/** The script must at least parse. This catches anything the tokenizer misread, and syntax errors in the sources. */
function parseBundle(js, where) {
  try {
    new vm.Script(js, { filename: 'planfile-bundle' })
  } catch (err) {
    const m = /planfile-bundle:(\d+)/.exec(String(err && err.stack))
    const line = m ? Number(m[1]) : 0
    const seg = where.find((w) => line >= w.first && line < w.first + w.count)
    const at = seg ? seg.rel + ':' + (seg.lines ? seg.lines[line - seg.first] : line - seg.first + 1) : 'bundle line ' + line
    throw new BuildError(at + ': the bundled script does not parse: ' + (err && err.message))
  }
}

/**
 * The command-line tool as one script (DECISIONS 60): { js, version, modules }. Its value is the exit code; it needs
 * the `HOST` of tools/native. The same rules hold for its modules as for the app's.
 */
export function buildCli({ root = ROOT } = {}) {
  const { version, problems: wrong } = readVersion(root)
  const { mods, order, problems } = collectModules(root, [CLI_ENTRY])
  if (wrong.length + problems.length) throw new BuildError(formatProblems([...wrong, ...problems]))
  const { js, where } = wrapModules(mods, order, { last: 'return ' + moduleVar(CLI_ENTRY) + '.runNative(HOST);' })
  parseBundle(js, where)
  return { js, version, modules: order }
}

/**
 * Steps 1 to 3 of spec 5.2, without the HTML: check the sources, order and wrap the modules, concatenate the CSS.
 * Returns { css, js, version, schema, realSchema, modules, unsure } and throws BuildError on any rule violation.
 * With `testNext` (rule B5) `version` and `schema` are the variant's and `realSchema` is the one in the sources.
 * The comments of the sources are left out unless `keepComments`; `unsure` lists, as `file:line: why`, the places
 * from which a module's comments had to stay (see tokenize).
 */
export function bundleSources({ root = ROOT, testNext = false, keepComments = false } = {}) {
  const real = readVersion(root)
  if (real.problems.length) throw new BuildError(formatProblems(real.problems))
  const version = testNext ? NEXT_VERSION : real.version
  const schema = testNext ? real.schema + 1 : real.schema

  const roots = testNext ? [MIGRATE_FILE, NEXT_MIGRATION_FILE, ENTRY] : [ENTRY]
  const rewrite = {}
  if (testNext) {
    rewrite[VERSION_FILE] = (src) =>
      src.replace(VERSION_LINE, "export const APP_VERSION = '" + version + "'").replace(SCHEMA_LINE, 'export const SCHEMA = ' + schema)
  }
  const { mods, order, problems } = collectModules(root, roots, rewrite)
  const style = readCss(root, keepComments)
  problems.push(...style.problems)
  if (order.length && order[order.length - 1] !== ENTRY && isFile(root, ENTRY)) {
    problems.push({ file: ENTRY, line: 1, msg: 'the entry module must not be imported by another module' })
  }
  let register = null
  if (testNext && mods.has(MIGRATE_FILE) && mods.has(NEXT_MIGRATION_FILE)) {
    if (!mods.get(MIGRATE_FILE).exportNames.has('migrations')) problems.push({ file: MIGRATE_FILE, line: 1, msg: 'B5: must export migrations' })
    if (!mods.get(NEXT_MIGRATION_FILE).exportNames.has('nextMigration')) problems.push({ file: NEXT_MIGRATION_FILE, line: 1, msg: 'B5: must export nextMigration' })
    register = moduleVar(MIGRATE_FILE) + '.migrations[' + real.schema + '] = ' + moduleVar(NEXT_MIGRATION_FILE) + '.nextMigration;'
  }
  if (problems.length) throw new BuildError(formatProblems(problems))

  const { js, where, unsure } = wrapModules(mods, order, { keepComments, before: register && { [ENTRY]: ['// --test-next (rule B5): the test migration from the real schema', register] } })
  const css = style.css

  // B3 on the final text (the per-file check above gives the line; this one is the rule itself).
  const unsafe = []
  if (/<\/script/i.test(js)) unsafe.push('B3: the script contains "</' + 'script"')
  if (js.includes('<!--')) unsafe.push('B3: the script contains "<!' + '--"')
  for (const m of css.matchAll(CSS_FORBIDDEN)) unsafe.push(cssProblem(m[0]))
  if (unsafe.length) throw new BuildError(unsafe)

  parseBundle(js, where)
  return { css, js, version, schema, realSchema: real.schema, modules: order, unsure }
}

/**
 * Check every source module (all of src plus tests/lib/next-migration.js, bundled or not) against spec 5.1,
 * and the sources against B3. Returns a list of violations, each `file:line: message`; empty when all is well.
 */
export async function checkSources({ root = ROOT } = {}) {
  const all = listModules(root, 'src')
  const roots = [ENTRY, ...all.filter((rel) => rel !== ENTRY)]
  if (isFile(root, NEXT_MIGRATION_FILE)) roots.push(NEXT_MIGRATION_FILE)
  const problems = [...readVersion(root).problems, ...collectModules(root, roots).problems, ...readCss(root).problems]
  return formatProblems(problems)
}

/** B2: `<version>+<first 12 hex of sha256(css + js)>`. */
export function buildId(version, css, js) {
  return version + '+' + createHash('sha256').update(css + js, 'utf8').digest('hex').slice(0, 12)
}

/**
 * Build the file text in memory. Returns { html, build, schema, css, js, version, dataText, title, modules, unsure }.
 * `testNext` builds the B5 variant. `root` is the source tree (the repository by default). `keepComments` leaves
 * the comments of the sources in; `unsure` is as bundleSources gives it.
 */
export async function buildHtml({ testNext = false, root = ROOT, keepComments = false } = {}) {
  const { css, js, version, schema, modules, unsure } = bundleSources({ root, testNext, keepComments })
  if (!isFile(root, FORMAT_FILE)) throw new BuildError(FORMAT_FILE + ' does not exist (the build needs its renderFile)')
  // The template lives in src/core/format.js, the same code the app uses to render a file (rule F7).
  const format = await import(pathToFileURL(absPath(root, FORMAT_FILE)).href)
  const build = buildId(version, css, js)
  const dataText = format.serializeData(format.emptyData(schema))
  const html = format.renderFile({ css, js, build, schema, title: TITLE, dataText })

  // Self-check: what the app will capture from its own page must be what went in (B2), and rendering it again
  // must give the same file (F7).
  const problems = []
  if (typeof html !== 'string' || html.includes('\r') || html.charCodeAt(0) === 0xfeff) {
    problems.push('renderFile did not return text with \\n line endings and no byte order mark')
  } else {
    const parts = format.extractParts(html)
    if (!parts) {
      problems.push('extractParts does not recognise the file renderFile produced')
    } else {
      for (const [key, want] of [['css', css], ['js', js], ['build', build], ['schema', schema], ['title', TITLE]]) {
        if (parts[key] !== want) problems.push('extractParts gives back a different ' + key + ' than renderFile was given (rules B2, F7)')
      }
      if (format.extractDataText(html) !== dataText) problems.push('extractDataText gives back a different data text than renderFile was given')
      if (!problems.length && format.renderFile({ ...parts, dataText }) !== html) problems.push('F7: rendering the extracted parts again gives a different file')
    }
  }
  if (problems.length) throw new BuildError(problems.map((p) => FORMAT_FILE + ': ' + p))
  return { html, build, schema, css, js, version, dataText, title: TITLE, modules, unsure }
}

/**
 * B4. Builds twice in memory and compares, runs B3 and the module rules over every source file, and checks the size.
 * The size limit is for the build a user gets, the one without comments: the build with `keepComments` is checked
 * for everything else and its size is reported, not judged (DECISIONS 41).
 * Returns { ok, problems, bytes, build, modules, unsure }. Writes nothing.
 */
export async function checkBuild({ root = ROOT, testNext = false, maxBytes = MAX_BYTES, keepComments = false } = {}) {
  const problems = await checkSources({ root })
  let first = null
  try {
    first = await buildHtml({ root, testNext, keepComments })
    const second = await buildHtml({ root, testNext, keepComments })
    if (first.html !== second.html) {
      let i = 0
      while (first.html[i] === second.html[i]) i++
      problems.push('B1: two builds of the same sources differ (first at character ' + i + ')')
    }
    if (isFile(root, CLI_ENTRY) && buildCli({ root }).js !== buildCli({ root }).js) problems.push('B1: two builds of the command-line tool differ')
    const bytes = Buffer.byteLength(first.html, 'utf8')
    if (!keepComments && bytes > maxBytes) problems.push('B4: the output is ' + bytes + ' bytes, above the limit of ' + maxBytes)
  } catch (err) {
    if (!(err instanceof BuildError)) throw err
    for (const p of err.problems) if (!problems.includes(p)) problems.push(p)
  }
  return {
    ok: problems.length === 0,
    problems,
    bytes: first ? Buffer.byteLength(first.html, 'utf8') : 0,
    build: first ? first.build : null,
    modules: first ? first.modules.length : 0,
    unsure: first ? first.unsure : [],
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// B6: replacing the app in a workspace file.

const UPGRADE_FILE = 'src/core/upgrade.js'

/**
 * B6. Put the app built from `root` (the B5 variant with `testNext`) into the workspace file at `path` and keep the
 * file's data text and title. The replacing is `replaceApp` of src/core/upgrade.js, the code that `file.updateApp`
 * and the command-line tool's `update-app` use (spec 12.3); it is always this repository's copy, whatever tree is
 * being built. Returns { file, wrote, from, to }: the build ids before and after, and `wrote` false when the file
 * already holds exactly this app (nothing is rewritten then).
 * Throws a one-line BuildError (exit code 1), leaving the file as it was, when the file cannot be read or is not a
 * Planfile file, when the built app's schema is older than the data's (E_NEWER_SCHEMA, `force` or not), and when the
 * built app is older than the app in the file (E_OLDER_BUILD) unless `force`.
 * The write is atomic: a temp file beside the target, then a rename. The temp file is created with the target's mode
 * (less what the umask takes away), so a private file stays private.
 */
export async function intoFile(path, { root = ROOT, testNext = false, force = false, keepComments = false } = {}) {
  const built = await buildHtml({ root, testNext, keepComments })
  const format = await import(pathToFileURL(absPath(ROOT, FORMAT_FILE)).href)
  const { replaceApp } = await import(pathToFileURL(absPath(ROOT, UPGRADE_FILE)).href)
  const refuse = (why) => new BuildError('--into ' + shown(path) + ': ' + String(why).replace(/\s+/g, ' '))
  let target
  let text
  let mode
  try {
    target = realpathSync(path) // a link stays a link: the file it names is the one replaced
    mode = statSync(target).mode & 0o7777
    text = readFileSync(target, 'utf8')
  } catch (err) {
    throw refuse('cannot read the file: ' + ((err && err.message) || err))
  }
  const dataText = format.extractDataText(text)
  if (dataText === null) throw refuse('not a Planfile file: it has no data block (E_NOT_PLANFILE)')
  const parts = format.extractParts(text)
  let next
  try {
    next = replaceApp(built.html, dataText, format.titleOf(format.parseDataText(dataText)), { force, currentBuild: parts ? parts.build : null })
  } catch (err) {
    if (!err || typeof err.code !== 'string' || !err.code.startsWith('E_')) throw err
    throw refuse(err.message + (err.code === 'E_OLDER_BUILD' ? ' (use --force to install it anyway)' : '') + ' (' + err.code + ')')
  }
  const result = { file: path, wrote: next !== text, from: parts ? parts.build : '(none)', to: built.build }
  if (!result.wrote) return result
  const temp = join(dirname(target), '.' + basename(target) + '.' + process.pid + '.into.tmp')
  try {
    writeFileSync(temp, next, { encoding: 'utf8', mode })
    renameSync(temp, target)
  } catch (err) {
    rmSync(temp, { force: true })
    throw refuse('cannot write the file: ' + ((err && err.message) || err))
  }
  return result
}

// ---------------------------------------------------------------------------------------------------------------------
// Command line.

let tempCount = 0

/** Write through a temp file and a rename, so a concurrent reader never sees half a file. */
function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = join(dirname(file), '.' + basename(file) + '.' + process.pid + '.' + tempCount++ + '.tmp')
  try {
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, file)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

function parseArgs(argv) {
  const opts = { out: null, check: false, testNext: false, into: null, force: false, root: null, keepComments: false, cli: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined || v === '') throw new BuildError(arg + ' needs a value')
      return v
    }
    if (arg === '--out') opts.out = value()
    else if (arg === '--into') opts.into = value()
    else if (arg === '--root') opts.root = value()
    else if (arg === '--check') opts.check = true
    else if (arg === '--test-next') opts.testNext = true
    else if (arg === '--cli') opts.cli = true
    else if (arg === '--force') opts.force = true
    else if (arg === '--keep-comments') opts.keepComments = true
    else if (arg === '--help' || arg === '-h') opts.help = true
    else throw new BuildError('unknown argument ' + arg)
  }
  if (opts.check && opts.out !== null) throw new BuildError('--check writes nothing; it cannot be combined with --out')
  if (opts.into !== null && (opts.check || opts.out !== null)) throw new BuildError('--into changes an existing file; it cannot be combined with --out or --check')
  if (opts.cli && (opts.check || opts.into !== null || opts.testNext || opts.keepComments)) throw new BuildError('--cli only goes with --out and --root')
  if (opts.force && opts.into === null) throw new BuildError('--force only goes with --into')
  return opts
}

const shown = (file) => {
  const rel = relative(process.cwd(), file)
  return rel && !rel.startsWith('..') ? rel.split('\\').join('/') : file
}

/** Run the command line. Returns the exit code: 0 success, 1 failure. */
export async function main(argv = process.argv.slice(2), io = {}) {
  const out = io.out || ((line) => process.stdout.write(line + '\n'))
  const err = io.err || ((line) => process.stderr.write(line + '\n'))
  let opts
  try {
    opts = parseArgs(argv)
  } catch (e) {
    err('build: ' + e.message)
    err(USAGE)
    return 1
  }
  if (opts.help) {
    out(USAGE)
    return 0
  }
  try {
    const root = opts.root === null ? ROOT : resolve(opts.root)
    if (opts.into !== null) {
      const res = await intoFile(resolve(opts.into), { root, testNext: opts.testNext, force: opts.force, keepComments: opts.keepComments })
      out(shown(res.file) + '  ' + (res.wrote ? 'app replaced: build ' + res.from + ' → ' + res.to : 'already has the app build ' + res.to + ': nothing written'))
      return 0
    }
    if (opts.cli) {
      const res = buildCli({ root })
      const file = opts.out !== null ? resolve(opts.out) : join(root, 'dist', APP.file + '-cli.js')
      writeAtomic(file, res.js)
      out(shown(file) + '  ' + Buffer.byteLength(res.js, 'utf8') + ' bytes  version ' + res.version)
      return 0
    }
    if (opts.check) {
      const res = await checkBuild({ root, testNext: opts.testNext, keepComments: opts.keepComments })
      if (!res.ok) throw new BuildError(res.problems)
      for (const note of res.unsure) err('note: ' + note)
      const limit = opts.keepComments ? 'with the comments in; the limit of ' + MAX_BYTES + ' is for the build without them' : 'limit ' + MAX_BYTES
      out('check ok: ' + res.bytes + ' bytes (' + limit + '), build ' + res.build + ', ' + res.modules + ' modules, two builds identical')
      return 0
    }
    const res = await buildHtml({ root, testNext: opts.testNext, keepComments: opts.keepComments })
    for (const note of res.unsure) err('note: ' + note)
    const file = opts.out !== null ? resolve(opts.out) : join(root, 'dist', APP.file + (opts.testNext ? '-next.html' : '.html'))
    writeAtomic(file, res.html)
    out(shown(file) + '  ' + Buffer.byteLength(res.html, 'utf8') + ' bytes  build ' + res.build)
    return 0
  } catch (e) {
    if (e instanceof BuildError) {
      err('build failed: ' + e.message)
      return e.exitCode
    }
    err('build failed: ' + ((e && e.stack) || e))
    return 1
  }
}

function isEntryPoint() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (e) => {
      process.stderr.write('build failed: ' + ((e && e.stack) || e) + '\n')
      process.exitCode = 1
    },
  )
}

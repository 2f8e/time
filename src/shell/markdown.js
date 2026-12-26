// Markdown for card descriptions, turned straight into DOM nodes (docs/PARTS.md rule 5).
//
// Text in a workspace can come from a hand edit or a merged file, and the page holds a writable file handle, so
// nothing here ever builds markup from a string. Every node is made with createElement or createTextNode, every
// attribute name is a literal in this file, and the only attribute values that come from the text are `href` (an
// absolute http, https or mailto address that passed safeUrl) and `start` (an integer). Raw HTML in the text is text.
//
// The subset is small on purpose (the full list is in the comment of renderMarkdown). The parser is three flat
// passes over the text: lines to blocks, a block's text to tokens, tokens to nodes. No pass looks ahead from an
// opener for its closer, and nesting is capped, so time is linear in the length of the text and nothing recurses
// with the input.

const MAX_QUOTE_DEPTH = 3 // block quotes inside block quotes; a deeper `>` stays text
const MAX_INLINE_DEPTH = 8 // nested bold, italic and strikethrough elements; deeper markers stay text
const MAX_URL = 2048
const MAX_PARENS = 16 // balanced ( ) inside the address of [text](address)
const MAX_TITLE = 1024 // the ignored "title" of [text](address "title")

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']
const SCHEMES = ['https://', 'http://', 'mailto:']

// Characters no address may hold: controls, every kind of space, invisible and direction-changing characters,
// the backslash (browsers read it as a slash), and < > " `.
const URL_BAD = new RegExp(
  '[\\u0000-\\u0020\\u0022\\u003c\\u003e\\u005c\\u0060\\u007f-\\u00a0\\u00ad\\u034f\\u061c\\u115f\\u1160\\u1680\\u17b4\\u17b5' +
    '\\u180b-\\u180f\\u2000-\\u200f\\u2028-\\u202f\\u205f-\\u206f\\u3000\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\uffff]',
)
const UNI_SPACE = new RegExp('\\s')
const UNI_PUNCT = new RegExp('[\\p{P}\\p{S}]', 'u')

// Inline token kinds.
const T_TEXT = 0
const T_BREAK = 1
const T_CODE = 2
const T_AUTO = 3 // a bare or <bracketed> address
const T_RUN = 4 // a run of * _ or ~~ that may open or close emphasis
const T_OPEN = 5 // start of [text](address)
const T_CLOSE = 6
const T_EM_OPEN = 7
const T_EM_CLOSE = 8

const isSpaceTab = (c) => c === 32 || c === 9
const isAsciiPunct = (c) => (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126)
const isWhite = (c) => c <= 32 || c === 160 || (c > 127 && UNI_SPACE.test(String.fromCharCode(c)))
const isPunct = (c) => (c < 128 ? isAsciiPunct(c) : UNI_PUNCT.test(String.fromCharCode(c)))
const endsUrl = (c) =>
  c < 128 ? c <= 32 || c === 34 || c === 60 || c === 62 || c === 92 || c === 96 || c === 127 : URL_BAD.test(String.fromCharCode(c))

/** Does `s` hold `prefix` (lower-case ASCII) at `i`, in any letter case? Only A to Z are folded. */
function hasPrefix(s, i, prefix) {
  if (i + prefix.length > s.length) return false
  for (let k = 0; k < prefix.length; k++) {
    let c = s.charCodeAt(i + k)
    if (c >= 65 && c <= 90) c += 32
    if (c !== prefix.charCodeAt(k)) return false
  }
  return true
}

/**
 * May a bare address start at s[i]? After a space or punctuation, but not after a colon: in `blob:https://…` or
 * `view-source:https://…` the https part is the tail of another kind of address.
 */
function startsWord(s, i) {
  if (i === 0) return true
  const c = s.charCodeAt(i - 1)
  return isWhite(c) || (c !== 58 && isPunct(c))
}

/** Length of the allowed scheme `s` starts with at `i` (`https://`, `http://`, `mailto:`), or 0. */
function schemeAt(s, i) {
  for (const scheme of SCHEMES) if (hasPrefix(s, i, scheme)) return scheme.length
  return 0
}

/** Is every surrogate in `s` half of a pair? A browser refuses an href that holds a lone one. */
function wellFormed(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0xd800 || c > 0xdfff) continue
    const d = c < 0xdc00 && i + 1 < s.length ? s.charCodeAt(i + 1) : 0
    if (d < 0xdc00 || d > 0xdfff) return false
    i++
  }
  return true
}

/**
 * May `url` become an href? Only an absolute http, https or mailto address, spelled out: no other scheme, nothing
 * relative (it would resolve against the file's own address), no characters from URL_BAD, no lone surrogate, no user
 * name or password in front of the host. The string is used exactly as checked: nothing is decoded, trimmed or
 * unescaped afterwards.
 */
function safeUrl(url) {
  if (url.length > MAX_URL || URL_BAD.test(url) || !wellFormed(url)) return false
  const at = schemeAt(url, 0)
  if (!at || at >= url.length) return false
  const web = url.charCodeAt(at - 1) === 47
  if (web) {
    const c = url.charCodeAt(at) // first character of the host
    if (c === 47 || c === 63 || c === 35 || c === 64 || c === 58) return false
  }
  // The browser's own parser has the last word: it is what will read the href. Without it, nothing is a link.
  let parsed
  try {
    parsed = new URL(url)
  } catch (err) {
    return false
  }
  const scheme = parsed.protocol
  if (web ? scheme !== 'http:' && scheme !== 'https:' : scheme !== 'mailto:') return false
  return parsed.username === '' && parsed.password === ''
}

// ---------------------------------------------------------------------------------------------------------------------
// Lines to blocks.

/** The lines of `text` with the offset each starts at. A line ends at \n, \r\n or \r. */
function splitLines(text) {
  const lines = []
  const n = text.length
  let start = 0
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i)
    if (c !== 10 && c !== 13) continue
    lines.push({ s: text.slice(start, i), at: start })
    if (c === 13 && i + 1 < n && text.charCodeAt(i + 1) === 10) i++
    start = i + 1
  }
  lines.push({ s: text.slice(start), at: start })
  return lines
}

/** How many spaces and tabs `s` starts with. */
function indentLen(s) {
  let n = 0
  while (n < s.length && isSpaceTab(s.charCodeAt(n))) n++
  return n
}

/** The columns those `n` characters take: a tab runs to the next multiple of 4. */
function indentCols(s, n) {
  let w = 0
  for (let k = 0; k < n; k++) w += s.charCodeAt(k) === 9 ? 4 - (w % 4) : 1
  return w
}

const isBlank = (s) => indentLen(s) === s.length

/** `s` from `from` on, without spaces and tabs at either end. */
function trimSp(s, from) {
  let a = from
  let b = s.length
  while (a < b && isSpaceTab(s.charCodeAt(a))) a++
  while (b > a && isSpaceTab(s.charCodeAt(b - 1))) b--
  return s.slice(a, b)
}

/** `s` without up to `w` leading spaces (the indentation of the fence a code line belongs to). */
function dedent(s, w) {
  let n = 0
  while (n < w && n < s.length && s.charCodeAt(n) === 32) n++
  return n ? s.slice(n) : s
}

/** A code fence opening at s[i]: three or more backticks or tildes. → { ch, n } or null. */
function fenceAt(s, i) {
  const ch = s.charCodeAt(i)
  if (ch !== 96 && ch !== 126) return null
  let j = i
  while (j < s.length && s.charCodeAt(j) === ch) j++
  if (j - i < 3) return null
  if (ch === 96 && s.indexOf('`', j) !== -1) return null // ```code``` on one line is inline code
  return { ch, n: j - i }
}

function closesFence(s, fence) {
  const n = indentLen(s)
  if (indentCols(s, n) > 3) return false
  let j = n
  while (j < s.length && s.charCodeAt(j) === fence.ch) j++
  if (j - n < fence.n) return false
  while (j < s.length && isSpaceTab(s.charCodeAt(j))) j++
  return j === s.length
}

/** A horizontal rule at s[i]: three or more of one of * - _ and nothing else but spaces. */
function isRule(s, i) {
  const ch = s.charCodeAt(i)
  if (ch !== 42 && ch !== 45 && ch !== 95) return false
  let count = 0
  for (let j = i; j < s.length; j++) {
    const c = s.charCodeAt(j)
    if (c === ch) count++
    else if (!isSpaceTab(c)) return false
  }
  return count >= 3
}

/** A heading at s[i]: one to three #, a space, some text; closing #s are dropped. → { level, text } or null. */
function headingAt(s, i) {
  let j = i
  while (j < s.length && s.charCodeAt(j) === 35) j++
  const level = j - i
  if (level < 1 || level > 3 || j >= s.length || !isSpaceTab(s.charCodeAt(j))) return null
  let text = trimSp(s, j)
  let e = text.length
  while (e > 0 && text.charCodeAt(e - 1) === 35) e--
  if (e < text.length && (e === 0 || isSpaceTab(text.charCodeAt(e - 1)))) text = trimSp(text.slice(0, e), 0)
  return text === '' ? null : { level, text }
}

/**
 * A list marker at s[i]: `-`, `*`, `+`, or up to nine digits and `.` or `)`; then a space, a tab or the end of the
 * line. → { ordered, start, next } (`next` is where the item's text starts) or null.
 */
function markerAt(s, i) {
  const n = s.length
  const c = s.charCodeAt(i)
  let j = i
  let ordered = false
  let start = 1
  if (c === 45 || c === 42 || c === 43) {
    j = i + 1
  } else if (c >= 48 && c <= 57) {
    while (j < n && j - i < 9 && s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) j++
    const stop = s.charCodeAt(j)
    if (stop !== 46 && stop !== 41) return null
    ordered = true
    start = Number(s.slice(i, j))
    j++
  } else {
    return null
  }
  if (j < n && !isSpaceTab(s.charCodeAt(j))) return null
  while (j < n && isSpaceTab(s.charCodeAt(j))) j++
  return { ordered, start, next: j }
}

/** A task box at s[i]: `[ ]`, `[x]` or `[X]`, then a space, a tab or the end of the line. */
function taskAt(s, i) {
  if (s.charCodeAt(i) !== 91 || s.charCodeAt(i + 2) !== 93) return false
  const mark = s.charCodeAt(i + 1)
  if (mark !== 32 && mark !== 120 && mark !== 88) return false
  return i + 3 >= s.length || isSpaceTab(s.charCodeAt(i + 3))
}

/**
 * The list that starts at lines[from]: its items, the items nested one level under them, and the indented lines
 * that continue an item. Pushes one list block per run of one kind (bulleted or numbered) onto `out` and returns
 * the index of the first line that is not part of it. Every task box found is recorded in `tasks`, in text order.
 */
function parseList(lines, from, out, tasks) {
  let base = indentCols(lines[from].s, indentLen(lines[from].s))
  let list = null // the top-level list being filled
  let item = null // its last item
  let sub = null // the nested list being filled under `item`
  let last = null // the last item of either level: indented lines continue it
  let i = from
  while (i < lines.length) {
    let k = i
    let afterBlank = false
    if (isBlank(lines[k].s)) {
      while (k < lines.length && isBlank(lines[k].s)) k++
      if (k === lines.length) break
      afterBlank = true
    }
    const line = lines[k]
    const s = line.s
    const n = indentLen(s)
    const w = indentCols(s, n)
    const mark = w <= 3 && isRule(s, n) ? null : markerAt(s, n)
    if (!mark) {
      if (afterBlank || !last || w < base + 2) break
      last.text += '\n' + trimSp(s, n)
      i = k + 1
      continue
    }
    if (w < base) base = w
    const it = { text: '', task: null, lists: null }
    let at = mark.next
    if (taskAt(s, at)) {
      const checked = s.charCodeAt(at + 1) !== 32
      it.task = { index: tasks.length, checked }
      tasks.push({ at: line.at + at + 1, checked })
      at += 3
    }
    it.text = trimSp(s, at)
    if (item && w >= base + 2) {
      if (!sub || sub.ordered !== mark.ordered) {
        sub = { t: 'list', ordered: mark.ordered, start: mark.start, items: [] }
        if (!item.lists) item.lists = []
        item.lists.push(sub)
      }
      sub.items.push(it)
    } else {
      if (!list || list.ordered !== mark.ordered) {
        list = { t: 'list', ordered: mark.ordered, start: mark.start, items: [] }
        out.push(list)
      }
      list.items.push(it)
      item = it
      sub = null
    }
    last = it
    i = k + 1
  }
  return i
}

/**
 * Lines to blocks: { t: 'p' | 'h' | 'code' | 'hr' | 'quote' | 'list', … }. `depth` counts the block quotes around
 * these lines. `tasks` collects { at, checked } for every task box, `at` being the offset in the whole text of the
 * character between the brackets. renderMarkdown and toggleTask both run this, so their task numbers agree.
 */
function parseBlocks(lines, depth, tasks) {
  const out = []
  let para = null
  const flush = () => {
    if (para) out.push({ t: 'p', text: para.join('\n') })
    para = null
  }
  let i = 0
  while (i < lines.length) {
    const s = lines[i].s
    const n = indentLen(s)
    if (n === s.length) {
      flush()
      i++
      continue
    }
    const w = indentCols(s, n)
    if (w <= 3) {
      const fence = fenceAt(s, n)
      if (fence) {
        flush()
        const code = []
        i++
        while (i < lines.length && !closesFence(lines[i].s, fence)) code.push(dedent(lines[i++].s, w))
        if (i >= lines.length) while (code.length && isBlank(code[code.length - 1])) code.pop() // never closed
        i++
        out.push({ t: 'code', text: code.join('\n') })
        continue
      }
      const head = headingAt(s, n)
      if (head) {
        flush()
        out.push({ t: 'h', level: head.level, text: head.text })
        i++
        continue
      }
      if (isRule(s, n)) {
        flush()
        out.push({ t: 'hr' })
        i++
        continue
      }
      if (s.charCodeAt(n) === 62 && depth < MAX_QUOTE_DEPTH) {
        flush()
        const inner = []
        while (i < lines.length) {
          const q = lines[i]
          const qn = indentLen(q.s)
          if (q.s.charCodeAt(qn) !== 62 || indentCols(q.s, qn) > 3) break
          let cut = qn + 1
          if (cut < q.s.length && isSpaceTab(q.s.charCodeAt(cut))) cut++
          inner.push({ s: q.s.slice(cut), at: q.at + cut })
          i++
        }
        out.push({ t: 'quote', blocks: parseBlocks(inner, depth + 1, tasks) })
        continue
      }
    }
    const mark = markerAt(s, n)
    // Inside a paragraph only a list that clearly is one starts: not indented, not empty, and numbered from 1.
    if (mark && (!para || (w <= 3 && mark.next < s.length && (!mark.ordered || mark.start === 1)))) {
      flush()
      i = parseList(lines, i, out, tasks)
      continue
    }
    if (!para) para = []
    para.push(trimSp(s, n))
    i++
  }
  flush()
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// A block's text to tokens.

/** The text of an inline code span: line ends become spaces, one space of padding is dropped on each side. */
function codeText(s) {
  let out = s.indexOf('\n') === -1 ? s : s.split('\n').join(' ')
  if (out.length > 1 && out.charCodeAt(0) === 32 && out.charCodeAt(out.length - 1) === 32 && trimSp(out, 0) !== '') out = out.slice(1, -1)
  return out
}

/** Where every run of backticks starts, by run length. Built once per block, on the first backtick. */
function tickRuns(src) {
  const runs = new Map()
  const n = src.length
  for (let a = src.indexOf('`'); a !== -1 && a < n; a = src.indexOf('`', a)) {
    let b = a + 1
    while (b < n && src.charCodeAt(b) === 96) b++
    let entry = runs.get(b - a)
    if (!entry) runs.set(b - a, (entry = { at: [], p: 0 }))
    entry.at.push(a)
    a = b
  }
  return runs
}

/**
 * The address in `(address)` or `(address "title")` with src[p] === '('. → { url, end, ok } with `end` just past
 * the closing parenthesis and `ok` saying whether the address may be linked, or null when the text is not shaped
 * like a link address at all. Looks at a bounded stretch of text.
 */
function destination(src, p) {
  const stop = Math.min(src.length, p + MAX_URL + MAX_TITLE)
  const gap = (c) => c === 32 || c === 9 || c === 10
  let j = p + 1
  while (j < stop && gap(src.charCodeAt(j))) j++
  const start = j
  let depth = 0
  for (; j < stop; j++) {
    const c = src.charCodeAt(j)
    if (c <= 32 || c === 127) break
    if (c === 40) {
      if (++depth > MAX_PARENS) return null
    } else if (c === 41) {
      if (depth === 0) break
      depth--
    }
  }
  if (j === start || depth !== 0 || j - start > MAX_URL) return null
  const url = src.slice(start, j)
  const afterUrl = j
  while (j < stop && gap(src.charCodeAt(j))) j++
  const quote = src.charCodeAt(j)
  if (j > afterUrl && j < stop && (quote === 34 || quote === 39)) {
    j++
    while (j < stop && src.charCodeAt(j) !== quote) j += src.charCodeAt(j) === 92 ? 2 : 1
    if (j >= stop) return null
    j++
    while (j < stop && gap(src.charCodeAt(j))) j++
  }
  if (j >= stop || src.charCodeAt(j) !== 41) return null
  return { url, end: j + 1, ok: safeUrl(url) }
}

/**
 * One block's text to a flat list of tokens. Links are settled here with a stack of open brackets; emphasis runs
 * are only classified (may open, may close) and settled by `resolve`. → { toks, runs } (runs: how many T_RUN)
 */
function scan(src) {
  const toks = []
  let runs = 0
  const n = src.length
  const brackets = [] // { at: index in toks of the `[` or `![` text token, image }
  let dead = 0 // brackets below this height sit around a finished link, and a link holds no link
  let ticks = null
  let noBare = 0 // no bare address is looked for before this index
  let from = 0 // start of the plain text not yet pushed
  let i = 0
  const text = (to) => {
    if (to > from) toks.push({ k: T_TEXT, s: src.slice(from, to) })
  }
  while (i < n) {
    const c = src.charCodeAt(i)
    if (c === 10) {
      text(i)
      toks.push({ k: T_BREAK })
      from = ++i
    } else if (c === 92) {
      // a backslash makes the next punctuation character plain; before a line end it is dropped
      const d = i + 1 < n ? src.charCodeAt(i + 1) : 0
      if (d === 10 || isAsciiPunct(d)) {
        text(i)
        from = i + 1
        i += d === 10 ? 1 : 2
      } else {
        i++
      }
    } else if (c === 96) {
      let j = i + 1
      while (j < n && src.charCodeAt(j) === 96) j++
      if (!ticks) ticks = tickRuns(src)
      const entry = ticks.get(j - i)
      let close = -1
      if (entry) {
        while (entry.p < entry.at.length && entry.at[entry.p] < j) entry.p++
        if (entry.p < entry.at.length) close = entry.at[entry.p]
      }
      if (close === -1) {
        i = j
      } else {
        text(i)
        toks.push({ k: T_CODE, s: codeText(src.slice(j, close)) })
        from = i = close + (j - i)
      }
    } else if (c === 42 || c === 95 || c === 126) {
      let j = i + 1
      while (j < n && src.charCodeAt(j) === c) j++
      if (c !== 126 || j - i === 2) {
        const before = i > 0 ? src.charCodeAt(i - 1) : 32
        const after = j < n ? src.charCodeAt(j) : 32
        const wb = isWhite(before)
        const wa = isWhite(after)
        const pb = isPunct(before)
        const pa = isPunct(after)
        const left = !wa && (!pa || wb || pb)
        const right = !wb && (!pb || wa || pa)
        // an underscore inside a word is never emphasis
        const open = c === 95 ? left && (!right || pb) : left
        const close = c === 95 ? right && (!left || pa) : right
        if (open || close) {
          text(i)
          toks.push({ k: T_RUN, ch: c, n: j - i, open, close })
          runs++
          from = j
        }
      }
      i = j
    } else if (c === 91 || (c === 33 && i + 1 < n && src.charCodeAt(i + 1) === 91)) {
      text(i)
      const image = c === 33
      toks.push({ k: T_TEXT, s: image ? '![' : '[' })
      brackets.push({ at: toks.length - 1, image })
      i += image ? 2 : 1
      from = i
    } else if (c === 93) {
      const open = brackets.pop()
      if (open) {
        const live = open.image || brackets.length >= dead
        if (brackets.length < dead) dead = brackets.length
        const dest = live && i + 1 < n && src.charCodeAt(i + 1) === 40 ? destination(src, i + 1) : null
        if (dest && dest.ok) {
          text(i)
          const tok = toks[open.at]
          tok.k = T_OPEN
          tok.url = dest.url
          toks.push({ k: T_CLOSE })
          if (!open.image) dead = brackets.length
          from = i = dest.end
          continue
        }
        if (dest) {
          // a complete link to an address that is refused: all of it stays text, nothing inside it is looked at
          i = dest.end
          continue
        }
      }
      i++
    } else if (c === 60) {
      // <address>
      let j = i + 1
      if (schemeAt(src, j)) {
        const stop = Math.min(n, j + MAX_URL + 1)
        while (j < stop && !endsUrl(src.charCodeAt(j))) j++
        if (j < n && src.charCodeAt(j) === 62) {
          const url = src.slice(i + 1, j)
          if (safeUrl(url)) {
            text(i)
            toks.push({ k: T_AUTO, url })
            from = i = j + 1
            continue
          }
        }
      }
      i++
    } else if ((c === 104 || c === 72) && i >= noBare && startsWord(src, i) && (hasPrefix(src, i, SCHEMES[0]) || hasPrefix(src, i, SCHEMES[1]))) {
      // a bare address runs to the end of its word; a word is looked at once, whatever comes of it
      let end = i
      let opens = 0
      let closes = 0
      const inBrackets = brackets.length > 0
      for (; end < n; end++) {
        const d = src.charCodeAt(end)
        if (endsUrl(d) || (d === 93 && inBrackets)) break
        if (d === 40) opens++
        else if (d === 41) closes++
      }
      noBare = end
      // punctuation after an address belongs to the sentence, and so does a parenthesis the address did not open
      while (end > i) {
        const d = src.charCodeAt(end - 1)
        if (d === 41 && closes > opens) closes--
        else if (d !== 46 && d !== 44 && d !== 59 && d !== 58 && d !== 33 && d !== 63 && d !== 39 && d !== 42 && d !== 95 && d !== 126) break
        end--
      }
      const url = src.slice(i, end)
      if (end - i <= MAX_URL && safeUrl(url)) {
        text(i)
        toks.push({ k: T_AUTO, url })
        from = i = end
      } else {
        i++
      }
    } else {
      i++
    }
  }
  text(n)
  return { toks, runs }
}

/**
 * Settle emphasis: every T_RUN becomes T_EM_OPEN / T_EM_CLOSE pairs or plain text. One pass with a stack of open
 * delimiters; a closer pops down to its nearest opener (what it pops stays text), so each delimiter is pushed and
 * popped once. A link is a wall: nothing opened outside it closes inside, and the other way round.
 */
function resolve(toks) {
  const out = []
  const frames = [] // { type, at }; type 0 is a link wall, 1 `*`, 2 `**`, 3 `_`, 4 `__`, 5 `~~`
  const tops = [null, [], [], [], [], []] // heights in `frames` of the open delimiters of each type
  let count = [0, 0, 0, 0, 0, 0] // open delimiters of each type inside the innermost wall
  const open = (type, s, tag) => {
    out.push({ k: T_TEXT, s, tag })
    tops[type].push(frames.length)
    frames.push({ type, at: out.length - 1 })
    count[type]++
  }
  const close = (type) => {
    const target = tops[type][tops[type].length - 1]
    while (frames.length - 1 > target) {
      const dropped = frames.pop()
      tops[dropped.type].pop()
      count[dropped.type]--
    }
    const frame = frames.pop()
    tops[type].pop()
    count[type]--
    out[frame.at].k = T_EM_OPEN
    out.push({ k: T_EM_CLOSE })
  }
  for (const tok of toks) {
    if (tok.k === T_OPEN) {
      out.push(tok)
      frames.push({ type: 0, at: -1, saved: count })
      count = [0, 0, 0, 0, 0, 0]
    } else if (tok.k === T_CLOSE) {
      let frame = frames.pop()
      while (frame.type !== 0) {
        tops[frame.type].pop()
        frame = frames.pop()
      }
      count = frame.saved
      out.push(tok)
    } else if (tok.k !== T_RUN) {
      out.push(tok)
    } else if (tok.ch === 126) {
      if (tok.close && count[5]) close(5)
      else if (tok.open) open(5, '~~', 'del')
      else out.push({ k: T_TEXT, s: '~~' })
    } else {
      const one = tok.ch === 42 ? 1 : 3
      const two = one + 1
      const ch = tok.ch === 42 ? '*' : '_'
      let left = tok.n
      if (tok.close) {
        while (left > 0) {
          const n1 = count[one]
          const n2 = count[two]
          const top1 = n1 ? tops[one][tops[one].length - 1] : -1
          const top2 = n2 ? tops[two][tops[two].length - 1] : -1
          if (left >= 2 && n2 && (top2 > top1 || left === 2)) {
            close(two)
            left -= 2
          } else if (n1) {
            close(one)
            left -= 1
          } else {
            break
          }
        }
      }
      if (left > 0 && tok.open) {
        if (left % 2) open(one, ch, 'em')
        for (let pairs = left >> 1; pairs > 0; pairs--) open(two, ch + ch, 'strong')
      } else if (left > 0) {
        out.push({ k: T_TEXT, s: ch.repeat(left) })
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Tokens to nodes.

function anchor(doc, url) {
  const a = doc.createElement('a')
  a.setAttribute('href', url)
  a.setAttribute('rel', 'noopener noreferrer')
  a.setAttribute('target', '_blank')
  a.setAttribute('data-test', 'md-link')
  return a
}

/** Append the inline content of `src` to `parent`. */
function inline(doc, parent, src) {
  const scanned = scan(src)
  const toks = scanned.runs ? resolve(scanned.toks) : scanned.toks
  const stack = [] // { up, a }: the element to return to (null when the pair made no element) and the anchor, if any
  let cur = parent
  let depth = 0
  let inLink = false
  let buf = ''
  const flush = () => {
    if (buf !== '') cur.appendChild(doc.createTextNode(buf))
    buf = ''
  }
  for (const tok of toks) {
    if (tok.k === T_TEXT) {
      buf += tok.s
    } else if (tok.k === T_BREAK) {
      flush()
      cur.appendChild(doc.createElement('br'))
    } else if (tok.k === T_CODE) {
      flush()
      const code = doc.createElement('code')
      code.appendChild(doc.createTextNode(tok.s))
      cur.appendChild(code)
    } else if (tok.k === T_AUTO) {
      if (inLink) {
        buf += tok.url
      } else {
        flush()
        const a = anchor(doc, tok.url)
        a.appendChild(doc.createTextNode(tok.url))
        cur.appendChild(a)
      }
    } else if (tok.k === T_EM_OPEN) {
      if (depth >= MAX_INLINE_DEPTH) {
        buf += tok.s
        stack.push({ up: null, a: null, s: tok.s })
      } else {
        flush()
        const el = doc.createElement(tok.tag)
        cur.appendChild(el)
        stack.push({ up: cur, a: null, s: '' })
        cur = el
        depth++
      }
    } else if (tok.k === T_OPEN) {
      if (inLink) {
        // a link or picture inside a link's text: only its text is kept
        stack.push({ up: null, a: null, s: '' })
      } else {
        flush()
        const a = anchor(doc, tok.url)
        cur.appendChild(a)
        stack.push({ up: cur, a, s: tok.url })
        cur = a
        inLink = true
      }
    } else {
      // T_EM_CLOSE or T_CLOSE
      const frame = stack.pop()
      if (!frame.up) {
        buf += frame.s
      } else {
        flush()
        if (frame.a) {
          if (frame.a.textContent.trim() === '') frame.a.appendChild(doc.createTextNode(frame.s))
          inLink = false
        } else {
          depth--
        }
        cur = frame.up
      }
    }
  }
  flush()
}

function renderList(doc, list, ctx) {
  const el = doc.createElement(list.ordered ? 'ol' : 'ul')
  if (list.ordered && list.start !== 1) el.setAttribute('start', String(list.start))
  for (const item of list.items) {
    const li = doc.createElement('li')
    const task = item.task
    if (task) {
      li.setAttribute('class', 'pf-md-task')
      const box = doc.createElement('input')
      box.setAttribute('type', 'checkbox')
      box.setAttribute('data-test', 'md-task')
      box.setAttribute('data-task', String(task.index))
      if (task.checked) box.setAttribute('checked', '')
      if (ctx.onToggle) box.addEventListener('change', () => ctx.onToggle(task.index, box.checked === true))
      else box.setAttribute('disabled', '')
      li.appendChild(box)
    }
    inline(doc, li, item.text)
    if (item.lists) for (const nested of item.lists) li.appendChild(renderList(doc, nested, ctx))
    el.appendChild(li)
  }
  return el
}

function renderBlocks(doc, parent, blocks, ctx) {
  for (const block of blocks) {
    let el
    if (block.t === 'p') {
      el = doc.createElement('p')
      inline(doc, el, block.text)
    } else if (block.t === 'h') {
      el = doc.createElement(HEADING_TAGS[Math.min(5, ctx.headingBase + block.level - 2)])
      inline(doc, el, block.text)
    } else if (block.t === 'code') {
      el = doc.createElement('pre')
      const code = doc.createElement('code')
      if (block.text !== '') code.appendChild(doc.createTextNode(block.text))
      el.appendChild(code)
    } else if (block.t === 'hr') {
      el = doc.createElement('hr')
    } else if (block.t === 'quote') {
      el = doc.createElement('blockquote')
      renderBlocks(doc, el, block.blocks, ctx)
    } else {
      el = renderList(doc, block, ctx)
    }
    parent.appendChild(el)
  }
}

/**
 * Markdown text to a DocumentFragment of plain DOM nodes. Put it in an element with the class `pf-md`
 * (src/css/markdown.css).
 *
 *   renderMarkdown(text, doc = document, { onToggle, headingBase = 3 } = {})
 *   renderMarkdown(text, { onToggle })        // the document may be left out
 *
 * Blocks: paragraphs (a blank line apart; a single line end is a line break); `#`, `##`, `###` headings (they
 * become h3, h4, h5, or start at `headingBase`); fenced code with three or more backticks or tildes (no
 * highlighting, an unclosed fence runs to the end); `-`, `*`, `+` and `1.` / `1)` lists with one level of nesting
 * (an item indented two or more columns further) and indented continuation lines; task items `- [ ]` and `- [x]`;
 * `>` block quotes (up to three deep); a rule from three or more `-`, `*` or `_`.
 * Inline: `**bold**` `__bold__` `*italic*` `_italic_` `~~struck~~`, inline code in backticks, `[text](address)`,
 * `![alt](address)` (shown as a link, never loaded), bare http:// and https:// addresses and `<address>`, and a
 * backslash before punctuation to keep it plain.
 * Not Markdown here, so shown as typed: raw HTML, entities such as `&amp;`, indented code, headings underlined
 * with `===`, tables, footnotes, reference links.
 *
 * Only http, https and mailto addresses become links (see safeUrl); any other link is shown as its source text,
 * and nothing inside the refused address is linked or formatted.
 *
 * Task boxes are disabled checkboxes numbered from 0 in text order (`data-task`). With `onToggle(index, checked)`
 * they are live and call it on change; the caller then stores `toggleTask(text, index)` and renders again.
 *
 * Never throws for any text. Without a document (no `doc`, no global `document`) it throws a TypeError.
 */
export function renderMarkdown(text, doc, options) {
  let dom = doc
  let opts = options
  if (dom && typeof dom.createElement !== 'function') {
    opts = dom
    dom = null
  }
  if (!dom && typeof document !== 'undefined') dom = document
  if (!dom) throw new TypeError('renderMarkdown needs a document')
  const root = dom.createDocumentFragment()
  if (typeof text !== 'string' || text === '') return root
  const base = opts && Number.isInteger(opts.headingBase) ? Math.min(6, Math.max(1, opts.headingBase)) : 3
  const ctx = { onToggle: opts && typeof opts.onToggle === 'function' ? opts.onToggle : null, headingBase: base }
  // U+0000 cannot be shown; like every Markdown reader, show the replacement character instead.
  const src = text.indexOf('\u0000') === -1 ? text : text.split('\u0000').join('\ufffd')
  renderBlocks(dom, root, parseBlocks(splitLines(src), 0, []), ctx)
  return root
}

/**
 * `text` with task box number `index` flipped (`[ ]` to `[x]`, `[x]` or `[X]` to `[ ]`), numbered exactly as
 * renderMarkdown numbers them. Nothing else in the text changes. An index that names no task returns `text` as is.
 */
export function toggleTask(text, index) {
  if (typeof text !== 'string' || !Number.isInteger(index) || index < 0) return text
  const tasks = []
  parseBlocks(splitLines(text), 0, tasks)
  const task = tasks[index]
  if (!task) return text
  return text.slice(0, task.at) + (task.checked ? ' ' : 'x') + text.slice(task.at + 1)
}

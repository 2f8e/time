// The static proof that the interface makes no markup from text (tests/unit/m8-safety.test.mjs has the reasons, and
// proves on planted faults that it sees them): a small reader of JavaScript, and `audit(files)`, which gives for each
// rule the places that break it. Every app runs it over its own pages (tests/skeleton/unit/app.test.mjs).

/**
 * A source text twice, each as long as the original: `plain` with comments blanked, `code` with comments and the
 * insides of strings, templates and regular expressions blanked. `ok` is false when the text ended inside one.
 */
export function lex(src) {
  const plain = src.split('')
  const code = src.split('')
  const n = src.length
  const stack = [] // open template literals: the brace depth at which `${` was entered
  const KEYWORDS = /(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof|yield|await)$/
  let depth = 0
  let i = 0
  let ok = true
  const blank = (arr, from, to) => {
    for (let k = from; k < to; k++) if (arr[k] !== '\n') arr[k] = ' '
  }
  const regexAllowed = () => {
    let k = i - 1
    while (k >= 0 && /\s/.test(src[k])) k--
    if (k < 0) return true
    if ('(,=:[!&|?{};+-*%<>~^'.includes(src[k])) return true
    return KEYWORDS.test(src.slice(Math.max(0, k - 12), k + 1))
  }
  const quoted = (q) => {
    const start = i++
    while (i < n && src[i] !== q) {
      if (src[i] === '\\') i++
      if (src[i] === '\n') ok = false
      i++
    }
    if (i >= n) ok = false
    blank(code, start + 1, i)
    i++
  }
  const template = () => {
    // i is just past the opening backtick, or past the `}` that ends an interpolation
    const start = i
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') i++
      else if (src[i] === '$' && src[i + 1] === '{') {
        blank(code, start, i)
        stack.push(depth)
        depth++
        i += 2
        return
      }
      i++
    }
    if (i >= n) ok = false
    blank(code, start, i)
    i++
  }
  while (i < n) {
    const c = src[i]
    const d = src[i + 1]
    if (c === '/' && d === '/') {
      const end = src.indexOf('\n', i)
      const to = end < 0 ? n : end
      blank(plain, i, to)
      blank(code, i, to)
      i = to
    } else if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2)
      const to = end < 0 ? n : end + 2
      if (end < 0) ok = false
      blank(plain, i, to)
      blank(code, i, to)
      i = to
    } else if (c === '/' && regexAllowed()) {
      const start = i++
      let inClass = false
      while (i < n && (src[i] !== '/' || inClass)) {
        if (src[i] === '\\') i++
        else if (src[i] === '[') inClass = true
        else if (src[i] === ']') inClass = false
        else if (src[i] === '\n') {
          ok = false
          break
        }
        i++
      }
      blank(code, start + 1, i)
      i++
    } else if (c === "'" || c === '"') {
      quoted(c)
    } else if (c === '`') {
      i++
      template()
    } else if (c === '{') {
      depth++
      i++
    } else if (c === '}') {
      depth--
      i++
      if (stack.length && stack[stack.length - 1] === depth) {
        stack.pop()
        template()
      }
    } else {
      i++
    }
  }
  if (stack.length || depth !== 0) ok = false
  return { plain: plain.join(''), code: code.join(''), ok }
}
export const source = (rel, src) => ({ rel, name: rel.slice(rel.lastIndexOf('/') + 1), src, ...lex(src) })

/** The pieces between the bracket at `open` and its partner, cut at the commas of that level: [[from, to], …]. */
function pieces(code, open) {
  const out = []
  let depth = 0
  let from = open + 1
  for (let k = open + 1; k < code.length; k++) {
    const c = code[k]
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) {
        out.push([from, k])
        return out
      }
      depth--
    } else if (c === ',' && depth === 0) {
      out.push([from, k])
      from = k + 1
    }
  }
  return out
}

export const N = {
  innerHTML: 'no source uses innerHTML',
  outerHTML: 'no source uses outerHTML',
  adjacent: 'no source uses insertAdjacentHTML',
  write: 'no source uses document.write',
  parse: 'no source parses HTML in any other way (DOMParser, createContextualFragment, setHTML)',
  eval: 'no source uses eval',
  fn: 'no source uses new Function',
  timerText: 'no source hands setTimeout or setInterval a string',
  timerFn: 'every setTimeout and setInterval is handed a function: an arrow function, or a function the file declares',
  load: 'no source loads code at run time (import(), importScripts, a worker)',
  srcdoc: 'no source names srcdoc, in code or in a string',
  jsUrl: 'no source spells a javascript:, vbscript: or data: address',
  rich: 'no source edits the page as rich text (execCommand, designMode, contentEditable)',
  create: 'elements are made by h() and icon() of dom.js alone (markdown.js, which also runs in Node, sheet.js, which draws a printed page, and the two entry screens aside), from tag names written in the source',
  tag: 'every h() call names its tag with a literal, and none is a script, frame, object, embed, link, style, meta, base, img or anchor',
  attrName: 'every setAttribute outside h() names its attribute with a literal',
  attrRisk: 'no setAttribute sets a handler, a style, an address, an id or a name',
  href: 'href is set in one place only: anchor() of markdown.js',
  keys: 'every h() and button() call writes its attribute names out: no computed name, nothing spread in, no style, src, href, action, name or for attribute, no class from a call',
  handler: 'every "on…" key of an h() or button() call holds a function: an arrow function, a function the file declares or makes, or a callback on the reviewed list',
  cssText: 'no source writes CSS as text (cssText, setProperty, style =, insertRule)',
  style: 'every inline style is a size, a position, a transform or a keyword, worked out from numbers',
  address: 'no source assigns an address (href, src, action), the blob of the "download the data" link on the boot error page aside',
  navigate: 'no source navigates the page or opens a window; write() of frame.js alone puts a place of the app, which begins with "#/", into the history',
  id: 'the element ids a source sets are four: pf-fm-why-<row> of the file menu, from the fixed list of its rows, pf-set-tab-<page> and pf-set-panel-<page> of Settings, from the fixed list of its pages, pf-opener-<count> of the layers, lent to the control that opened a popover, and pf-pick-<count>-<row> of the picker, which tie its list to its field: counts, nothing read from a record or typed by a person',
  regexp: 'no pattern is built from anything but literals (new RegExp)',
  dialog: 'no source opens a browser dialog (rule 6)',
  network: 'no source of the interface talks to a network',
}
// Names under an "on…" key that are parameters, not functions declared in the file: each was read and is a
// callback handed in by the caller. A new one fails the proof until it is read and added here.
const CALLBACKS = { 'keys.js': ['close'], 'popover.js': ['onPick'], 'settingspages.js': ['typed'] } // `typed` is a function of settingspages.js
const FORBIDDEN_TAGS = ['script', 'iframe', 'frame', 'object', 'embed', 'applet', 'link', 'style', 'meta', 'base', 'img', 'image', 'a', 'area', 'template', 'slot', 'portal', 'video', 'audio', 'source', 'track', 'math', 'svg']
const RISKY_ATTRS = ['style', 'src', 'srcset', 'srcdoc', 'href', 'action', 'formaction', 'data', 'xlink:href', 'background', 'poster', 'ping', 'id', 'name', 'for', 'form', 'is', 'http-equiv', 'content', 'integrity', 'nonce', 'slot', 'part', 'usemap', 'manifest', 'codebase', 'cite', 'download', 'contenteditable']

/** Every finding in `files`, by the name of the rule it breaks. `own`: the callbacks of an app's own files, read and found good, as CALLBACKS has them: { rule: ['file:line text', …] }. */
export function audit(files, own = {}) {
  const found = {}
  for (const key of Object.keys(N)) found[N[key]] = []
  const lineAt = (f, at) => {
    const n = f.src.slice(0, at).split('\n').length
    return f.rel + ':' + n + ' ' + f.src.split('\n')[n - 1].trim().slice(0, 100)
  }
  const hit = (name, f, at, note) => found[name].push(lineAt(f, at) + (note ? ' (' + note + ')' : ''))
  const scan = (name, re, view = 'code', skip = null) => {
    for (const f of files) {
      const g = new RegExp(re.source, 'g' + re.flags)
      for (let m = g.exec(f[view]); m; m = g.exec(f[view])) if (!skip || !skip(f, m)) hit(name, f, m.index)
    }
  }
  const declared = (f, id) => new RegExp('\\bfunction\\s+' + id + '\\s*\\(|\\b(?:const|let)\\s+' + id + '\\s*=\\s*(?:async\\s*)?(?:\\([^()]*\\)|[A-Za-z_$][\\w$]*)\\s*=>').test(f.code)
  const FN = /^(?:async\s+)?(?:\([^]*?\)|[A-Za-z_$][\w$]*)\s*=>|^(?:async\s+)?function\b/
  // a call that gives a function: touch('date'), where the file says `const touch = (field) => () => { … }`
  const made = (f, value) => {
    const call = /^([A-Za-z_$][\w$]*)\(/.exec(value)
    return !!call && new RegExp('\\b(?:const|let)\\s+' + call[1] + '\\s*=\\s*(?:\\([^()]*\\)|[A-Za-z_$][\\w$]*)\\s*=>\\s*(?:\\([^()]*\\)|[A-Za-z_$][\\w$]*)\\s*=>').test(f.code)
  }
  const isFunction = (f, value) => FN.test(value) || made(f, value) || (/^[A-Za-z_$][\w$]*$/.test(value) && (declared(f, value) || (own[f.name] || CALLBACKS[f.name] || []).includes(value)))

  // ---- HTML sinks and code from text: the words themselves, also inside a string (el['innerHTML']) ----
  scan(N.innerHTML, /innerHTML/i, 'plain')
  scan(N.outerHTML, /outerHTML/i, 'plain')
  scan(N.adjacent, /insertAdjacent(HTML|Element|Text)?/i, 'plain')
  scan(N.write, /\bdocument\s*\.\s*(write|writeln|open)\b|['"`]writeln?['"`]/, 'plain')
  scan(N.parse, /\b(createContextualFragment|parseFromString|setHTMLUnsafe|setHTML|parseHTMLUnsafe|DOMParser|createHTMLDocument|XSLTProcessor)\b/, 'plain')
  scan(N.eval, /\beval\b/, 'plain')
  scan(N.fn, /\bnew\s+Function\b|\bFunction\s*\(|['"`]constructor['"`]\s*\]\s*\(/, 'plain')
  scan(N.timerText, /\bset(Timeout|Interval)\s*\(\s*['"`]/, 'plain')
  for (const f of files) {
    const g = /\bset(?:Timeout|Interval)\s*\(/g
    for (let m = g.exec(f.code); m; m = g.exec(f.code)) {
      const first = pieces(f.code, m.index + m[0].length - 1)[0]
      if (!first || !isFunction(f, f.plain.slice(first[0], first[1]).trim())) hit(N.timerFn, f, m.index)
    }
  }
  scan(N.load, /\bimport\s*\(|\bimportScripts\b|\bnew\s+(Shared)?Worker\b|\bserviceWorker\b|\bWebAssembly\b/)
  scan(N.srcdoc, /srcdoc/i, 'plain')
  scan(N.jsUrl, /javascript:|vbscript:|['"`]data:/i, 'plain')
  scan(N.rich, /\bexecCommand\b|\bdesignMode\b|\bcontentEditable\s*=[^=]/)

  // ---- elements: tag names are written in the source ----
  for (const f of files) {
    const g = /\bcreateElement(NS)?\s*\(/g
    for (let m = g.exec(f.code); m; m = g.exec(f.code)) {
      const args = pieces(f.code, m.index + m[0].length - 1)
      const arg = f.plain.slice(args[args.length - 1][0], args[args.length - 1][1]).trim()
      const literal = /^'[a-z0-9]+'$/.test(arg) && !FORBIDDEN_TAGS.filter((tag) => !(tag === 'a' && f.name === 'markdown.js') && !(tag === 'a' && f.name === 'main.js') && !((tag === 'svg' || tag === 'path') && f.name === 'dom.js') && !(tag === 'svg' && f.rel === 'src/shell/sheet.js')).includes(arg.slice(1, -1))
      const known =
        ((f.name === 'dom.js' || f.name === 'workbench.js') && arg === 'tag') || // h(tag, …): see the next rule
        (f.name === 'markdown.js' && ["list.ordered ? 'ol' : 'ul'", 'tok.tag', 'HEADING_TAGS[Math.min(5, ctx.headingBase + block.level - 2)]'].includes(arg))
      if (!(f.rel === 'src/shell/sheet.js' || ['dom.js', 'markdown.js', 'main.js', 'workbench.js'].includes(f.name)) || (!literal && !known)) hit(N.create, f, m.index)
    }
    const call = /(?<![\w$.])h\(/g
    for (let m = call.exec(f.plain); m; m = call.exec(f.plain)) {
      if (/\bfunction\s+$/.test(f.plain.slice(Math.max(0, m.index - 12), m.index))) continue // its own declaration
      const tag = /^h\(\s*'([a-z][a-z0-9]*)'\s*[,)]/.exec(f.plain.slice(m.index, m.index + 80))
      if (!tag || FORBIDDEN_TAGS.includes(tag[1])) hit(N.tag, f, m.index)
    }
  }

  // ---- attributes set one by one: names are literals, and none is a handler, a style, an address or an id ----
  for (const f of files) {
    const g = /\b(?:setAttribute(?:NS|Node)?|toggleAttribute)\s*\(/g
    for (let m = g.exec(f.code); m; m = g.exec(f.code)) {
      const args = pieces(f.code, m.index + m[0].length - 1)
      const arg = f.plain.slice(args[0][0], args[0][1]).trim()
      if ((f.name === 'dom.js' && arg === "key === 'test' ? 'data-test' : key === 'id' ? 'data-id' : key") || (f.name === 'workbench.js' && arg === "k === 'test' ? 'data-test' : k === 'id' ? 'data-id' : k")) continue // h() itself
      const lit = /^'([a-zA-Z][a-zA-Z0-9:-]*)'$/.exec(arg)
      if (!lit || /setAttribute(NS|Node)/.test(m[0])) hit(N.attrName, f, m.index)
      else if (/^on/i.test(lit[1]) || RISKY_ATTRS.filter((name) => name !== 'href').includes(lit[1].toLowerCase())) hit(N.attrRisk, f, m.index)
      else if (lit[1] === 'href' && !(f.name === 'markdown.js' && /function anchor\([^)]*\) \{\n(?:(?!\n\}\n)[^])*$/.test(f.plain.slice(0, m.index)))) hit(N.href, f, m.index)
    }
  }
  scan(N.attrName, /\b(setNamedItem|createAttribute)\b/)

  // ---- attributes given to h() and button(): the names are the keys of an object written out at the call ----
  for (const f of files) {
    const ownButton = f.name !== 'dom.js' && /\bfunction\s+button\s*\(/.test(f.code)
    const ownH = f.name !== 'dom.js' && /\bfunction\s+h\s*\(/.test(f.code) // an h() without listeners (workbench.js)
    const call = /(?<![\w$.])(h|button)\(/g
    for (let m = call.exec(f.code); m; m = call.exec(f.code)) {
      if (/\bfunction\s+$/.test(f.code.slice(Math.max(0, m.index - 12), m.index))) continue
      if (m[1] === 'button' && ownButton) continue
      const arg = pieces(f.code, m.index + m[0].length - 1)[1]
      const text = arg ? f.plain.slice(arg[0], arg[1]).trim() : ''
      if (text === '' || text === 'null') continue
      if (!text.startsWith('{')) {
        hit(N.keys, f, m.index, 'attributes not written out: ' + text.slice(0, 40))
        continue
      }
      for (const [a, b] of pieces(f.code, f.code.indexOf('{', arg[0]))) {
        const part = f.plain.slice(a, b).trim()
        if (part === '') continue
        if (part.startsWith('...')) {
          if (!(f.name === 'dom.js' && part === '...attrs')) hit(N.keys, f, a, 'spread into attributes') // button(): its callers are read here
          continue
        }
        const colon = f.code.slice(a, b).indexOf(':')
        const key = (colon < 0 ? part : f.plain.slice(a, a + colon).trim()).replace(/^(['"])(.*)\1$/, '$2')
        const value = colon < 0 ? key : f.plain.slice(a + colon + 1, b).trim()
        if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(key)) hit(N.keys, f, a, part.startsWith('[') ? 'computed attribute name' : 'attribute name ' + key.slice(0, 30))
        else if (RISKY_ATTRS.filter((name) => name !== 'id').includes(key.toLowerCase())) hit(N.keys, f, a, 'attribute ' + key)
        else if (key === 'class' && /[\w$\])]\s*\(/.test(f.code.slice(a + colon + 1, b))) hit(N.keys, f, a, 'class from a call')
        else if (/^on/i.test(key) && (ownH || !/^on[a-z]+$/.test(key) || !isFunction(f, value))) hit(N.handler, f, a, key + ': ' + value.slice(0, 40))
      }
    }
  }

  // ---- styles, addresses, ids, patterns ----
  scan(N.cssText, /\bcssText\b|\bsetProperty\s*\(|\.style\s*=[^=]|\bCSSStyleSheet\b|\binsertRule\b|\badoptedStyleSheets\b|\.style\s*\[/, 'code', (f, m) => {
    // A colour under a name of the interface: tint() of dom.js takes '#rrggbb' or the number of a drawing colour, and
    // makes nothing of anything else. Both its lines have to stand as they are.
    return f.rel === 'src/shell/dom.js' && f.plain.slice(0, m.index).endsWith("/^#[0-9a-f]{6}$/.test(colour) ? colour : ''\n  el.style.") && f.plain.slice(m.index).startsWith("setProperty('--pf-' + name, value)\n")
  })
  for (const f of files) {
    const g = /\.style\.([A-Za-z]+)\s*=([^=][^\n]*)/g
    for (let m = g.exec(f.plain); m; m = g.exec(f.plain)) {
      const value = m[2]
      const strings = value.match(/'[^']*'/g) || []
      const fromNumbers = strings.every((s) => /^'[a-zA-Z0-9(),.% -]*'$/.test(s)) && !/`|store\b|\.value\(|textContent|\.(name|title|text|desc|color)\b/.test(value)
      // (gridTemplateRows, gridTemplateColumns, gridRowStart: the rows of swimlanes, lists.js. The canvas is told how many
      // lanes and lists there are, a lane header and a cell which row is theirs: counts and nothing else.)
      if (!fromNumbers || !['height', 'width', 'top', 'left', 'borderBottomWidth', 'maxHeight', 'transform', 'marginTop', 'overflow', 'display', 'visibility', 'gridTemplateRows', 'gridTemplateColumns', 'gridRowStart'].includes(m[1])) hit(N.style, f, m.index)
    }
  }
  scan(N.address, /\.\s*(href|src|srcset|action|formAction|data|poster|background|codeBase)\s*=[^=]/, 'code', (f, m) => f.rel === 'src/app/main.js' && f.plain.slice(m.index - 4).startsWith('link.href = URL.createObjectURL(new Blob('))
  scan(N.navigate, /\bwindow\s*\.\s*open\b|\blocation\s*\.\s*(assign|replace)\b|\blocation\s*(\.\s*(href|hash|search|pathname))?\s*=[^=]|\bhistory\s*(\.\s*(push|replace)State\b|\[)/, 'code', (f, m) => {
    // Back leads through the pages of the app. The address is '#/' and a place that placeOf() of places.js has read, so
    // it can only ever be one inside this page. The two calls stand in write(), under the line that says so.
    const before = f.plain.slice(0, m.index)
    return f.name === 'frame.js' && /\n      const to = path === undefined \? undefined : '#\/' \+ path [^\n]*\n      if \(how === 'after'\) window\.(history\.pushState\(\{ pf: deep \}, '', to\)\n      else window\.)?$/.test(before)
  })
  scan(N.id, /\.\s*(id|htmlFor)\s*=[^=]/, 'code', (f, m) => {
    const line = f.plain.slice(f.plain.lastIndexOf('\n', m.index) + 1, f.plain.indexOf('\n', m.index)).trim()
    // A popover is named by reference to the control that opened it (aria-labelledby), and a reference needs an id.
    // This one line lends it: fixed words and a count, never anything read from a record or typed by a person; a
    // control that has an id keeps it (the line stands under `if (!anchor.id)`), and a lent id goes when the
    // popover closes.
    if (f.name === 'popover.js' && line === "anchor.id = 'pf-opener-' + ++openers") return /\bif \(!anchor\.id\) \{\s*$/.test(f.plain.slice(0, f.plain.lastIndexOf('\n', m.index)))
    // The list of the picker and its rows (aria-controls, aria-activedescendant): fixed words, a count and a row number.
    if (f.name === 'picker.js' && (line === 'list.id = base' || line === "node.id = base + '-' + i")) return f.plain.includes("\nlet count = 0 ") && f.plain.includes("\n  const base = 'pf-pick-' + ++count\n")
    if (f.name === 'settings.js' && (line === "el.id = 'pf-set-tab-' + tab.id" || line === "panel.id = 'pf-set-panel-' + tab.id")) return true
    return (f.name === 'filemenu.js' && line === "desc.id = 'pf-fm-why-' + row.id") || (f.name === 'boards.js' && line === 'edit.id = row.id') // the second is a field of the editor object, not of an element
  })
  scan(N.regexp, /\bnew\s+RegExp\s*\((?!\s*['"])/, 'plain')
  for (const f of files) {
    const g = /\bnew\s+RegExp\s*\(/g
    for (let m = g.exec(f.code); m; m = g.exec(f.code)) {
      const first = pieces(f.code, m.index + m[0].length - 1)[0]
      if (/[A-Za-z_$]/.test(f.code.slice(first[0], first[1]))) hit(N.regexp, f, m.index, 'a name in the pattern') // in the code view a literal is quotes and blanks
    }
  }
  scan(N.dialog, /(?<![\w$.])(alert|confirm|prompt)\s*\(|\bwindow\s*\.\s*(alert|confirm|prompt)\b/)
  scan(N.network, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|BroadcastChannel)\b/)
  return found
}

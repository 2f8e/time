// Text out of the data where the app's own words stand around it: a name in a tooltip, in a toast, in a note
// (docs/PARTS.md, rule 13: one of the shared modules). Such a text can be long, and it can hold a mark that turns the
// direction of writing (U+202E, "right-to-left override", and its kin). Left open, the mark turns what stands after
// the text too: the comma, the next name, the closing quote, the rest of the sentence. What is said here is said
// once: every module cuts, closes and quotes a text of the data with these.
//
// Pure functions: no store, no page. They run in Node as they run in the browser.

/**
 * The beginning of `text` that is `max` units long at most, and ends between two characters as a reader sees them:
 * never through half a character, and never through an emoji that joiners hold together (cut after its first part,
 * a family of four would be named as a man). → `text` itself when it is no longer than that. Where one such
 * character alone is longer than `max`, or the engine has no segmenter, the cut is by code point.
 */
export function cut(text, max) {
  if (text.length <= max) return text
  let end = 0
  try {
    for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
      if (part.index + part.segment.length > max) break
      end = part.index + part.segment.length
    }
  } catch (err) {
    end = 0 // no segmenter here: by code point, below
  }
  return end ? text.slice(0, end) : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
}

/** `text` in at most `max` characters, the mark that it was cut among them (see `cut`). */
export function clip(text, max) {
  return text.length <= max ? text : cut(text, max - 1) + '…'
}

/**
 * The marks that close what `text` opened and left open of the marks that turn the direction of writing. → '' for
 * a text that leaves nothing open.
 */
export function shut(text) {
  if (!/[\u202a-\u202e\u2066-\u2068]/.test(text)) return ''
  const open = [] // the closing mark each open one needs, innermost last
  for (const ch of text) {
    const c = ch.charCodeAt(0)
    if (c === 0x202c) {
      if (open[open.length - 1] === '\u202c') open.pop() // ends an embedding or an override, never an isolate
    } else if (c === 0x2069) {
      const at = open.lastIndexOf('\u2069') // ends the last isolate, and what was opened inside it
      if (at >= 0) open.length = at
    } else if (c >= 0x202a && c <= 0x202e) open.push('\u202c')
    else if (c >= 0x2066 && c <= 0x2068) open.push('\u2069')
  }
  return open.reverse().join('')
}

/** A text where other words follow it (a tooltip that lists names, a sentence): what it opened is closed behind it. */
export function closed(text) {
  return text + shut(text)
}

/**
 * A name, or a typed text, as a sentence quotes it: on one line, cut where it gets longer than `max`, in curly
 * quotes that stand where they are written, whatever the name holds.
 */
export function quoted(name, max = 40) {
  const said = clip(String(name).replace(/\s+/g, ' ').trim(), max)
  return '“' + closed(said) + '”'
}

/**
 * Names as a sentence lists them, each in quotes: one, "one and two", "one, two and three"; of more than three, two
 * and how many others. A name is said with `max` characters at most.
 */
export function listed(names, max = 20) {
  const all = names.map((name) => quoted(name, max))
  if (all.length > 3) return all[0] + ', ' + all[1] + ' and ' + (all.length - 2) + ' others'
  return all.length < 2 ? all.join('') : all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1]
}

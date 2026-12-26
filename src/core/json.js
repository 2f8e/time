// Small shared helpers. No imports.

/** Code-unit string comparison: -1, 0 or 1. */
export function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Canonical JSON: object keys sorted by code unit, recursively. undefined and null both give 'null'. */
export function stableStringify(v) {
  if (v === undefined || v === null) return 'null'
  if (typeof v !== 'object') {
    const s = JSON.stringify(v)
    return s === undefined ? 'null' : s
  }
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']'
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}'
}

/** Value equality for field values. null and undefined are equal. */
export function sameValue(a, b) {
  if (a === b) return true
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true
  if (typeof a !== 'object' && typeof b !== 'object') return false
  return stableStringify(a) === stableStringify(b)
}

/** F4: make JSON text safe inside a script element. */
export function escapeForScript(json) {
  return json.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

/** Deep copy of plain JSON, frozen all the way down. */
export function freezeDeep(v) {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return Object.freeze(v.map(freezeDeep))
  const out = {}
  for (const k of Object.keys(v)) {
    if (v[k] === undefined) continue
    // a key named __proto__ is data like any other (R1): assigned, it would become the prototype of the copy instead
    if (k === '__proto__') Object.defineProperty(out, k, { value: freezeDeep(v[k]), enumerable: true, writable: true, configurable: true })
    else out[k] = freezeDeep(v[k])
  }
  return Object.freeze(out)
}

/** K6: small synchronous hash (cyrb53) as 14 hex digits. Not a security feature. */
export function hashText(s) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return n.toString(16).padStart(14, '0')
}

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

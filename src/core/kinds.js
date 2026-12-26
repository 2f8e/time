// The kinds of field a record type can have, as a part of the app writes them down (src/parts). What each kind
// accepts is in registry.js. A module of its own, because the registry imports the parts and the parts need these.

export const PALETTE = Object.freeze(['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'teal', 'pink', 'gray'])

export const str = (max) => ({ kind: 'string', max })
export const text = { kind: 'text' }
export const bool = { kind: 'bool' }
export const int = { kind: 'int' }
export const number = { kind: 'number' }
export const date = { kind: 'date' }
export const instant = { kind: 'instant' }
export const json = { kind: 'json' }
export const color = { kind: 'enum', values: PALETTE, default: 'gray' }
export const ref = (of, required) => ({ kind: 'ref', of, required: !!required })
export const set = (of) => ({ kind: 'set', of })
export const oneOf = (values, usual) => ({ kind: 'enum', values, default: usual })
/** A whole number that only grows: of two copies the larger one wins. */
export const counter = { kind: 'int', rule: 'max' }

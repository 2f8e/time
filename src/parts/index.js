// What this app is made of. The order counts: it is the order of the record types in a file (F9). The board's come
// first, because Planfile writes them first and puts the types it does not know after them.
import { BOARD } from './board.js'
import { TIME } from './time.js'

export const PARTS = Object.freeze([{ ...BOARD, counted: [] }, TIME]) // here a person counts by entries, not by cards

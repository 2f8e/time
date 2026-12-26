// Remembered file handles (rule P1): `{ get(key), put(key, handle), delete(key) }`, every call a promise.
// The real store is the IndexedDB database `planfile-handles`. Spec 10.1 allows one test seam: when
// `window.__planfileTest.handleStore` exists at boot it is used instead, because a fake handle cannot be stored
// in IndexedDB.
import { APP } from '../parts/app.js'
import { openStore } from './idb.js'

const DB_NAME = APP.family + '-handles'
const STORE_NAME = 'handles'
const SEPARATOR = '\u001f'

/** P1: the key a handle is remembered under: `<docId>\u001f<file name>`. A workspace without a docId is `null`. */
export function handleKey(docId, fileName) {
  return String(docId === undefined ? null : docId) + SEPARATOR + String(fileName)
}

/** Wrap a seam whose methods may answer directly or with a promise, and may throw. */
function fromSeam(seam) {
  const call = (name, args) =>
    new Promise((resolve) => {
      resolve(typeof seam[name] === 'function' ? seam[name](...args) : undefined)
    })
  return {
    get: (key) => call('get', [key]),
    put: (key, handle) => call('put', [key, handle]),
    delete: (key) => call('delete', [key]),
  }
}

export function createHandleStore() {
  const test = window.__planfileTest
  if (test && test.handleStore) return fromSeam(test.handleStore)
  const db = openStore(DB_NAME, STORE_NAME)
  return {
    get: (key) => db.get(key),
    put: (key, handle) => db.put(key, handle),
    delete: (key) => db.delete(key),
  }
}

// Tiny promise wrappers over IndexedDB: one database holding one object store with out-of-line keys.
// Rule K5: browser storage is best effort. Every call returns a promise that settles: it rejects when IndexedDB
// is missing, blocked, slow or refuses the value, and callers treat a rejection as "storage unavailable".

const OPEN_TIMEOUT_MS = 4000

function unavailable(what) {
  return new Error('IndexedDB ' + what)
}

/** Open (creating when needed) the database `dbName` with the single object store `storeName`. */
function openDatabase(dbName, storeName) {
  return new Promise((resolve, reject) => {
    let request
    try {
      request = indexedDB.open(dbName, 1)
    } catch (err) {
      reject(err)
      return
    }
    let settled = false
    const timer = setTimeout(() => fail(unavailable('did not open ' + dbName + ' in time')), OPEN_TIMEOUT_MS)
    function fail(err) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err || unavailable('failed to open ' + dbName))
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
    }
    request.onblocked = () => fail(unavailable('is blocked by another page'))
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        db.close()
        return
      }
      settled = true
      clearTimeout(timer)
      resolve(db)
    }
  })
}

/**
 * A key-value view of one object store: `{ get(key), put(key, value), delete(key), getAll(), keys() }`.
 * The database is opened on first use and opened again after a failure or a close.
 */
export function openStore(dbName, storeName) {
  let opening = null

  function database() {
    if (opening === null) {
      const attempt = openDatabase(dbName, storeName).then((db) => {
        const forget = () => {
          if (opening === attempt) opening = null
        }
        db.onclose = forget
        db.onversionchange = () => {
          db.close()
          forget()
        }
        return db
      })
      attempt.catch(() => {
        if (opening === attempt) opening = null
      })
      opening = attempt
    }
    return opening
  }

  /** One transaction with one request; resolves with the request's result once the transaction has completed. */
  function run(mode, ask) {
    return database().then(
      (db) =>
        new Promise((resolve, reject) => {
          let request = null
          try {
            const tx = db.transaction(storeName, mode)
            // a request that threw (a value that cannot be cloned) leaves an empty transaction that still completes
            tx.oncomplete = () => (request === null ? reject(unavailable('made no request')) : resolve(request.result))
            tx.onabort = () => reject(tx.error || unavailable('aborted a transaction'))
            tx.onerror = () => reject(tx.error || unavailable('failed a transaction'))
            request = ask(tx.objectStore(storeName))
          } catch (err) {
            reject(err) // first to settle wins: the caller sees the real cause
          }
        }),
    )
  }

  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    put: (key, value) => run('readwrite', (s) => s.put(value, key)),
    delete: (key) => run('readwrite', (s) => s.delete(key)),
    getAll: () => run('readonly', (s) => s.getAll()),
    keys: () => run('readonly', (s) => s.getAllKeys()),
  }
}

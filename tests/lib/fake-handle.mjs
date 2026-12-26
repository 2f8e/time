// A fake file handle with the shape of spec 10.1, for injecting failures and permission answers.
//
// FAKE_HANDLE_SOURCE is JavaScript that, evaluated in a page, defines
// window.__makeFakeHandle(name, text, opts). tests/lib/browser.mjs installs it as __t.fake.
// makeFakeHandle is the same source evaluated in Node, for unit tests.
//
// The handle:
//   name, kind ('file')
//   getFile()            → { name, lastModified, size, text() }: a snapshot; size is the UTF-8 byte length
//   createWritable()     → { write(data), close(), abort() }: data is a string, a Blob or bytes.
//                          close() replaces the text in one step; abort() discards. Each writable has
//                          its own buffer, so with two open at once the last close wins.
//   queryPermission({ mode })   requestPermission({ mode })   isSameEntry(other)
// Test controls:
//   .text           current content. Setting it is an outside write: lastModified moves on.
//   .lastModified   read-only; strictly increases on every content change (also under a frozen clock)
//   .writes         number of successful close() calls
//   .fail           null, or one of the following. It stays in force until set back to null.
//                     'getFile'  getFile() rejects (NotFoundError)
//                     'write'    write() rejects (QuotaExceededError); that writable is then dead
//                     'close'    close() rejects (NoModificationAllowedError); .text is unchanged
//                     any other string, e.g. 'NotAllowedError' or 'SecurityError':
//                                createWritable() rejects with a DOMException of that name
//   .permission     'granted' | 'prompt' | 'denied': what queryPermission() answers. While it is not
//                   'granted', createWritable() rejects with NotAllowedError, as a real handle does.
//                   Reading is not affected: getFile() works whatever .permission says.
//   .readPermission null (the default: reads always work, like a handle fresh from the open picker)
//                   or 'granted' | 'prompt' | 'denied' to model reads strictly: while it is set and
//                   not 'granted', getFile() rejects with NotAllowedError. Set it to 'prompt' together
//                   with .permission to model a handle restored from IndexedDB in a new browser
//                   session. Only a query or request with { mode: 'read' } concerns this state.
//   .onRequest      (descriptor) => state. requestPermission() calls it, stores the answer as the new
//                   .permission and returns it; a granted answer also lifts .readPermission.
//                   Default: () => 'granted'. It may throw.
//   .calls          { getFile, createWritable, write, close, abort, queryPermission, requestPermission }:
//                   how often each was called, failures included
// opts: { fail, permission, readPermission, onRequest, lastModified } set the initial values.
//
// Every injected failure is a DOMException whose .name is the one given above.

function installFakeHandle(window) {
  'use strict'
  const OPERATION_ERRORS = {
    getFile: 'NotFoundError',
    write: 'QuotaExceededError',
    close: 'NoModificationAllowedError',
  }
  const fault = (name, message) => new DOMException('fake handle: ' + message, name)
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const chunkText = async (data) => {
    if (typeof data === 'string') return data
    if (data && typeof data.text === 'function' && typeof data.size === 'number') return data.text() // Blob
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return decoder.decode(data)
    if (data && data.type === 'write' && data.position === undefined) return chunkText(data.data)
    throw new TypeError('fake handle: write() takes a string, a Blob or bytes')
  }

  window.__makeFakeHandle = function makeFakeHandle(name, text, opts) {
    opts = opts || {}
    let content = text === undefined || text === null ? '' : String(text)
    let size = -1
    let modified = typeof opts.lastModified === 'number' ? opts.lastModified : Date.now()
    const replace = (next) => {
      content = next
      size = -1
      modified = Math.max(Date.now(), modified + 1)
    }
    const readState = () => (handle.readPermission === null ? 'granted' : handle.readPermission)

    const handle = {
      kind: 'file',
      name: String(name),
      writes: 0,
      fail: opts.fail || null,
      permission: opts.permission || 'granted',
      readPermission: opts.readPermission || null,
      onRequest: opts.onRequest || (() => 'granted'),
      calls: { getFile: 0, createWritable: 0, write: 0, close: 0, abort: 0, queryPermission: 0, requestPermission: 0 },

      get text() {
        return content
      },
      set text(next) {
        replace(String(next))
      },
      get lastModified() {
        return modified
      },

      async getFile() {
        handle.calls.getFile++
        if (handle.fail === 'getFile') throw fault(OPERATION_ERRORS.getFile, 'getFile() was told to fail')
        if (readState() !== 'granted') throw fault('NotAllowedError', 'read permission is ' + readState())
        const snapshot = content
        if (size === -1) size = encoder.encode(content).length
        return { name: handle.name, lastModified: modified, size, text: async () => snapshot }
      },

      async createWritable(options) {
        handle.calls.createWritable++
        if (options && options.keepExistingData) {
          throw new TypeError('fake handle: keepExistingData is not supported (rule S4 forbids it)')
        }
        if (handle.fail && !(handle.fail in OPERATION_ERRORS)) {
          throw fault(handle.fail, 'createWritable() was told to fail')
        }
        if (handle.permission !== 'granted') {
          throw fault('NotAllowedError', 'readwrite permission is ' + handle.permission)
        }
        let state = 'open' // open | closed | aborted | errored
        let parts = []
        let tail = Promise.resolve()
        // Operations on one writable run in call order even when the caller does not await them.
        const queue = (step) => {
          const result = tail.then(step)
          tail = result.catch(() => {})
          return result
        }
        const spent = () => new TypeError('fake handle: the writable is ' + state)
        return {
          write(data) {
            return queue(async () => {
              handle.calls.write++
              if (state !== 'open') throw spent()
              try {
                if (handle.fail === 'write') throw fault(OPERATION_ERRORS.write, 'write() was told to fail')
                parts.push(await chunkText(data))
              } catch (err) {
                state = 'errored'
                parts = []
                throw err
              }
            })
          },
          close() {
            return queue(async () => {
              handle.calls.close++
              if (state !== 'open') throw spent()
              if (handle.fail === 'close') {
                state = 'errored'
                parts = []
                throw fault(OPERATION_ERRORS.close, 'close() was told to fail')
              }
              state = 'closed'
              replace(parts.join(''))
              parts = []
              handle.writes++
            })
          },
          abort() {
            return queue(async () => {
              handle.calls.abort++
              if (state === 'open') state = 'aborted'
              parts = []
            })
          },
        }
      },

      async queryPermission(descriptor) {
        handle.calls.queryPermission++
        return descriptor && descriptor.mode === 'read' ? readState() : handle.permission
      },

      async requestPermission(descriptor) {
        handle.calls.requestPermission++
        const answer = await handle.onRequest(descriptor)
        if (descriptor && descriptor.mode === 'read') {
          if (handle.readPermission !== null) handle.readPermission = answer
        } else {
          handle.permission = answer
          if (answer === 'granted') handle.readPermission = null
        }
        return answer
      },

      async isSameEntry(other) {
        return other === handle
      },
    }
    return handle
  }
}

/** JavaScript text that defines window.__makeFakeHandle when evaluated in a page. */
export const FAKE_HANDLE_SOURCE = '(' + installFakeHandle.toString() + ')(window)'

const holder = {}
new Function('window', FAKE_HANDLE_SOURCE)(holder)

/** The same fake handle in Node: makeFakeHandle(name, text, opts). */
export function makeFakeHandle(name, text, opts) {
  return holder.__makeFakeHandle(name, text, opts)
}

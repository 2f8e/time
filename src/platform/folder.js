// A folder on this computer that an app fills with files, such as receipts (docs/API.md, "A folder"). The person chooses
// where; in it the app has a folder of its own, by the name it asked for, and writes only there.
//
//   Nothing is ever overwritten and nothing is deleted: a name that is taken gets a number, and the same file twice is one.
//   A workspace holds the paths, never the place: another computer has its folder somewhere else, or none.
//   What stands in a path is not to be trusted: a workspace may come from anybody. It never leads out of the folder.
//
// state   'unsupported' this browser cannot do it, 'none' nobody has chosen one, 'prompt' the browser wants a click before
//         it lets the page in again, 'ready', or 'lost' it is not there now (a drive that is not connected)
import { PlanfileError } from '../core/errors.js'
import { codeOf, isPermissionError } from './access.js'
import { openInTab, startDownload } from './download.js'
import { handleKey } from './handles.js'

const DEEP = 6 // folders within each other that list() looks into
const MOST = 20000 // files it names
const LONGEST = 120 // characters of a name: Windows counts the whole path, and somebody's folders come before it
const SKIP = /^\.|\.crswap$|^(thumbs\.db|desktop\.ini)$/i // what systems and browsers leave behind
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i // no file can have these names on Windows
const missing = (err) => codeOf(err) === 'NotFoundError' || codeOf(err) === 'TypeMismatchError'
const refuse = (code, message, info) => new PlanfileError(code, message, info)

/** A name that every system takes. */
export function safeName(text) {
  const all = String(text).normalize('NFC').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
  const m = /^(.*?)(\.[a-z0-9]{1,8})?$/i.exec(all)
  const cut = Array.from(m[1]).slice(0, LONGEST).join('').replace(/^[. ]+|[. ]+$/g, '') || 'file'
  const name = cut + (m[2] || '')
  return RESERVED.test(name) ? '_' + name : name
}
/** The names in a path, or null when it is none that save() gives. */
export function partsOf(path) {
  const parts = typeof path === 'string' ? path.split('/') : []
  return parts.length > 0 && parts.length <= DEEP + 1 && parts.every((one) => one !== '' && one !== '.' && one !== '..' && !/[\\\u0000]/.test(one)) ? parts : null
}
async function sameBytes(a, b) {
  if (a.size !== b.size) return false
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((one) => new Uint8Array(one))
  return x.every((byte, i) => byte === y[i])
}

/**
 * `docId()`: of the workspace, or null. `handles`: the store of handles.js. `near()`: the handle of the linked file, or null:
 * the picker opens beside it. → folder(name): always the same one for a name; `settle(event)`: the workspace has changed.
 */
export function createFolders({ docId, handles, near }) {
  const made = new Map()
  const folder = (name) => {
    if (!made.has(name)) made.set(name, createFolder(name, { docId, handles, near }))
    return made.get(name).folder
  }
  return { folder, settle: (event) => made.forEach((one) => one.settle(event)) }
}

function createFolder(name, { docId, handles, near }) {
  const able = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
  const listeners = new Set()
  let state = able ? 'none' : 'unsupported'
  let picked = null // what the person chose
  let kept = null // the key it is remembered under
  let queue = Promise.resolve()

  function turn(next) {
    if (state === next) return
    state = next
    for (const listener of Array.from(listeners)) listener(state)
  }
  /** Remember it for this workspace. One that was never saved has no id yet: it is remembered once it has. */
  function remember() {
    const id = docId()
    if (picked === null || id === null || id === undefined) return
    const key = handleKey(id, 'folder:' + name)
    if (key === kept) return
    kept = key
    handles.put(key, picked).catch(() => {}) // K5: then it is asked for again the next time
  }
  async function look() {
    const id = docId()
    if (!able || id === null || id === undefined) return
    const key = handleKey(id, 'folder:' + name)
    const found = await handles.get(key).catch(() => null)
    if (!found || found.kind !== 'directory' || picked !== null) return
    ;[picked, kept] = [found, key]
    turn((await allowed()) ? 'ready' : 'prompt')
  }
  const allowed = async () => typeof picked.queryPermission !== 'function' || (await picked.queryPermission({ mode: 'readwrite' })) === 'granted'
  let started = look()

  /** The app's own folder. Somebody who chose that one itself, on another computer perhaps, meant it. */
  const own = (create) => (picked.name.toLowerCase() === name.toLowerCase() ? Promise.resolve(picked) : picked.getDirectoryHandle(name, { create }))
  /** Do it with the folder, and take what goes wrong for what it says about the folder. */
  async function within(create, task) {
    await started
    if (picked === null) throw refuse('E_STATE', 'no folder is chosen')
    if (!(await allowed())) {
      turn('prompt')
      throw refuse('E_STATE', 'the browser asks for a click before it lets this page into the folder')
    }
    let root
    try {
      await picked.keys().next() // a folder that is gone says so here
      root = await own(create)
    } catch (err) {
      if (isPermissionError(err)) turn('prompt')
      else if (missing(err) && !create && (await picked.keys().next().then(() => true, () => false))) return task(null) // it is only empty yet
      else turn('lost')
      throw err
    }
    turn('ready')
    return task(root)
  }
  const downTo = async (root, parts, create) => {
    let at = root
    for (const part of parts) at = await at.getDirectoryHandle(part, { create })
    return at
  }
  const there = (dir, file) => dir.getFileHandle(file).then((handle) => handle.getFile(), (err) => {
    if (codeOf(err) === 'NotFoundError') return null
    if (codeOf(err) === 'TypeMismatchError') return false // a folder has that name
    throw err
  })

  async function write(root, dirs, file, blob) {
    const dir = await downTo(root, dirs, true)
    const [, base, ending] = /^(.*?)(\.[a-z0-9]{1,8})?$/i.exec(file)
    for (let n = 1; ; n++) {
      const free = n === 1 ? file : base + ' ' + n + (ending || '')
      const old = await there(dir, free)
      if (old && (await sameBytes(old, blob))) return [...dirs, free].join('/')
      if (old !== null) continue
      const handle = await dir.getFileHandle(free, { create: true })
      let writable = null
      try {
        writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()
        if ((await handle.getFile()).size !== blob.size) throw refuse('E_STATE', 'the file did not arrive whole')
      } catch (err) {
        if (writable) await writable.abort().catch(() => {})
        const left = await handle.getFile().catch(() => null)
        if (left && left.size === 0) await dir.removeEntry(free).catch(() => {}) // the empty one that was made a moment ago
        throw err
      }
      return [...dirs, free].join('/')
    }
  }
  async function* walk(dir, before, deep) {
    for await (const [one, handle] of dir.entries()) {
      if (SKIP.test(one)) continue
      if (handle.kind === 'file') yield { path: before + one, handle }
      else if (deep > 0) yield* walk(handle, before + one + '/', deep - 1)
    }
  }

  const folder = {
    get state() {
      return state
    },
    /** What the person chose is called. A page never learns more of where it is. */
    get place() {
      return picked === null ? null : picked.name
    },
    /** Settles once it is known whether there is a remembered one. */
    ready: () => started.then(() => state),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Ask which folder. It needs a click. → whether one was chosen */
    async choose() {
      if (!able) throw refuse('E_STATE', 'this browser cannot write into a folder')
      const beside = near()
      const ask = (opts) => window.showDirectoryPicker({ mode: 'readwrite', ...opts })
      let dir
      try {
        dir = await ask(beside ? { startIn: beside } : {}).catch((err) => {
          if (beside && err instanceof TypeError) return ask({})
          throw err
        })
      } catch (err) {
        if (codeOf(err) === 'AbortError') return false
        throw err
      }
      await started
      ;[picked, kept] = [dir, null]
      if (!(await allowed())) {
        turn('prompt')
        remember()
        return true
      }
      await within(true, () => {})
      remember()
      for (const listener of Array.from(listeners)) listener(state) // another folder in the same state is news as well
      return true
    },
    /** Ask the browser to let the page in again. It needs a click. → whether it does */
    async allow() {
      await started
      if (picked === null) return false
      const yes = typeof picked.requestPermission !== 'function' || (await picked.requestPermission({ mode: 'readwrite' })) === 'granted'
      turn(yes ? 'ready' : 'prompt')
      return yes
    },
    /** No longer use it. What is in it stays. */
    async forget() {
      await started
      if (kept !== null) await handles.delete(kept).catch(() => {})
      ;[picked, kept] = [null, null]
      if (able) turn('none')
    },
    /** Write a Blob. `path`: the names on the way, and that of the file; what no system takes in a name is left out. → where it is: 'a/b.pdf' */
    save(path, blob) {
      const names = path.map(safeName)
      const run = () => within(true, (root) => write(root, names.slice(0, -1), names[names.length - 1], blob)).then((where) => {
        remember()
        return where
      })
      const result = queue.then(run)
      queue = result.catch(() => {})
      return result
    },
    /** → the File at a path that save() gave, or null when it is not there */
    async file(path) {
      const parts = partsOf(path)
      if (parts === null) return null
      return within(false, async (root) => {
        if (root === null) return null
        try {
          return (await there(await downTo(root, parts.slice(0, -1), false), parts[parts.length - 1])) || null
        } catch (err) {
          if (missing(err)) return null
          throw err
        }
      })
    },
    /** → the paths of all the files in it, by name */
    async list() {
      return within(false, async (root) => {
        const out = []
        if (root !== null) for await (const one of walk(root, '', DEEP)) if (out.push(one.path) >= MOST) break
        return out.sort((a, b) => (a < b ? -1 : 1))
      })
    },
    /** For a browser without folders: hand the file over as a download, under the name it would have. → that name */
    download(path, blob) {
      const file = safeName(path[path.length - 1])
      startDownload(file, blob, blob.type)
      return file
    },
    /** Show a file in a tab: a PDF or a picture. It needs a click. → false for any other kind, which could run something */
    show: (path, file) => openInTab(path, file),
  }
  return {
    folder,
    settle(event) {
      if (!event || event.origin !== 'load') return remember()
      ;[picked, kept] = [null, null] // another workspace is in this tab now
      if (able) turn('none')
      started = look()
    },
  }
}

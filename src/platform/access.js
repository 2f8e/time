// Reading and writing one file through a handle, and what the errors of that mean: shared by the place a page saves into
// (file.js) and the second one (second.js). Nothing here keeps anything.
import { PlanfileError } from '../core/errors.js'
import { extractDataText, parseDataText } from '../core/format.js'

export const stampOf = (file) => ({ m: file.lastModified, s: file.size, r: file.rev })
/** Is `file` still the one `stamp` was taken of? A file on a server names its version (`rev`); '' is "cannot tell" (dav.js). */
export function unmoved(stamp, file) {
  if (stamp === null) return false
  if (file.rev !== undefined) return file.rev !== '' && file.rev === stamp.r
  return stamp.m === file.lastModified && stamp.s === file.size
}
export const isPermissionError = (err) => !!err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.code === 'E_SERVER_AUTH')
export const isMoved = (err) => !!err && err.code === 'E_SERVER_MOVED'
// a PlanfileError has a string code; a DOMException has a legacy numeric one, and its name says what happened
export const codeOf = (err) => (err && typeof err.code === 'string' && err.code) || (err && err.name) || 'Error'
export const describe = (err) => ({ code: codeOf(err), message: (err && err.message) || String(err) })

export async function readFrom(handle) {
  const file = await handle.getFile()
  return { file, text: await file.text() }
}

/** S4: one write of a Blob, then close; abort on any error. Never keepExistingData. */
export async function replaceText(handle, text) {
  const writable = await handle.createWritable()
  try {
    await writable.write(new Blob([text], { type: 'text/html' }))
    await writable.close()
  } catch (err) {
    try {
      await writable.abort()
    } catch (ignored) {
      // the old file is intact either way
    }
    throw err
  }
}

/** S3: the text about to be written must hold exactly the intended data text, and that text must parse. */
export function selfCheck(text, dataText) {
  let ok = extractDataText(text) === dataText
  if (ok) {
    try {
      parseDataText(dataText)
    } catch (err) {
      ok = false
    }
  }
  if (!ok) throw new PlanfileError('E_SERIALIZE', 'the text about to be written does not hold the intended data: nothing was written')
}

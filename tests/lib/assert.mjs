// Assertion helper. One line per assertion: `ok   <name>` or `FAIL <name> :: <detail>`.
import { stableStringify } from '../../src/core/json.js'

const clip = (s) => (s.length > 300 ? s.slice(0, 300) + '…' : s)

export function suite(title) {
  let pass = 0
  let fail = 0
  const line = (ok, name, detail) => {
    if (ok) {
      pass++
      console.log('ok   ' + name)
    } else {
      fail++
      console.log('FAIL ' + name + ' :: ' + (detail === undefined ? '' : detail))
    }
    return ok
  }
  const crash = (err) => {
    console.log('FAIL ' + title + ' crashed :: ' + ((err && err.stack) || err))
    process.exit(1)
  }
  process.on('uncaughtException', crash)
  process.on('unhandledRejection', crash)
  return {
    ok(cond, name, detail) {
      return line(!!cond, name, detail === undefined ? 'expected a truthy value' : detail)
    },
    eq(actual, expected, name) {
      const a = stableStringify(actual)
      const e = stableStringify(expected)
      return line(a === e, name, 'got ' + clip(a) + ' want ' + clip(e))
    },
    /** fn must throw; when `code` is given the error's .code must equal it. */
    throws(fn, code, name) {
      try {
        fn()
      } catch (err) {
        return line(!code || err.code === code, name, 'threw ' + (err.code || err.message) + ', want ' + code)
      }
      return line(false, name, 'did not throw')
    },
    /** p is a promise or an async function; it must reject (with .code === code when given). */
    async rejects(p, code, name) {
      try {
        await (typeof p === 'function' ? p() : p)
      } catch (err) {
        return line(!code || err.code === code, name, 'rejected with ' + (err.code || err.message) + ', want ' + code)
      }
      return line(false, name, 'did not reject')
    },
    done() {
      console.log('# ' + title + ': ' + pass + ' passed, ' + fail + ' failed')
      if (fail || !pass) process.exitCode = 1
    },
  }
}

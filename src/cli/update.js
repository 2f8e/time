// `self-update`: a program of a release puts the newest release in its own place (DECISIONS 61). It is the only command
// that uses the network, and nothing runs it but a person or a script that asks for it.
import { context, fail, oneLine, usageError } from './files.js'
import { HOME, LATEST, UPDATE_REPO, versionOf } from '../core/release.js'
import { compareVersions } from '../core/upgrade.js'
import { APP_VERSION } from '../core/version.js'
import { APP } from '../parts/app.js'

/** What the latest release is: { version, sha256 }, `sha256` null when it holds no program called `file`. */
function latest(updater) {
  let release
  try {
    release = JSON.parse(updater.fetch(LATEST))
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
  }
  const version = versionOf(release && release.tag_name)
  if (version === null) throw fail('E_SERVER_DOWN', 'GitHub named no release this program understands')
  const asset = Array.isArray(release.assets) ? release.assets.find((a) => a && a.name === updater.file) : undefined
  const sum = /^sha256:([0-9a-f]{64})$/.exec((asset && asset.digest) || '')
  return { version, asset: !!asset, sha256: sum ? sum[1] : null }
}

/**
 * `self-update [--check]`. `io.updater` is there in the programs only:
 *   file                            the name of this system's program in a release
 *   fetch(url)                      the text at an address
 *   install(url, sha256, version)   fetches the program, checks it, puts it in place of this one; returns its path
 * Never installs an older version, nor one the release gives no SHA-256 for.
 */
export function cmdSelfUpdate({ check = false }, io) {
  const ctx = context(io)
  const { updater } = ctx
  if (!updater) throw usageError('self-update: only a program of a release can replace itself; this one runs in Node, from the sources')
  if (UPDATE_REPO === null) throw usageError('self-update: ' + APP.name + ' has no releases')
  const { version, asset, sha256 } = latest(updater)
  const newer = compareVersions(version, APP_VERSION) > 0
  if (!newer) {
    ctx.out(APP.file + ' ' + APP_VERSION + ' is the newest version')
    return { code: 0, version, newer }
  }
  const notes = HOME + '/releases/tag/v' + version
  if (check) {
    ctx.out(APP.file + ' ' + version + ' is out, this is ' + APP_VERSION + '. To put it in place: ' + APP.file + ' self-update')
    ctx.out('What is new: ' + notes)
    return { code: 0, version, newer }
  }
  if (!asset) throw fail('E_NOT_FOUND', 'version ' + version + ' has no ' + oneLine(updater.file) + ': see ' + notes)
  if (sha256 === null) throw fail('E_BAD_DOWNLOAD', 'GitHub states no SHA-256 for ' + updater.file + ', so it cannot be checked; the old program stays')
  const path = updater.install(HOME + '/releases/download/v' + version + '/' + updater.file, sha256, version)
  ctx.out('replaced ' + oneLine(path) + ': ' + APP_VERSION + ' → ' + version)
  ctx.out('What is new: ' + notes)
  ctx.out('To put the new app into a workspace file: ' + APP.file + ' update-app <file>')
  return { code: 0, version, newer }
}

#!/usr/bin/env node
// Prints the section of a version out of CHANGELOG.md: the text of its GitHub release (.github/workflows/release.yml).
//
//   node tools/release-notes.mjs [version]      without a version: the one in package.json
//
// Exit codes: 0 printed, 1 the version has no section, or an empty one.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The text under `## <version>`, up to the next heading of that level; '' when there is none. */
export function notesOf(changelog, version) {
  const lines = String(changelog).split(/\r?\n/)
  const from = lines.findIndex((line) => line.trimEnd() === '## ' + version)
  if (from < 0) return ''
  const length = lines.slice(from + 1).findIndex((line) => line.startsWith('## '))
  return lines.slice(from + 1, length < 0 ? undefined : from + 1 + length).join('\n').trim()
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2] || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
  const notes = notesOf(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), version)
  if (notes) console.log(notes)
  else {
    console.error('release-notes.mjs: CHANGELOG.md has no text under "## ' + version + '"')
    process.exitCode = 1
  }
}

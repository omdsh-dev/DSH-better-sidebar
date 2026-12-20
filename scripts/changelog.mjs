// Run from the repository root. Validation and rendering are read-only by default.
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const directory = 'CHANGELOG.unpublish'
const logs = ['CHANGELOG.md', 'CHANGELOG_EN.md']
const read = file => readFileSync(file, 'utf8')
const seen = new Map()

function parse(file) {
  const parts = read(file).replaceAll('\r\n', '\n').trim().split(/^## (zh|en)$/m)
  if (parts.length !== 5 || parts[0] || parts[1] !== 'zh' || parts[3] !== 'en') {
    throw new Error(`${file} needs one ## zh section followed by one ## en section`)
  }
  const entries = [
    parts[2].trim(),
    parts[4].trim(),
  ]
  for (const entry of entries) {
    if (!/^- \S/.test(entry) || /\n\S/.test(entry)) {
      throw new Error(`${file} needs one bullet per language with indented continuation lines`)
    }
  }
  const key = JSON.stringify(entries)
  if (seen.has(key))
    throw new Error(`${file} duplicates ${seen.get(key)}`)
  seen.set(key, file)
  return entries
}

function main(args) {
  if (args.length > 1 || (args.length && args[0] !== '--release')) {
    throw new Error('Usage: node scripts/changelog.mjs [--release]')
  }
  const files = existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true }).map((entry) => {
        if (!entry.isFile() || !/^[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(entry.name)) {
          throw new Error(`Invalid changelog fragment: ${entry.name}`)
        }
        return join(directory, entry.name)
      }).sort()
    : []
  const notes = files.map(parse)
  const version = JSON.parse(read('package.json')).version
  if (!/^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i.test(version))
    throw new Error('Invalid package version')

  // Validate both histories before editing either one. Keep the released text verbatim.
  const output = logs.map((file, index) => {
    const history = read(file)
    const start = history.search(/^### v\d+\.\d+\.\d+/m)
    if (start < 0 || /^### (未发布|Unreleased)\s*$/m.test(history)) {
      throw new Error(`Check release headings in ${file}. Put pending entries in ${directory}/`)
    }
    if (!args.length)
      return
    const versions = [
      ...history.matchAll(/^### v(\S+)/gm),
    ]
    if (versions.some(match => match[1] === version))
      throw new Error(`${file} already contains v${version}`)
    const eol = history.includes('\r\n')
      ? '\r\n'
      : '\n'
    const section = [
      `### v${version}`,
      ...notes.map(pair => pair[index]),
      '',
    ].join('\n\n')
    return history.slice(0, start) + section.replaceAll('\n', eol) + history.slice(start)
  })

  if (args.length) {
    if (!notes.length)
      throw new Error('No changelog fragments to release')
    logs.forEach((file, index) => writeFileSync(file, output[index]))
    files.forEach(file => unlinkSync(file))
  }
  console.log(`${args.length ? 'Released' : 'Checked'} ${notes.length} changelog fragments`)
}

main(process.argv.slice(2))

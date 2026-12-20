import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
/**
 * Build artifact consistency spec: guards the built lib/ output against
 * package.json and src/shared/client-chunks.ts so the published tarball cannot drift:
 * - the official client bundle registers the package-name id (`dsh-better-sidebar`),
 * - every package-local chunk exists, registers its chunk file name, and is
 *   covered by `package.json#files`,
 * - client bundles only require frozen module-table entries or package-local
 *   chunks.
 *
 * Reads the built lib/ output, so run `pnpm build` first. A missing lib/
 * (fresh clone before the first build) skips the suite instead of crashing.
 */
import { describe, expect, it } from 'vitest'
import {
  CLIENT_EXTERNALS,
  LAZY_CHUNK_NAMES,
  SHARED_LOCALE_CHUNK,
} from '../../src/shared/client-chunks.ts'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

/** The build output is present (tsdown emits the whole lib/ in one run). */
const libBuilt = existsSync(resolve(ROOT, 'lib/client.js'))

if (!libBuilt) {
  console.warn('[manifest-consistency] lib/ build output missing — run `pnpm build` first; skipping this suite')
}

interface PackageJson {
  name: string
  version: string
  files?: string[]
}

const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as PackageJson

/** Literal require() specifiers the frozen browser module table can answer. */
const CLIENT_REQUIRE_ALLOWED = new Set(CLIENT_EXTERNALS)

/** The registered `__ModuleLoader__.load({ id })` value of a built client bundle. */
function bundleId(file: string): string {
  const source = readFileSync(resolve(ROOT, file), 'utf8')
  const match = /load\(\{\s*id:\s*"([^"]+)"/.exec(source)
  if (match === null)
    throw new Error(`${file} registers no __ModuleLoader__.load id — run \`pnpm build\` first`)
  return match[1]!
}

/** Every package-local chunk, sharing one source with the build and loader. */
const CHUNK_FILES = [
  `lib/${SHARED_LOCALE_CHUNK}`,
  ...LAZY_CHUNK_NAMES.map(name => `lib/client.${name}.js`),
]

/** Whether one `package.json#files` entry covers a built artifact path. */
function publishListCovers(entry: string, file: string): boolean {
  if (entry === file)
    return true
  if (!entry.includes('*'))
    return false
  const pattern = new RegExp(`^${entry.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
  return pattern.test(file)
}

/** The package-local chunk registration a built chunk script carries. */
function chunkRegistration(file: string): { id: string, chunk: string } {
  const source = readFileSync(resolve(ROOT, file), 'utf8')
  const match = /load\(\{\s*id:\s*"([^"]+)",\s*chunk:\s*"([^"]+)"/.exec(source)
  if (match === null)
    throw new Error(`${file} registers no package-local chunk — run \`pnpm build\` first`)
  return { id: match[1]!, chunk: match[2]! }
}

describe.skipIf(!libBuilt)('build artifact consistency', () => {
  it('the official client bundle registers the package name', () => {
    expect(bundleId('lib/client.js')).toBe(pkg.name)
  })

  it('the package-local chunk bundles exist and register their chunk names', () => {
    for (const file of CHUNK_FILES) {
      expect(existsSync(resolve(ROOT, file)), file).toBe(true)
      const registration = chunkRegistration(file)
      expect(registration.id, file).toBe(pkg.name)
      expect(registration.chunk, file).toBe(file.slice('lib/'.length))
    }
  })

  it('every chunk is covered by package.json#files (a published tarball must serve it)', () => {
    const files = pkg.files ?? []
    for (const file of CHUNK_FILES) {
      expect(
        files.some(entry => publishListCovers(entry, file)),
        `${file} is not covered by package.json#files (${files.join(', ')})`,
      ).toBe(true)
    }
  })

  it('client bundles require only frozen module-table entries', () => {
    for (const file of ['lib/client.js', ...CHUNK_FILES]) {
      const source = readFileSync(resolve(ROOT, file), 'utf8')
      // Exclude method calls such as `freeModule.require("util")`; only the
      // loader factory's lexical require() is constrained by the module table.
      const required = [
        ...source.matchAll(/(^|[^.$\w])require\("([^"]+)"\)/gm),
      ].map(match => match[2]!)
      expect([
        ...new Set(required),
      ].filter(id => !CLIENT_REQUIRE_ALLOWED.has(id) && !/^\.\/client\.[\w.-]+\.js$/.test(id)), file).toEqual([])
    }
  })
})

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
/**
 * Build artifact consistency spec: guards the built lib/ output against
 * package.json and src/bundle-route.ts so the published tarball cannot drift:
 * - the official client bundle registers the package-name id (`dsh-better-sidebar`),
 * - every lazy chunk exists, assigns its `globalThis.__dshChunks__` slot, and
 *   is covered by `package.json#files`,
 * - client bundles only require frozen module-table entries.
 *
 * Reads the built lib/ output, so run `pnpm build` first. A missing lib/
 * (fresh clone before the first build) skips the suite instead of crashing.
 */
import { describe, expect, it } from 'vitest'
import { CHUNK_NAMES } from '../../src/host/bundle-route.ts'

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
const CLIENT_REQUIRE_ALLOWED = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'cordis',
  '@deepseek-ai/dsh-client-ui-slots/client',
  '@deepseek-ai/dsh-client-ui-primitives/client',
])

/** The registered `__ModuleLoader__.load({ id })` value of a built client bundle. */
function bundleId(file: string): string {
  const source = readFileSync(resolve(ROOT, file), 'utf8')
  const match = /load\(\{\s*id:\s*"([^"]+)"/.exec(source)
  if (match === null)
    throw new Error(`${file} registers no __ModuleLoader__.load id — run \`pnpm build\` first`)
  return match[1]!
}

/**
 * The lazy chunk bundles, DERIVED from the host route's registry (never
 * hand-mirrored).
 */
const CHUNK_FILES = CHUNK_NAMES.map(name => `lib/client-${name}.js`)

/** Whether one `package.json#files` entry covers a built artifact path. */
function publishListCovers(entry: string, file: string): boolean {
  if (entry === file)
    return true
  if (!entry.includes('*'))
    return false
  const pattern = new RegExp(`^${entry.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
  return pattern.test(file)
}

/** The global registry slot a built chunk script assigns (its factory key). */
function chunkSlot(file: string): string {
  const source = readFileSync(resolve(ROOT, file), 'utf8')
  const match = /globalThis\.__dshChunks__\["([a-z0-9-]+)"\]/.exec(source)
  if (match === null)
    throw new Error(`${file} assigns no globalThis.__dshChunks__ slot — run \`pnpm build\` first`)
  return match[1]!
}

describe.skipIf(!libBuilt)('build artifact consistency', () => {
  it('the official client bundle registers the package name', () => {
    expect(bundleId('lib/client.js')).toBe(pkg.name)
  })

  it('the lazy chunk bundles exist and assign their global registry slots (served by /sidebar/bundle)', () => {
    for (const file of CHUNK_FILES) {
      expect(existsSync(resolve(ROOT, file)), file).toBe(true)
      expect(chunkSlot(file), file).toBe(file.slice('lib/client-'.length, -'.js'.length))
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
      ].filter(id => !CLIENT_REQUIRE_ALLOWED.has(id)), file).toEqual([])
    }
  })
})

/**
 * Built chunk artifact contract: every package-local chunk must register
 * itself with the host module system as `id: dsh-better-sidebar`,
 * `chunk: client.<name>.js`, with the CJS factory shape the host's
 * `require.async('./client.<name>.js')` materializes. The main entry and the
 * UI chunks must synchronously require the shared `client.locales.js` chunk
 * instead of bundling another copy of the locale runtime.
 *
 * Reads the built lib/ output, so run `pnpm build` first (like
 * manifest-consistency). A missing lib/ (fresh clone before the first build)
 * skips the whole suite instead of crashing on ENOENT.
 */
import { existsSync, readFileSync } from 'node:fs'
import * as React from 'react'
import { describe, expect, it } from 'vitest'
import {
  CLIENT_EXTERNALS,
  LAZY_CHUNK_NAMES,
  SHARED_LOCALE_CHUNK,
  SHARED_LOCALE_REQUIRE,
} from '../../src/shared/client-chunks.ts'
// Browser globals first: chunk bodies probe `self`/`document` at evaluation
// (CodeMirror's UA probe).
import '../browser-globals.ts'

const g = globalThis as Record<string, unknown>

interface Registration {
  id: string
  chunk?: string
  deps?: string[]
  factory: (require: (specifier: string) => unknown) => Record<string, unknown>
  meta?: () => { stylesheets?: Record<string, unknown> }
}

const CHUNK_FILES = [
  SHARED_LOCALE_CHUNK,
  ...LAZY_CHUNK_NAMES.map(name => `client.${name}.js`),
]

const chunksBuilt = existsSync('lib/client.js') && CHUNK_FILES.every(file => existsSync(`lib/${file}`))

if (!chunksBuilt) {
  console.warn('[chunk-artifact] lib/ chunk artifacts missing — run `pnpm build` first; skipping this suite')
}

let cachedRegistrations: Map<string, Registration> | undefined

/** Execute every chunk script once and collect its module-loader registrations. */
function registrations(): Map<string, Registration> {
  if (cachedRegistrations !== undefined)
    return cachedRegistrations
  g.window = g // classic-script globals
  // mermaid's core hooks window.addEventListener('load') at module scope
  // (its startOnLoad wiring); the Node global lacks the API, so stub it
  // exactly like browser-globals.ts does for its window stub.
  if (typeof g.addEventListener !== 'function')
    g.addEventListener = () => {}
  if (typeof g.removeEventListener !== 'function')
    g.removeEventListener = () => {}
  const found = new Map<string, Registration>()
  g.__ModuleLoader__ = {
    load(registration: Registration) {
      found.set(registration.chunk ?? registration.id, registration)
    },
  }
  for (const file of CHUNK_FILES) {
    const code = readFileSync(`lib/${file}`, 'utf8')
    expect(() => new Function(code)(), file).not.toThrow()
  }
  cachedRegistrations = found
  return found
}

/** Resolve platform externals plus the shared locale chunk. */
function requireTable(sharedLocale: Record<string, unknown> = {}): (specifier: string) => unknown {
  const callable: Record<string, unknown> = {
    react: React,
  }
  const table = new Map<string, unknown>(CLIENT_EXTERNALS.map(spec => [spec, callable[spec] ?? { spec }]))
  table.set(SHARED_LOCALE_REQUIRE, sharedLocale)
  return (specifier: string) => {
    if (!table.has(specifier))
      throw new Error(`require("${specifier}") missed the module table`)
    return table.get(specifier)
  }
}

const LOCALE_MARKER = '配置划选菜单、编辑提示词与翻译。编辑会更新当前选区或来源资源；引用只填写草稿。'

describe.skipIf(!chunksBuilt)('built package-local chunks', () => {
  it('registers every chunk through the DSH module loader', () => {
    const found = registrations()
    for (const file of CHUNK_FILES) {
      const registration = found.get(file)
      expect(registration, file).toBeDefined()
      expect(registration!.id, file).toBe('dsh-better-sidebar')
      expect(registration!.chunk, file).toBe(file)
      expect(typeof registration!.factory, file).toBe('function')
    }
    expect(found.get(SHARED_LOCALE_CHUNK)?.deps, 'shared locale chunk has no chunk deps').toBeUndefined()
    for (const name of LAZY_CHUNK_NAMES.filter(name => name !== 'locale')) {
      expect(found.get(`client.${name}.js`)?.deps, name).toEqual([SHARED_LOCALE_REQUIRE])
    }
    expect(found.get('client.locale.js')?.deps, 'dictionary chunk does not use the locale runtime').toBeUndefined()
  })

  it('materializes every chunk factory through a require over the platform table and shared locale', () => {
    const found = registrations()
    const shared = found.get(SHARED_LOCALE_CHUNK)!
    const sharedExports = shared.factory(requireTable())
    expect(typeof sharedExports.t, 'shared locales exports t()').toBe('function')
    expect(typeof sharedExports.attachLocale, 'shared locales exports attachLocale()').toBe('function')
    expect(typeof sharedExports.attachLocaleDicts, 'shared locales exports attachLocaleDicts()').toBe('function')

    for (const file of CHUNK_FILES) {
      const registration = found.get(file)!
      expect(() => registration.factory(requireTable(sharedExports)), file).not.toThrow()
    }
    const locale = found.get('client.locale.js')!.factory(requireTable(sharedExports))
    expect(locale.localeDicts, 'dictionary chunk keeps its localeDicts export').toBeTypeOf('object')
  })

  it('keeps source CSS in the core and only dependency CSS in chunk metadata', () => {
    const found = registrations()
    for (const name of ['editor', 'mermaid', 'locale']) {
      expect(found.get(`client.${name}.js`)?.meta, name).toBeUndefined()
    }
    const terminal = found.get('client.terminal.js')!
    expect(typeof terminal.meta, 'terminal').toBe('function')
    const terminalStyles = Object.keys(terminal.meta!().stylesheets ?? {})
    expect(terminalStyles).toEqual(['node_modules/@xterm/xterm/css/xterm.css'])
    expect(terminalStyles.some(key => key.includes('.pnpm')), 'stylesheet keys stay canonical').toBe(false)
  })

  it('the main entry and UI chunks require the shared locale chunk, not a second runtime copy', () => {
    const files = [
      'client.js',
      'client.editor.js',
      'client.terminal.js',
      'client.mermaid.js',
    ]
    for (const file of files) {
      const source = readFileSync(`lib/${file}`, 'utf8')
      expect(source, file).toContain(SHARED_LOCALE_REQUIRE)
      expect(source, `${file} must not inline the locale runtime`).not.toContain(LOCALE_MARKER)
    }
    expect(readFileSync(`lib/${SHARED_LOCALE_CHUNK}`, 'utf8')).toContain(LOCALE_MARKER)
  })

  it('emits literal relative require.async calls for every lazy chunk', () => {
    // DSH's WebWorker packer discovers lazy chunks from literal call sites;
    // the core entry and the editor chunk both carry the shared loader.
    for (const file of ['client.js', 'client.editor.js']) {
      const source = readFileSync(`lib/${file}`, 'utf8')
      for (const name of LAZY_CHUNK_NAMES) {
        expect(source, `${file} ${name}`).toMatch(
          new RegExp(`require\\.async\\(["']\\.\\/client\\.${name}\\.js["']\\)`),
        )
      }
      expect(source, `${file} must not carry a placeholder request in a comment`).not.toMatch(
        /require\.async\(["']\.\/client\.<name>\.js["']\)/,
      )
      expect(source, `${file} must not use the old helper`).not.toContain('__dshRequireAsync')
    }
  })

  it('maps each loader case arm to the matching package-local specifier', () => {
    for (const file of ['client.js', 'client.editor.js']) {
      const source = readFileSync(`lib/${file}`, 'utf8')
      for (const name of LAZY_CHUNK_NAMES) {
        expect(source, `${file} ${name}`).toMatch(
          new RegExp(`case ["']${name}["']:\\s*return require\\.async\\(["']\\.\\/client\\.${name}\\.js["']\\)`),
        )
      }
    }
  })

  /**
   * The emulator's own DOM contract, present in xterm's runtime source AND in
   * its stylesheet — either half landing in the core bundle means the lazy
   * split broke. `@xterm/xterm` alone would be too weak a probe: the package
   * NAME also shows up in doc comments and locale copy.
   */
  const XTERM_MARKER = 'xterm-char-measure-element'

  it('the terminal chunk carries xterm and the core bundles carry none of it', () => {
    const chunk = readFileSync('lib/client.terminal.js', 'utf8')
    expect(chunk).toContain(XTERM_MARKER)
    expect(chunk).toContain('@xterm/xterm/lib/xterm.js')
    const source = readFileSync('lib/client.js', 'utf8')
    expect(source, 'lib/client.js must not bundle xterm').not.toContain(XTERM_MARKER)
    expect(source, 'lib/client.js must not resolve @xterm/xterm').not.toContain('@xterm/xterm')
  })
})

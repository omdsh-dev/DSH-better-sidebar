/**
 * Source CSS ownership guard for lazy chunks.
 *
 * Lazy chunks duplicate shared source modules and therefore duplicate their CSS
 * class maps. The chunk build only emits source CSS into the core bundle, so a
 * future chunk-only stylesheet would silently lose its styles. Walk the static
 * import graph instead: every source CSS file reachable from a lazy chunk must
 * also be reachable from the core entry, where the CSS is mounted.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { LAZY_CHUNK_NAMES } from '../../src/shared/client-chunks.ts'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const SOURCE_FILE = /\.([cm]?[jt]sx?)$/

/** Resolve one relative import the way the bundler does for this source tree. */
function resolveRelative(importer: string, specifier: string): string | undefined {
  const base = resolve(dirname(importer), specifier)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.css`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile())
      return candidate
  }
  return undefined
}

/** Static relative import/export specifiers, excluding type-only edges. */
function localImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const specifiers: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const typeOnly = clause?.isTypeOnly === true
      const typeOnlyNamed = clause?.namedBindings !== undefined
        && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.length > 0
        && clause.namedBindings.elements.every(element => element.isTypeOnly)
        && clause.name === undefined
      if (!typeOnly && !typeOnlyNamed && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('.'))
        specifiers.push(node.moduleSpecifier.text)
    }
    else if (ts.isExportDeclaration(node)) {
      const typeOnly = node.isTypeOnly
        || (node.exportClause !== undefined
          && ts.isNamedExports(node.exportClause)
          && node.exportClause.elements.length > 0
          && node.exportClause.elements.every(element => element.isTypeOnly))
      if (!typeOnly && node.moduleSpecifier !== undefined
        && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('.')) {
        specifiers.push(node.moduleSpecifier.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return specifiers
}

/** Every source CSS file reachable from one entry through relative imports. */
function sourceCssClosure(entry: string): Set<string> {
  const css = new Set<string>()
  const visited = new Set<string>()
  const visit = (file: string): void => {
    if (visited.has(file))
      return
    visited.add(file)
    if (extname(file) === '.css') {
      if (file.startsWith(join(ROOT, 'src')))
        css.add(file)
      return
    }
    if (!SOURCE_FILE.test(file))
      return
    for (const specifier of localImports(file)) {
      const resolved = resolveRelative(file, specifier)
      if (resolved !== undefined)
        visit(resolved)
    }
  }
  visit(entry)
  return css
}

describe('lazy chunk source CSS ownership', () => {
  it('keeps source CSS used by lazy chunks reachable from the core entry', () => {
    const core = sourceCssClosure(resolve(ROOT, 'src/client/index.tsx'))
    expect(core.size, 'the core entry should contribute at least one stylesheet').toBeGreaterThan(0)
    for (const name of LAZY_CHUNK_NAMES) {
      const chunk = sourceCssClosure(resolve(ROOT, `src/client/chunks/${name}.tsx`))
      const missing = [...chunk].filter(file => !core.has(file)).map(file => file.slice(ROOT.length + 1))
      expect(missing, name).toEqual([])
    }
  })
})

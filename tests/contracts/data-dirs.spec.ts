/**
 * dsh.dataDirs protocol v2 contract: the durable clue library and its
 * imported snapshots are user data, so backup/migration tools must be able to
 * discover them without hard-coding this plugin's storage layout.
 *
 * The manifest declaration is checked against the REAL default store root:
 * `installClues` must create its state file under the declared `dshHome`
 * path. A future storage move therefore fails this spec until the declaration
 * moves with it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { installClues } from '../../src/clues/index.ts'
import { LOCAL_FILE_SOURCE_ID, LOCAL_FILE_TYPE_IDS } from '../../src/clues/local-files.ts'
import { workspaceStatePath } from '../../src/clues/store.ts'
import { removeTree } from '../temp-tree.ts'

const ROOT = resolve(import.meta.dirname, '../..')

interface DataDirArea {
  id?: string
  root?: string
  path: string
  role?: string
  label?: string | Record<string, string>
  exclude?: string[]
}

const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  dsh?: {
    dataDirsVersion?: number
    dataDirs?: DataDirArea[]
  }
}

const roots: string[] = []
afterEach(() => {
  for (const path of roots.splice(0))
    removeTree(path)
})

/** The declaration this contract is about (must exist before every check). */
function clueArea(): DataDirArea {
  const areas = pkg.dsh?.dataDirs ?? []
  expect(areas).toHaveLength(1)
  return areas[0]!
}

describe('dsh.dataDirs protocol v2', () => {
  it('declares the clue library and snapshots as one config area under the DSH home', () => {
    expect(pkg.dsh?.dataDirsVersion).toBe(2)
    expect(clueArea()).toMatchObject({
      id: 'better-sidebar-clues',
      root: 'dshHome',
      path: 'better-sidebar-data/clues',
      role: 'config',
      label: {
        zh: '侧边栏线索库与快照',
        en: 'Better Sidebar clues & snapshots',
      },
      exclude: ['*.tmp*'],
    })
  })

  it('keeps the declared path equal to the real default clue store root', async () => {
    const base = mkdtempSync(join(tmpdir(), 'dsh-data-dirs-'))
    roots.push(base)
    const home = join(base, 'home')
    mkdirSync(home, { recursive: true })
    const cleanups: Array<() => void> = []
    const ctx = {
      profileContext: { home },
      logger: {
        warn: () => {},
      },
      get: () => undefined,
      effect: (fn: () => void | (() => void)) => {
        const cleanup = fn()
        if (typeof cleanup === 'function')
          cleanups.push(cleanup)
      },
    }
    const service = installClues(ctx as never)
    try {
      const ensured = await service.ensure({
        workspaceId: 'ws-1',
        sourceId: LOCAL_FILE_SOURCE_ID,
        typeId: LOCAL_FILE_TYPE_IDS.markdown,
        locator: {
          root: { kind: 'workspace', workspaceId: 'ws-1' },
          path: 'notes.md',
          dialect: process.platform === 'win32'
            ? 'win32'
            : 'posix',
        },
        title: 'notes.md',
      })
      expect(ensured.created).toBe(true)
      expect(existsSync(workspaceStatePath(join(home, clueArea().path), 'ws-1'))).toBe(true)
    }
    finally {
      service.dispose()
      for (const cleanup of cleanups.reverse())
        cleanup()
    }
  })
})

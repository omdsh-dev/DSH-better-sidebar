import type { Root } from 'react-dom/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import css from '../../src/client/explorer/explorer.module.css'
import { FileTree } from '../../src/client/explorer/file-tree.tsx'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

const fsTrees = vi.hoisted(() => vi.fn())
vi.mock('../../src/client/shell/api.ts', () => ({
  api: {
    fsTree: vi.fn(),
    fsTrees: (...args: unknown[]) => fsTrees(...args),
    gitStatus: async () => ({ isRepo: false, entries: [] }),
  },
  downloadUrl: () => '/sidebar/file',
  isOutsideWorkspaceMessage: () => false,
}))

const ROOT = '/tmp/size-ws'
const fixture = {
  path: ROOT,
  truncated: false,
  entries: [
    {
      name: 'folder',
      path: `${ROOT}/folder`,
      isDir: true,
      hidden: false,
      isSymlink: false,
      broken: false,
    },
    {
      name: 'small.txt',
      path: `${ROOT}/small.txt`,
      isDir: false,
      hidden: false,
      isSymlink: false,
      broken: false,
      size: 512,
    },
    {
      name: 'empty.txt',
      path: `${ROOT}/empty.txt`,
      isDir: false,
      hidden: false,
      isSymlink: false,
      broken: false,
      size: 0,
    },
    {
      name: 'unknown.txt',
      path: `${ROOT}/unknown.txt`,
      isDir: false,
      hidden: false,
      isSymlink: false,
      broken: false,
    },
  ],
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  fsTrees.mockReset()
  fsTrees.mockImplementation(async (_scope: unknown, paths: readonly string[]) => ({
    levels: paths.map(path => path === ROOT
      ? fixture
      : { path, entries: [], truncated: false }),
  }))
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => {
    root.render(createElement(FileTree, {
      sessionId: 's1',
      cwd: ROOT,
      expanded: [],
      revealed: [],
      onToggle: () => {},
      onOpenFile: () => {},
      onReferenceFile: () => {},
      refreshTick: 0,
      onUploadRequest: () => {},
      busy: false,
    }))
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function row(name: string): HTMLElement {
  const candidates = container.querySelectorAll<HTMLElement>(`.${css.explorerRow}`)
  const result = [...candidates].find(candidate => candidate.querySelector(`.${css.explorerName}`)?.textContent === name)
  if (result === undefined)
    throw new Error(`Missing row ${name}`)
  return result
}

describe('fileTree row sizes', () => {
  it('renders file sizes, omits absent and directory sizes, and keeps path titles', async () => {
    await flush()
    expect(row('small.txt').querySelector(`.${css.explorerFileSize}`)?.textContent).toBe('512 B')
    expect(row('empty.txt').querySelector(`.${css.explorerFileSize}`)?.textContent).toBe('0 B')
    expect(row('unknown.txt').querySelector(`.${css.explorerFileSize}`)).toBeNull()
    expect(row('folder').querySelector(`.${css.explorerFileSize}`)).toBeNull()
    expect(row('small.txt').getAttribute('title')).toBe(`${ROOT}/small.txt`)
  })
})

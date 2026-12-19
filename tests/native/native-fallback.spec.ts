/**
 * Runtime fallback guarantees: if the optional native addon throws, rejects,
 * or returns malformed data, fs-tree, fs-search, and git must silently take
 * the original pure-Node path and return normal results without surfacing the
 * native error.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { searchFilesPlain } from '../../src/host/fs/fs-search.ts'
import { invalidateDirectoryCache, listDirectory } from '../../src/host/fs/fs-tree.ts'
import { repoRoots, status } from '../../src/host/git/git.ts'
import { removeTree } from '../temp-tree.ts'

const harness = vi.hoisted(() => ({ addon: undefined as unknown }))
vi.mock('../../src/host/native.ts', () => ({
  getNativeAddon: () => harness.addon,
}))

const gitBin = 'git'
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'fallback-test',
  GIT_AUTHOR_EMAIL: 'fallback@example.invalid',
  GIT_COMMITTER_NAME: 'fallback-test',
  GIT_COMMITTER_EMAIL: 'fallback@example.invalid',
}

const tempDirs: string[] = []

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeRepo(): string {
  const repo = makeTemp('dsh-native-fallback-git-')
  execFileSync(gitBin, ['init', '-q'], { cwd: repo, env: GIT_ENV, stdio: 'pipe' })
  writeFileSync(join(repo, 'tracked.txt'), 'line\n')
  writeFileSync(join(repo, 'staged.txt'), 'staged\n')
  execFileSync(gitBin, ['add', 'tracked.txt', 'staged.txt'], { cwd: repo, env: GIT_ENV, stdio: 'pipe' })
  execFileSync(gitBin, ['commit', '-q', '-m', 'init'], { cwd: repo, env: GIT_ENV, stdio: 'pipe' })
  writeFileSync(join(repo, 'tracked.txt'), 'line\nchanged\n')
  writeFileSync(join(repo, 'staged.txt'), 'staged\nchanged\n')
  execFileSync(gitBin, ['add', 'staged.txt'], { cwd: repo, env: GIT_ENV, stdio: 'pipe' })
  writeFileSync(join(repo, 'staged.txt'), 'staged\nchanged\nunstaged\n')
  writeFileSync(join(repo, 'untracked.txt'), 'new\n')
  return repo
}

async function expectNodeResults(harnessAddon: unknown): Promise<void> {
  harness.addon = harnessAddon
  const dir = makeTemp('dsh-native-fallback-fs-')
  mkdirSync(join(dir, 'sub'))
  writeFileSync(join(dir, 'needle.txt'), 'a')
  writeFileSync(join(dir, 'sub', 'needle-two.txt'), 'b')
  writeFileSync(join(dir, 'other.txt'), 'c')

  invalidateDirectoryCache()
  const listing = await listDirectory(dir, 100)
  expect(listing.entries.map(entry => entry.name)).toEqual(['sub', 'needle.txt', 'other.txt'])

  const search = await searchFilesPlain(dir, 'needle')
  expect(search.matches).toEqual(['needle.txt', 'sub/needle-two.txt'])

  const repo = makeRepo()
  const expectedRoot = realpathSync(repo).replaceAll('\\', '/')
  const roots = await repoRoots(repo)
  expect(roots.map(root => root.replaceAll('\\', '/'))).toEqual([expectedRoot])
  const gitStatus = await status(repo)
  expect(gitStatus.isRepo).toBe(true)
  expect(gitStatus.root.replaceAll('\\', '/')).toBe(expectedRoot)
  expect(gitStatus.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'tracked.txt', xy: ' M' }),
    expect.objectContaining({ path: 'staged.txt', xy: 'MM' }),
    expect.objectContaining({ path: 'untracked.txt', xy: '??' }),
  ]))
}

afterEach(() => {
  harness.addon = undefined
  invalidateDirectoryCache()
  while (tempDirs.length > 0)
    removeTree(tempDirs.pop()!)
})

describe('native call failure silently falls back to Node', () => {
  it('falls back when native exports reject or throw synchronously', async () => {
    await expectNodeResults({
      nativeContractSignature: () => 'ignored-by-mock',
      listDirectoryNative: () => {
        throw new Error('native boom')
      },
      searchFilesNative: async () => {
        throw new Error('native boom')
      },
      discoverRepoRootsNative: () => {
        throw new Error('native boom')
      },
      gitStatusNative: async () => {
        throw new Error('native boom')
      },
    })
  })

  it('falls back when native exports return malformed shapes', async () => {
    await expectNodeResults({
      nativeContractSignature: () => 'ignored-by-mock',
      listDirectoryNative: async () => ({ path: 123, entries: 'bad', truncated: 'no' }),
      searchFilesNative: async () => ({ matches: 'bad', dirs: [], truncated: false }),
      discoverRepoRootsNative: async () => ['ok', 42],
      gitStatusNative: async () => ({ entries: 'bad', truncated: false }),
    })
  })

  it('falls back when native reports a root permission error instead of throwing it', async () => {
    harness.addon = {
      nativeContractSignature: () => 'ignored-by-mock',
      listDirectoryNative: async () => {
        throw new Error('native failed')
      },
      searchFilesNative: async () => ({
        matches: [],
        dirs: [],
        truncated: false,
        rootPermissionError: { code: 'EACCES', message: 'denied' },
      }),
      discoverRepoRootsNative: async () => null,
      gitStatusNative: async () => null,
    }
    const dir = makeTemp('dsh-native-fallback-perm-')
    writeFileSync(join(dir, 'needle.txt'), 'a')
    invalidateDirectoryCache()
    expect((await listDirectory(dir, 100)).entries.map(entry => entry.name)).toEqual(['needle.txt'])
    expect((await searchFilesPlain(dir, 'needle')).matches).toEqual(['needle.txt'])
  })
})

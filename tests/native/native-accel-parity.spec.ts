/**
 * Dual-mode parity suite: runs identical filesystem and Git workloads through
 * both the optional Rust N-API accelerator and the pure-Node fallback
 * (`DSH_BETTER_SIDEBAR_DISABLE_NATIVE=1`) and asserts deep equality.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compileExcludePatterns } from '../../src/host/fs/exclude-patterns.ts'
import { searchFiles, searchFilesPlain } from '../../src/host/fs/fs-search.ts'
import { invalidateDirectoryCache, listDirectory } from '../../src/host/fs/fs-tree.ts'
import { resetEngines, setEngineHooks } from '../../src/host/fs/search-engines.ts'
import { repoRoots, status } from '../../src/host/git/git.ts'
import {
  EXPECTED_NATIVE_CONTRACT_SIGNATURE,
  getNativeAddon,
  isAddonShape,
} from '../../src/host/native.ts'
import { removeTree } from '../temp-tree.ts'

const canSymlink = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-parity-symlink-probe-'))
  try {
    symlinkSync('target', join(dir, 'link'))
    return true
  }
 catch {
    return false
  }
 finally {
    removeTree(dir)
  }
})()

const GIT_IDENTITY_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'parity-test',
  GIT_AUTHOR_EMAIL: 'parity@example.invalid',
  GIT_COMMITTER_NAME: 'parity-test',
  GIT_COMMITTER_EMAIL: 'parity@example.invalid',
}

function runGitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    env: GIT_IDENTITY_ENV,
  }).trim()
}

async function withNativeMode<T>(enabled: boolean, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
  if (enabled)
delete process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
  else process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE = '1'
  try {
    return await fn()
  }
 finally {
    if (prev === undefined)
delete process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
    else process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE = prev
  }
}

const nativeAvailable = (() => {
  const prev = process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
  delete process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
  try {
    return getNativeAddon() !== undefined
  }
 finally {
    if (prev === undefined)
delete process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
    else process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE = prev
  }
})()

const requireNative = process.env.DSH_BETTER_SIDEBAR_REQUIRE_NATIVE === '1'

describe('native addon bridge gating', () => {
  it.runIf(requireNative)('loads the compiled native addon when DSH_BETTER_SIDEBAR_REQUIRE_NATIVE=1', () => {
    expect(nativeAvailable, 'native addon was not loaded; build it with `pnpm build:native` before running the strict parity gate').toBe(true)
  })

  it('returns undefined whenever DSH_BETTER_SIDEBAR_DISABLE_NATIVE=1', async () => {
    await withNativeMode(false, async () => {
      expect(getNativeAddon()).toBeUndefined()
    })
  })

  it('rejects stale or mismatched contract signatures before calling native exports', () => {
    const valid = {
      nativeContractSignature: () => EXPECTED_NATIVE_CONTRACT_SIGNATURE,
      listDirectoryNative: () => {},
      searchFilesNative: () => {},
      discoverRepoRootsNative: () => {},
      gitStatusNative: () => {},
    }
    expect(isAddonShape(valid)).toBe(true)
    expect(isAddonShape({
...valid,
nativeContractSignature: () => 'dsh-better-sidebar-native:v0:stale',
})).toBe(false)
    expect(isAddonShape({ ...valid, nativeContractSignature: undefined })).toBe(false)
    expect(isAddonShape({
      ...valid,
      nativeContractSignature: () => {
        throw new Error('corrupt')
      },
    })).toBe(false)
  })
})

describe.skipIf(!nativeAvailable)('native vs Node fallback parity', () => {
  const cleanupDirs: string[] = []
  const makeTemp = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    cleanupDirs.push(dir)
    return dir
  }

  afterEach(() => {
    invalidateDirectoryCache()
    resetEngines()
    while (cleanupDirs.length > 0) removeTree(cleanupDirs.pop()!)
  })

  it('matches fs-tree listDirectory across dotfiles, sorting, compact chains, symlinks, excludes, and truncation', async () => {
    const dir = makeTemp('dsh-parity-tree-')
    mkdirSync(join(dir, 'Dir-A', 'only-sub'), { recursive: true })
    writeFileSync(join(dir, 'Dir-A', '.DS_Store'), 'junk')
    mkdirSync(join(dir, 'dir-b'))
    writeFileSync(join(dir, 'dir-b', 'one.txt'), '1')
    writeFileSync(join(dir, 'dir-b', 'two.txt'), '2')
    mkdirSync(join(dir, 'empty-dir'))
    mkdirSync(join(dir, 'lone-file'))
    writeFileSync(join(dir, 'lone-file', 'sole.txt'), 's')
    mkdirSync(join(dir, 'excluded-singleton', 'inner'), { recursive: true })
    mkdirSync(join(dir, 'excluded-singleton', 'node_modules'), { recursive: true })
    mkdirSync(join(dir, 'build', 'out'), { recursive: true })
    writeFileSync(join(dir, 'build', 'keep.ts'), 'k')
    mkdirSync(join(dir, 'deep', 'cache', 'tmp'), { recursive: true })
    writeFileSync(join(dir, 'A.txt'), 'A')
    writeFileSync(join(dir, 'a.txt'), 'a')
    writeFileSync(join(dir, 'B.txt'), 'B')
    writeFileSync(join(dir, '.env'), 'SECRET=1')
    writeFileSync(join(dir, 'debug.log'), 'log')
    writeFileSync(join(dir, '中文.txt'), 'utf8')
    if (canSymlink) {
      symlinkSync(join(dir, 'dir-b'), join(dir, 'link-dir'))
      symlinkSync(join(dir, 'a.txt'), join(dir, 'link-file'))
      symlinkSync(join(dir, 'nonexistent'), join(dir, 'broken-link'))
      mkdirSync(join(dir, 'link-only-wrapper'))
      symlinkSync(join(dir, 'dir-b'), join(dir, 'link-only-wrapper', 'only-link'))
    }

    const exclude = compileExcludePatterns([
'node_modules',
'*.log',
'build/out',
'**/cache/tmp',
], dir)

    const cases: Array<() => Promise<unknown>> = [
      () => listDirectory(dir, 1000),
      () => listDirectory(dir, 1000, exclude),
      () => listDirectory(join(dir, 'build'), 1000, exclude),
      () => listDirectory(join(dir, 'deep', 'cache'), 1000, exclude),
      () => listDirectory(dir, 3),
      () => listDirectory(dir, 3, exclude),
    ]

    for (const run of cases) {
      invalidateDirectoryCache()
      const nativeRes = await withNativeMode(true, run)
      invalidateDirectoryCache()
      const nodeRes = await withNativeMode(false, run)
      if ((nativeRes as { truncated: boolean }).truncated) {
        // When truncated, readdir order may slice different subsets across syscalls;
        // verify structural invariants and no compact marks.
        expect((nativeRes as { entries: unknown[] }).entries).toHaveLength((nodeRes as { entries: unknown[] }).entries.length)
        expect((nativeRes as { truncated: boolean }).truncated).toBe(true)
        expect((nodeRes as { truncated: boolean }).truncated).toBe(true)
      }
 else {
        expect(nativeRes).toEqual(nodeRes)
      }
    }

    // Missing directory error parity.
    const missing = join(dir, 'does-not-exist')
    const nativeErr = await withNativeMode(true, () => listDirectory(missing, 100)).catch((e: unknown) => e)
    const nodeErr = await withNativeMode(false, () => listDirectory(missing, 100)).catch((e: unknown) => e)
    expect(nativeErr).toMatchObject({ code: 'fs-error' })
    expect(nodeErr).toMatchObject({ code: 'fs-error' })
  })

  it('matches fs-search (plain + dispatch) across name queries, path fragments, noise dirs, symlinks, excludes, and budgets', async () => {
    const dir = makeTemp('dsh-parity-search-')
    mkdirSync(join(dir, 'src', 'utils'), { recursive: true })
    mkdirSync(join(dir, 'docs', 'records'), { recursive: true })
    mkdirSync(join(dir, 'empty-match-dir'), { recursive: true })
    mkdirSync(join(dir, 'third_party', 'pkg'), { recursive: true })
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true })
    mkdirSync(join(dir, '.git', 'objects'), { recursive: true })
    mkdirSync(join(dir, '.worktrees', 'wt1'), { recursive: true })
    mkdirSync(join(dir, 'target', 'release'), { recursive: true })
    writeFileSync(join(dir, 'README.md'), 'readme')
    writeFileSync(join(dir, '.env'), 'env')
    writeFileSync(join(dir, 'src', 'Index.TS'), 'index')
    writeFileSync(join(dir, 'src', 'utils', 'helper.ts'), 'helper')
    writeFileSync(join(dir, 'docs', 'records', 'exp1.md'), 'exp1')
    writeFileSync(join(dir, 'third_party', 'pkg', 'helper.ts'), 'tp')
    writeFileSync(join(dir, 'node_modules', 'pkg', 'helper.ts'), 'nm')
    writeFileSync(join(dir, '.git', 'objects', 'helper.ts'), 'git')
    writeFileSync(join(dir, '.worktrees', 'wt1', 'helper.ts'), 'wt')
    writeFileSync(join(dir, 'target', 'release', 'helper.ts'), 'tgt')
    writeFileSync(join(dir, 'a[b].ts'), 'lit')
    writeFileSync(join(dir, 'ab.ts'), 'decoy')
    writeFileSync(join(dir, 'debug.log'), 'log')
    if (canSymlink) {
      symlinkSync(dir, join(dir, 'loop-link'))
      symlinkSync(join(dir, 'src'), join(dir, 'src-link'))
      symlinkSync(join(dir, 'README.md'), join(dir, 'readme-link.md'))
      symlinkSync(join(dir, 'gone'), join(dir, 'dangling-link'))
    }

    const exclude = compileExcludePatterns(['third_party', '*.log'], dir)
    const queries = [
      'helper',
      'INDEX.TS',
      'utils',
      'empty-match-dir',
      'records/exp1',
      'docs/records',
      'a[b]',
      '.env',
      'link',
      '.git',
      'node_modules',
      '   ',
    ]

    for (const query of queries) {
      for (const opts of [
{},
{ exclude },
{ maxMatches: 2 },
{ maxVisited: 5 },
]) {
        const nativePlain = await withNativeMode(true, () => searchFilesPlain(dir, query, opts))
        const nodePlain = await withNativeMode(false, () => searchFilesPlain(dir, query, opts))
        expect(nativePlain, `searchFilesPlain(${query}, ${JSON.stringify(opts)})`).toEqual(nodePlain)
      }
    }

    // Dispatch parity against pure-Node plain walk (no external CLI dependency).
    setEngineHooks({
prober: async () => [],
})
    for (const query of [
'helper',
'utils',
'empty-match-dir',
'records/exp1',
'a[b]',
'link',
]) {
      // With hooks cleared, native dispatch runs parallel Rust walk.
      resetEngines()
      const nativeDispatch = await withNativeMode(true, () => searchFiles(dir, query, { exclude }))
      setEngineHooks({
prober: async () => [],
})
      const nodeDispatch = await withNativeMode(false, () => searchFiles(dir, query, { exclude }))
      expect(nativeDispatch, `searchFiles(${query})`).toEqual(nodeDispatch)
    }

    // Missing root parity.
    const missing = join(dir, 'missing-root')
    expect(await withNativeMode(true, () => searchFilesPlain(missing, 'x')))
      .toEqual(await withNativeMode(false, () => searchFilesPlain(missing, 'x')))
  })

  it('matches git discoverRepoRoots and status across unborn, dirty MM, rename, binary, upstream ahead/behind, merge/rebase, and truncation', async () => {
    // 1. Non-repo parity.
    const plain = makeTemp('dsh-parity-nonrepo-')
    expect(await withNativeMode(true, () => status(plain)))
      .toEqual(await withNativeMode(false, () => status(plain)))

    // 2. Multi-repo discovery parity (nested, embedded, worktree .git file, node_modules skipped, depth cap).
    const container = makeTemp('dsh-parity-container-')
    const repoA = join(container, 'alpha')
    const embedded = join(repoA, 'packages', 'sub-repo')
    const wtFake = join(container, 'beta', 'wt-repo')
    const inNm = join(repoA, 'node_modules', 'ignored-repo')
    const tooDeep = join(container, 'a', 'b', 'c', 'too-deep')
    mkdirSync(embedded, { recursive: true })
    mkdirSync(wtFake, { recursive: true })
    mkdirSync(inNm, { recursive: true })
    mkdirSync(tooDeep, { recursive: true })
    runGitSync(repoA, ['init', '-q'])
    runGitSync(embedded, ['init', '-q'])
    runGitSync(inNm, ['init', '-q'])
    runGitSync(tooDeep, ['init', '-q'])
    writeFileSync(join(wtFake, '.git'), 'gitdir: /tmp/nonexistent/worktrees/x\n')

    // Use two distinct container copies or direct native vs node check on fresh subpaths:
    const containerCopy = makeTemp('dsh-parity-container-b-')
    mkdirSync(join(containerCopy, 'alpha', 'packages', 'sub-repo'), { recursive: true })
    mkdirSync(join(containerCopy, 'beta', 'wt-repo'), { recursive: true })
    runGitSync(join(containerCopy, 'alpha'), ['init', '-q'])
    runGitSync(join(containerCopy, 'alpha', 'packages', 'sub-repo'), ['init', '-q'])
    writeFileSync(join(containerCopy, 'beta', 'wt-repo', '.git'), 'gitdir: /tmp/nonexistent/worktrees/x\n')

    const nativeRoots = await withNativeMode(true, () => repoRoots(container))
    const nodeRoots = await withNativeMode(false, () => repoRoots(containerCopy))
    expect(nativeRoots.map(p => p.slice(p.includes('alpha')
? p.indexOf('alpha')
: p.indexOf('beta'))))
      .toEqual(nodeRoots.map(p => p.slice(p.includes('alpha')
? p.indexOf('alpha')
: p.indexOf('beta'))))

    // 3. Full git.status parity: unborn -> tracked + upstream ahead/behind + MM + rename + binary + untracked nested dir -> detached -> merge conflict -> rebase.
    const scratch = makeTemp('dsh-parity-git-')
    const remote = join(scratch, 'remote.git')
    const repo = join(scratch, 'repo')
    mkdirSync(remote)
    mkdirSync(repo)
    runGitSync(remote, ['init', '-q', '--bare'])
    runGitSync(repo, ['init', '-q', '-b', 'main'])
    runGitSync(repo, ['config', 'core.autocrlf', 'false'])
    runGitSync(repo, ['config', 'diff.renames', 'true'])
    runGitSync(repo, ['config', 'status.renames', 'true'])
    writeFileSync(join(repo, 'unborn.txt'), 'hi\n')

    const assertStatusParity = async (label: string, target = repo): Promise<void> => {
      const nativeRes = await withNativeMode(true, () => status(target))
      const nodeRes = await withNativeMode(false, () => status(target))
      expect(nativeRes, label).toEqual(nodeRes)
    }

    await assertStatusParity('unborn HEAD with untracked file')

    // Initial commit + push to bare remote.
    writeFileSync(join(repo, 'both.txt'), 'one\ntwo\n')
    writeFileSync(join(repo, 'moved.txt'), 'same\n')
    writeFileSync(join(repo, 'del.txt'), 'gone\n')
    runGitSync(repo, ['add', '-A'])
    runGitSync(repo, ['commit', '-q', '-m', 'base'])
    runGitSync(repo, ['remote', 'add', 'origin', remote])
    runGitSync(repo, ['push', '-q', '-u', 'origin', 'main'])
    await assertStatusParity('clean tracked with upstream')

    // One commit ahead of upstream.
    writeFileSync(join(repo, 'ahead.txt'), 'ahead\n')
    runGitSync(repo, ['add', 'ahead.txt'])
    runGitSync(repo, ['commit', '-q', '-m', 'ahead commit'])
    await assertStatusParity('1 commit ahead of upstream')

    // Dirty tree: MM, staged rename, staged binary, deleted, untracked inside nested dir.
    writeFileSync(join(repo, 'both.txt'), 'one\ntwo\nthree\n')
    runGitSync(repo, ['add', 'both.txt'])
    writeFileSync(join(repo, 'both.txt'), 'one\ntwo\nthree\nfour\n')
    runGitSync(repo, ['mv', 'moved.txt', 'renamed.txt'])
    writeFileSync(join(repo, 'blob.bin'), Buffer.from([0, 1, 2, 0, 3, 4]))
    runGitSync(repo, ['add', 'blob.bin'])
    runGitSync(repo, ['rm', '-q', 'del.txt'])
    mkdirSync(join(repo, 'newdir', 'sub'), { recursive: true })
    writeFileSync(join(repo, 'newdir', 'sub', 'leaf.ts'), 'leaf\n')
    await assertStatusParity('dirty MM + rename + binary + delete + nested untracked')

    // Reset and test detached HEAD.
    runGitSync(repo, ['reset', '-q', '--hard', 'HEAD'])
    runGitSync(repo, ['clean', '-qfd'])
    runGitSync(repo, ['checkout', '-q', '--detach'])
    await assertStatusParity('detached HEAD')

    // Merge conflict + rebase operation parity.
    runGitSync(repo, ['checkout', '-q', 'main'])
    runGitSync(repo, ['branch', 'topic'])
    writeFileSync(join(repo, 'both.txt'), 'main side\n')
    runGitSync(repo, ['commit', '-q', '-am', 'main edit'])
    runGitSync(repo, ['checkout', '-q', 'topic'])
    writeFileSync(join(repo, 'both.txt'), 'topic side\n')
    runGitSync(repo, ['commit', '-q', '-am', 'topic edit'])

    expect(() => runGitSync(repo, ['merge', '--no-edit', 'main'])).toThrow()
    await assertStatusParity('merge conflict')
    runGitSync(repo, ['merge', '--abort'])

    expect(() => runGitSync(repo, ['rebase', 'main'])).toThrow()
    await assertStatusParity('rebase conflict')
    runGitSync(repo, ['rebase', '--abort'])

    // Truncation limit parity (> 2000 untracked files).
    const huge = makeTemp('dsh-parity-git-huge-')
    runGitSync(huge, ['init', '-q'])
    const many = join(huge, 'many')
    mkdirSync(many)
    for (let i = 0; i <= 2_005; i += 1) writeFileSync(join(many, `f${i}.txt`), 'x')
    const nativeHuge = await withNativeMode(true, () => status(huge))
    const nodeHuge = await withNativeMode(false, () => status(huge))
    expect(nativeHuge.truncated).toBe(true)
    expect(nodeHuge.truncated).toBe(true)
    expect(nativeHuge.entries).toHaveLength(2_000)
    expect(nodeHuge.entries).toHaveLength(2_000)
  })

  it('matches across adversarial fs-tree, fs-search, and exclude edge cases (UTF-8 char boundaries, ancestor exclude root, symlink cycles, non-UTF-8, non-finite limits)', async () => {
    const root = makeTemp('dsh-parity-edge-fs-')

    // Multi-byte UTF-8 directory name whose byte length intersects exclude.root length
    // (regression for slice-on-non-char-boundary panic).
    const excludeProj = compileExcludePatterns(['build/out'], join(root, 'proj'))
    const cjkDir = join(root, '中文目录')
    mkdirSync(cjkDir, { recursive: true })
    writeFileSync(join(cjkDir, 'a.txt'), 'a')
    invalidateDirectoryCache()
    const cjkNative = await withNativeMode(true, () => listDirectory(cjkDir, 100, excludeProj))
    invalidateDirectoryCache()
    const cjkNode = await withNativeMode(false, () => listDirectory(cjkDir, 100, excludeProj))
    expect(cjkNative).toEqual(cjkNode)

    // exclude.root is an ancestor of search root: path-anchored patterns must still apply.
    const subRoot = join(root, 'packages', 'sub')
    mkdirSync(join(subRoot, 'secret'), { recursive: true })
    writeFileSync(join(subRoot, 'secret', 'hit.txt'), 's')
    writeFileSync(join(subRoot, 'keep-hit.txt'), 'k')
    const ancestorExclude = compileExcludePatterns(['packages/sub/secret'], root)
    expect(await withNativeMode(true, () => searchFilesPlain(subRoot, 'hit', { exclude: ancestorExclude })))
      .toEqual(await withNativeMode(false, () => searchFilesPlain(subRoot, 'hit', { exclude: ancestorExclude })))
    resetEngines()
    const nativeSubDispatch = await withNativeMode(true, () => searchFiles(subRoot, 'hit', { exclude: ancestorExclude }))
    setEngineHooks({
prober: async () => [],
})
    const nodeSubDispatch = await withNativeMode(false, () => searchFiles(subRoot, 'hit', { exclude: ancestorExclude }))
    expect(nativeSubDispatch).toEqual(nodeSubDispatch)

    // Non-finite and zero limits fall back / bound safely without N-API TypeError.
    invalidateDirectoryCache()
    expect(await withNativeMode(true, () => listDirectory(cjkDir, 0)))
      .toEqual(await withNativeMode(false, () => listDirectory(cjkDir, 0)))
    invalidateDirectoryCache()
    expect(await withNativeMode(true, () => listDirectory(cjkDir, Infinity)))
      .toEqual(await withNativeMode(false, () => listDirectory(cjkDir, Infinity)))
    expect(await withNativeMode(true, () => searchFilesPlain(subRoot, 'hit', { maxMatches: Infinity })))
      .toEqual(await withNativeMode(false, () => searchFilesPlain(subRoot, 'hit', { maxMatches: Infinity })))

    // Symlink cycles must never loop or crash in either listDirectory or searchFilesPlain.
    if (canSymlink) {
      const cyc = join(root, 'cycles')
      mkdirSync(cyc)
      symlinkSync('b', join(cyc, 'a'))
      symlinkSync('a', join(cyc, 'b'))
      symlinkSync('.', join(cyc, 'self'))
      invalidateDirectoryCache()
      expect(await withNativeMode(true, () => listDirectory(cyc, 100)))
        .toEqual(await withNativeMode(false, () => listDirectory(cyc, 100)))
      expect(await withNativeMode(true, () => searchFilesPlain(cyc, 'a')))
        .toEqual(await withNativeMode(false, () => searchFilesPlain(cyc, 'a')))
    }

    // Non-UTF-8 filenames on Linux must fall back cleanly to Node instead of throwing fs-error.
    if (process.platform === 'linux') {
      const nonUtf8Dir = join(root, 'non-utf8')
      mkdirSync(nonUtf8Dir)
      writeFileSync(join(nonUtf8Dir, 'good.txt'), 'ok')
      writeFileSync(Buffer.concat([
Buffer.from(`${nonUtf8Dir}/bad-`),
Buffer.from([0xFF, 0xFE]),
Buffer.from('.txt'),
]), 'bad')
      invalidateDirectoryCache()
      const nativeNonUtf8 = await withNativeMode(true, () => listDirectory(nonUtf8Dir, 100))
      invalidateDirectoryCache()
      const nodeNonUtf8 = await withNativeMode(false, () => listDirectory(nonUtf8Dir, 100))
      expect(nativeNonUtf8).toEqual(nodeNonUtf8)
    }
  })

  it('matches across adversarial git status edge cases (rm --cached, add -N, typechange, worktree, submodule, CRLF, special filenames, filter attributes, bare/dot-git)', async () => {
    const scratch = makeTemp('dsh-parity-edge-git-')
    const assertStatusParity = async (label: string, target: string): Promise<void> => {
      const nativeRes = await withNativeMode(true, () => status(target))
      const nodeRes = await withNativeMode(false, () => status(target))
      expect(nativeRes, label).toEqual(nodeRes)
    }

    // 1. git rm --cached (emits both D  and ??)
    const rCached = join(scratch, 'rm-cached')
    mkdirSync(rCached)
    runGitSync(rCached, ['init', '-q', '-b', 'main'])
    writeFileSync(join(rCached, 'a.txt'), 'line1\nline2\n')
    runGitSync(rCached, ['add', 'a.txt'])
    runGitSync(rCached, ['commit', '-q', '-m', 'init'])
    runGitSync(rCached, ['rm', '--cached', '-q', 'a.txt'])
    await assertStatusParity('git rm --cached', rCached)

    // 2. git add -N (intent-to-add)
    const rIta = join(scratch, 'ita')
    mkdirSync(rIta)
    runGitSync(rIta, ['init', '-q', '-b', 'main'])
    writeFileSync(join(rIta, 'base.txt'), 'base\n')
    runGitSync(rIta, ['add', 'base.txt'])
    runGitSync(rIta, ['commit', '-q', '-m', 'init'])
    writeFileSync(join(rIta, 'ita.txt'), 'hello\nworld\n')
    runGitSync(rIta, ['add', '-N', 'ita.txt'])
    await assertStatusParity('git add -N', rIta)

    // 3. Typechange (file <-> symlink, unstaged & staged)
    if (canSymlink) {
      const rTc = join(scratch, 'typechange')
      mkdirSync(rTc)
      runGitSync(rTc, ['init', '-q', '-b', 'main'])
      writeFileSync(join(rTc, 'target.txt'), 't\n')
      writeFileSync(join(rTc, 'tc.txt'), 'old1\nold2\n')
      symlinkSync('target.txt', join(rTc, 'sym.txt'))
      runGitSync(rTc, ['add', '.'])
      runGitSync(rTc, ['commit', '-q', '-m', 'init'])
      unlinkSync(join(rTc, 'tc.txt'))
      symlinkSync('target.txt', join(rTc, 'tc.txt'))
      unlinkSync(join(rTc, 'sym.txt'))
      writeFileSync(join(rTc, 'sym.txt'), 'now\na\nregular\nfile\n')
      await assertStatusParity('typechange unstaged', rTc)
      runGitSync(rTc, ['add', 'tc.txt', 'sym.txt'])
      await assertStatusParity('typechange staged', rTc)
    }

    // 4. Linked worktree, gone upstream, embedded untracked repo, mode-only chmod, special names
    const rMain = join(scratch, 'main-repo')
    const rBare = join(scratch, 'bare-remote.git')
    mkdirSync(rMain)
    mkdirSync(rBare)
    runGitSync(rBare, ['init', '-q', '--bare'])
    runGitSync(rMain, ['init', '-q', '-b', 'main'])
    writeFileSync(join(rMain, 'x.txt'), 'x\n')
    writeFileSync(join(rMain, 'run.sh'), '#!/bin/sh\n')
    runGitSync(rMain, ['add', '.'])
    runGitSync(rMain, ['commit', '-q', '-m', 'init'])
    runGitSync(rMain, ['remote', 'add', 'origin', rBare])
    runGitSync(rMain, ['push', '-q', '-u', 'origin', 'main'])
    runGitSync(rMain, ['update-ref', '-d', 'refs/remotes/origin/main'])
    await assertStatusParity('gone upstream tracking ref', rMain)

    const wtDir = join(scratch, 'linked-wt')
    runGitSync(rMain, [
'worktree',
'add',
'-q',
'-b',
'wt-branch',
wtDir,
])
    writeFileSync(join(wtDir, 'x.txt'), 'x\nedited\n')
    await assertStatusParity('linked worktree status', wtDir)

    const embedded = join(rMain, 'embedded')
    mkdirSync(embedded)
    runGitSync(embedded, ['init', '-q', '-b', 'main'])
    writeFileSync(join(embedded, 'inner.txt'), 'i\n')
    if (process.platform !== 'win32')
chmodSync(join(rMain, 'run.sh'), 0o755)
    writeFileSync(join(rMain, '-dash [1] 中文.txt'), 'special\n')
    runGitSync(rMain, ['add', '--', '-dash [1] 中文.txt'])
    await assertStatusParity('embedded repo + mode change + special filename', rMain)

    // Bare repo and inside .git administrative directory
    await assertStatusParity('bare repo', rBare)
    await assertStatusParity('inside .git dir', join(rMain, '.git'))

    // Symlinked cwd pointing to a repo
    if (canSymlink) {
      const symCwd = join(scratch, 'sym-wt')
      symlinkSync(wtDir, symCwd)
      await assertStatusParity('symlinked cwd status', symCwd)
    }

    // 5. CRLF + core.autocrlf=true and .gitattributes filter=
    const rCrlf = join(scratch, 'crlf')
    mkdirSync(rCrlf)
    runGitSync(rCrlf, ['init', '-q', '-b', 'main'])
    runGitSync(rCrlf, ['config', 'core.autocrlf', 'true'])
    writeFileSync(join(rCrlf, '.gitattributes'), '*.dat filter=custom\n')
    writeFileSync(join(rCrlf, 'win.txt'), 'a\r\nb\r\n')
    writeFileSync(join(rCrlf, 'a.dat'), 'one\n')
    runGitSync(rCrlf, ['add', '.'])
    runGitSync(rCrlf, ['commit', '-q', '-m', 'init'])
    writeFileSync(join(rCrlf, 'win.txt'), 'a\r\nb\r\nc\r\n')
    writeFileSync(join(rCrlf, 'a.dat'), 'one\ntwo\n')
    await assertStatusParity('CRLF + .gitattributes filter=', rCrlf)

    // 6. Submodule (.gitmodules)
    const rSubSrc = join(scratch, 'sub-src')
    mkdirSync(rSubSrc)
    runGitSync(rSubSrc, ['init', '-q', '-b', 'main'])
    writeFileSync(join(rSubSrc, 's.txt'), 's\n')
    runGitSync(rSubSrc, ['add', '.'])
    runGitSync(rSubSrc, ['commit', '-q', '-m', 'sub'])
    const rParent = join(scratch, 'sub-parent')
    mkdirSync(rParent)
    runGitSync(rParent, ['init', '-q', '-b', 'main'])
    writeFileSync(join(rParent, 'm.txt'), 'm\n')
    runGitSync(rParent, ['add', '.'])
    runGitSync(rParent, ['commit', '-q', '-m', 'main'])
    runGitSync(rParent, [
'-c',
'protocol.file.allow=always',
'submodule',
'add',
'-q',
rSubSrc,
'deps/sub',
])
    await assertStatusParity('submodule staged', rParent)
    runGitSync(rParent, ['commit', '-q', '-m', 'add sub'])
    writeFileSync(join(rParent, 'deps', 'sub', 's.txt'), 'dirty\n')
    await assertStatusParity('submodule dirty', rParent)
  })
})

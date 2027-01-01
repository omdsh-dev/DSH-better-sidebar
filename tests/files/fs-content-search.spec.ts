import type { ChildProcess } from 'node:child_process'
import type { EngineProbe } from '../../src/host/fs/search-engines.ts'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
/**
 * File-content search (issue #1498): the Host-side literal search behind the
 * Files panel's content mode. It is a separate, read-only contract from the
 * name search (`fs.search`): ripgrep runs with `--json`, the stream is parsed
 * into grouped `{ files: [{ path, lines: [{ line, text }] }] }`, and the
 * normalisation/budget/exclude/cancel behaviour is pinned here with injected
 * children (CI machines do not ship rg, so no test depends on one).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileExcludePatterns } from '../../src/host/fs/exclude-patterns.ts'
import { ContentSearchUnavailableError, searchFileContents } from '../../src/host/fs/fs-content-search.ts'
import {
  EngineAbortedError,
  resetEngines,
  rgContentArgv,
  runContentEngine,
  setEngineHooks,
} from '../../src/host/fs/search-engines.ts'
import { removeTree } from '../temp-tree.ts'

const rgProbe: EngineProbe = { engine: 'rg', binary: '/fake/rg' }

interface FakeChild {
  child: ChildProcess
  stdout: PassThrough
  stderr: PassThrough
  emit: (event: string, arg?: unknown) => void
  kill: ReturnType<typeof vi.fn>
}

/** A scripted rg child: PassThrough pipes plus a hand-driven event registry. */
function fakeChild(): FakeChild {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const listeners = new Map<string, Array<(arg?: unknown) => void>>()
  const kill = vi.fn(() => true)
  const child = {
    stdout,
    stderr,
    kill,
    once(event: string, listener: (arg?: unknown) => void): ChildProcess {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return child as unknown as ChildProcess
    },
  }
  const emit = (event: string, arg?: unknown): void => {
    for (const listener of listeners.get(event) ?? []) listener(arg)
  }
  return {
    child: child as unknown as ChildProcess,
    stdout,
    stderr,
    emit,
    kill,
  }
}

/** Write then end a stream and wait for readline to consume the trailing line. */
async function feed(stream: PassThrough, text: string): Promise<void> {
  const ended = new Promise<void>((resolve) => { stream.once('end', resolve) })
  stream.write(text)
  stream.end()
  await ended
  await new Promise<void>((resolve) => { setImmediate(resolve) })
}

/** One rg --json match event. */
function match(path: string, line: number, text: string, field: 'text' | 'bytes' = 'text'): string {
  const encoded = field === 'bytes'
    ? {
      bytes: Buffer.from(path, 'utf8').toString('base64'),
    }
    : { text: path }
  const lineField = field === 'bytes'
    ? {
      bytes: Buffer.from(text, 'utf8').toString('base64'),
    }
    : { text }
  return JSON.stringify({
    type: 'match',
    data: {
      path: encoded,
      lines: lineField,
      line_number: line,
      absolute_offset: 0,
      submatches: [],
    },
  })
}

/** Write match events (one per line) and finish stdout. */
async function feedMatches(fake: FakeChild, events: readonly string[]): Promise<void> {
  await feed(fake.stdout, `${events.join('\n')}\n`)
}

describe('rgContentArgv', () => {
  it('builds a literal, hidden-aware, gitignore-respecting JSON search', () => {
    const args = rgContentArgv('missing [cred] | $x')
    expect(args).toContain('--json')
    expect(args).toContain('--hidden')
    expect(args).toContain('--fixed-strings')
    expect(args).toContain('--ignore-case')
    expect(args).toContain('--no-require-git')
    expect(args).toContain('--path-separator')
    expect(args).not.toContain('--no-ignore')
    // Noise directories are excluded with the same names as the name search.
    for (const name of ['.git', 'node_modules', '.pnpm-store']) {
      expect(args).toContain(`!**/${name}/**`)
      expect(args).toContain(`!**/${name}`)
    }
    // The query is a positional after `--` and arrives byte-for-byte: regex
    // metacharacters must never become options or patterns.
    const marker = args.indexOf('--')
    expect(marker).toBeGreaterThan(-1)
    expect(args.slice(marker)).toEqual(['--', 'missing [cred] | $x', '.'])
  })
})

describe('content search stream', () => {
  beforeEach(() => {
    resetEngines()
  })

  afterEach(() => {
    resetEngines()
  })

  it('parses grouped JSON matches, sorts paths and lines, and strips line endings', async () => {
    const fake = fakeChild()
    let seenArgs: readonly string[] | undefined
    let seenCwd: string | undefined
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: (_binary, argv, options) => {
        seenArgs = argv
        seenCwd = options.cwd
        return fake.child
      },
    })
    const pending = runContentEngine(rgProbe, '/workspace', 'needle')
    // The JSON protocol also emits begin/end/summary and (on broken stdout)
    // junk lines: all of them are ignored, only match events reach the result.
    const junk = JSON.stringify({
      type: 'begin',
      path: { text: 'src/a.ts' },
    })
    fake.stdout.write(`${junk}\nnot json\n`)
    await feedMatches(fake, [
      match('src/b.ts', 1, 'needle b\n'),
      match('src/a.ts', 12, 'first needle line\n'),
      match('src/a.ts', 3, 'third needle line\r\n'),
      match('docs/a[b] (1).md', 4, '中文 needle\n'),
    ])
    fake.emit('close', 0)
    const result = await pending
    expect(seenCwd).toBe('/workspace')
    expect(seenArgs).toEqual(rgContentArgv('needle'))
    expect(result).toEqual({
      files: [
        {
          path: 'docs/a[b] (1).md',
          lines: [
            { line: 4, text: '中文 needle' },
          ],
        },
        {
          path: 'src/a.ts',
          lines: [
            { line: 3, text: 'third needle line' },
            { line: 12, text: 'first needle line' },
          ],
        },
        {
          path: 'src/b.ts',
          lines: [
            { line: 1, text: 'needle b' },
          ],
        },
      ],
      truncated: false,
    })
  })

  it('decodes rg byte fields and bounds long preview lines', async () => {
    const fake = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const pending = runContentEngine(rgProbe, '/workspace', 'x', { maxLineLength: 10 })
    await feedMatches(fake, [
      match('src/bytes.ts', 2, '0123456789abcdef\n', 'bytes'),
      match('src/long.ts', 4, 'short\n'),
    ])
    fake.emit('close', 0)
    expect(await pending).toEqual({
      files: [
        {
          path: 'src/bytes.ts',
          lines: [
            { line: 2, text: '0123456789…' },
          ],
        },
        {
          path: 'src/long.ts',
          lines: [
            { line: 4, text: 'short' },
          ],
        },
      ],
      truncated: false,
    })
  })

  it('drops paths outside the root-relative contract', async () => {
    const fake = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const pending = runContentEngine(rgProbe, '/workspace', 'x')
    await feedMatches(fake, [
      match('../outside.ts', 1, 'x'),
      match('/etc/passwd', 1, 'x'),
      match('C:\\\\Windows\\\\win.ini', 1, 'x'),
      match('src/kept.ts', 1, 'x'),
    ])
    fake.emit('close', 0)
    expect(await pending).toEqual({
      files: [
        {
          path: 'src/kept.ts',
          lines: [
            { line: 1, text: 'x' },
          ],
        },
      ],
      truncated: false,
    })
  })

  it('stops with truncated: true when the matching-line budget is exceeded', async () => {
    const fake = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const pending = runContentEngine(rgProbe, '/workspace', 'x', { maxMatches: 2, maxFiles: 10 })
    await feedMatches(fake, [
      match('src/a.ts', 1, 'x'),
      match('src/a.ts', 2, 'x'),
      match('src/a.ts', 3, 'x'),
    ])
    fake.emit('close', 0)
    expect(await pending).toEqual({
      files: [
        {
          path: 'src/a.ts',
          lines: [
            { line: 1, text: 'x' },
            { line: 2, text: 'x' },
          ],
        },
      ],
      truncated: true,
    })
    expect(fake.kill).toHaveBeenCalled()
  })

  it('stops with truncated: true when the matching-file budget is exceeded', async () => {
    const fake = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const pending = runContentEngine(rgProbe, '/workspace', 'x', { maxMatches: 10, maxFiles: 1 })
    await feedMatches(fake, [
      match('src/a.ts', 1, 'x'),
      match('src/b.ts', 1, 'x'),
    ])
    fake.emit('close', 0)
    expect(await pending).toEqual({
      files: [
        {
          path: 'src/a.ts',
          lines: [
            { line: 1, text: 'x' },
          ],
        },
      ],
      truncated: true,
    })
    expect(fake.kill).toHaveBeenCalled()
  })

  it('drops excluded paths before they consume the result budget', async () => {
    const fake = fakeChild()
    const exclude = compileExcludePatterns(['ignored.ts'], '/workspace')!
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const pending = searchFileContents('/workspace', 'x', {
      exclude,
      maxMatches: 1,
      maxFiles: 1,
    })
    await feedMatches(fake, [
      match('ignored.ts', 1, 'x'),
      match('src/kept.ts', 1, 'x'),
    ])
    fake.emit('close', 0)
    expect(await pending).toEqual({
      files: [
        {
          path: 'src/kept.ts',
          lines: [
            { line: 1, text: 'x' },
          ],
        },
      ],
      truncated: false,
    })
  })

  it('treats exit code 1 as an empty successful search and reports exit 2 with stderr', async () => {
    const fake = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const empty = runContentEngine(rgProbe, '/workspace', 'x')
    fake.emit('close', 1)
    await expect(empty).resolves.toEqual({ files: [], truncated: false })

    const failed = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => failed.child,
    })
    const rejected = runContentEngine(rgProbe, '/workspace', 'x')
    failed.stderr.write('regex parse error\n')
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    failed.emit('close', 2)
    await expect(rejected).rejects.toThrow(/regex parse error/u)
  })

  it('keeps collected matches when exit code 2 also reports an error', async () => {
    const fake = fakeChild()
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => fake.child,
    })
    const pending = runContentEngine(rgProbe, '/workspace', 'x')
    await feedMatches(fake, [
      match('src/a.ts', 1, 'x'),
    ])
    fake.stderr.write('permission denied reading other dir\n')
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    fake.emit('close', 2)
    await expect(pending).resolves.toEqual({
      files: [
        {
          path: 'src/a.ts',
          lines: [
            { line: 1, text: 'x' },
          ],
        },
      ],
      truncated: false,
    })
  })

  it('cancels by killing the child and rejects with AbortError', async () => {
    const fake = fakeChild()
    let spawned = false
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => { spawned = true; return fake.child },
    })
    const controller = new AbortController()
    const pending = runContentEngine(rgProbe, '/workspace', 'x', { signal: controller.signal })
    expect(spawned).toBe(true)
    controller.abort()
    await expect(pending).rejects.toBeInstanceOf(EngineAbortedError)
    expect(fake.kill).toHaveBeenCalled()

    // An already-aborted signal never spawns at all.
    const never = fakeChild()
    let spawnCount = 0
    setEngineHooks({
      prober: async () => [rgProbe],
      spawner: () => { spawnCount += 1; return never.child },
    })
    const aborted = new AbortController()
    aborted.abort()
    const rejected = runContentEngine(rgProbe, '/workspace', 'x', { signal: aborted.signal })
    await expect(rejected).rejects.toBeInstanceOf(EngineAbortedError)
    expect(spawnCount).toBe(0)
  })
})

describe('searchFileContents dispatch', () => {
  beforeEach(() => {
    resetEngines()
  })

  afterEach(() => {
    resetEngines()
  })

  it('rejects with a typed unavailable error when no working ripgrep exists', async () => {
    setEngineHooks({
      prober: async () => [],
    })
    await expect(searchFileContents('/workspace', 'x')).rejects.toBeInstanceOf(ContentSearchUnavailableError)
  })

  it('an empty or whitespace query matches nothing without probing', async () => {
    let probed = false
    setEngineHooks({
      prober: async () => { probed = true; return [rgProbe] },
    })
    await expect(searchFileContents('/workspace', '   ')).resolves.toEqual({ files: [], truncated: false })
    expect(probed).toBe(false)
  })

  it('answers empty without spawning when the query is trimmed to nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-sidebar-content-search-'))
    try {
      writeFileSync(join(dir, 'a.ts'), 'needle\n')
      let spawnCount = 0
      setEngineHooks({
        prober: async () => [rgProbe],
        spawner: () => {
          spawnCount += 1
          const fake = fakeChild()
          fake.emit('close', 1)
          return fake.child
        },
      })
      await expect(searchFileContents(dir, '\t ')).resolves.toEqual({ files: [], truncated: false })
      expect(spawnCount).toBe(0)
    }
    finally {
      removeTree(dir)
    }
  })
})

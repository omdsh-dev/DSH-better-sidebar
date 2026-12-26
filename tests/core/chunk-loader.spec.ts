/**
 * Chunk-loader tests: the typed request for package-local chunks.
 *
 * Production chunks are loaded through the host factory's `require.async`.
 * These tests use the test registry to pin load/retry behavior without a
 * real DSH page, and reject unknown or path-like chunk names.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadChunk, registerChunkForTests, resetChunks } from '../../src/client/shell/chunk-loader.ts'

beforeEach(() => {
  resetChunks()
  delete (globalThis as Record<string, unknown>).require
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetChunks()
})

describe('test-registry path (component / descriptor tests)', () => {
  it('returns the registered chunk exports, loading once even for concurrent callers', async () => {
    let calls = 0
    registerChunkForTests('editor', async () => {
      calls += 1
      return { TextEditor: 'text-editor' }
    })
    const [a, b, c] = await Promise.all([
      loadChunk('editor'),
      loadChunk('editor'),
      loadChunk('editor'),
    ])
    expect(a).toEqual({ TextEditor: 'text-editor' })
    expect(b).toBe(a)
    expect(c).toBe(a)
    expect(calls).toBe(1)
    expect(await loadChunk('editor')).toBe(a)
    expect(calls).toBe(1)
  })

  it('a failed load clears the cache so the next call retries', async () => {
    let calls = 0
    registerChunkForTests('locale', async () => {
      calls += 1
      if (calls === 1)
        throw new Error('boom')
      return { localeDicts: 'locale-dicts' }
    })
    await expect(loadChunk('locale')).rejects.toThrow('boom')
    await expect(loadChunk('locale')).resolves.toEqual({ localeDicts: 'locale-dicts' })
    expect(calls).toBe(2)
  })
})

describe('host module-system path', () => {
  it('fails clearly when the host require is unavailable', async () => {
    await expect(loadChunk('editor')).rejects.toThrow('require.async')
  })

  it('rejects unknown and path-like chunk names without calling the host loader', async () => {
    const host = vi.fn(async () => ({}))
    vi.stubGlobal('require', { async: host })
    const names = [
      'nope',
      '../client.editor.js',
      'client.editor.js',
      'editor/../../client.editor.js',
    ]
    for (const name of names) {
      await expect(loadChunk(name as never)).rejects.toThrow('unknown lazy chunk')
    }
    expect(host).not.toHaveBeenCalled()
  })
})

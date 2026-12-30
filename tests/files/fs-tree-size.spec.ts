import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { invalidateDirectoryCache, listDirectory } from '../../src/host/fs/fs-tree.ts'
import { removeTree } from '../temp-tree.ts'

describe('fs-tree file sizes', () => {
  const roots: string[] = []
  afterEach(() => {
    invalidateDirectoryCache()
    while (roots.length > 0) removeTree(roots.pop()!)
  })

  it('includes exact file sizes, including zero, but not directory sizes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-sidebar-size-'))
    roots.push(dir)
    writeFileSync(join(dir, 'data.bin'), Buffer.from([1, 2, 3, 4, 5]))
    writeFileSync(join(dir, 'empty.txt'), '')
    mkdirSync(join(dir, 'folder'))

    const listing = await listDirectory(dir)
    expect(listing.entries.find(entry => entry.name === 'data.bin')?.size).toBe(5)
    expect(listing.entries.find(entry => entry.name === 'empty.txt')?.size).toBe(0)
    expect(listing.entries.find(entry => entry.name === 'folder')?.size).toBeUndefined()
    // Size is part of the cached listing, alongside the row data.
    expect(await listDirectory(dir)).toBe(listing)
  })
})

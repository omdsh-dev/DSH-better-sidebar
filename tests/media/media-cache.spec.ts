/**
 * The bounded memo behind the session media catalogue.
 *
 * Why these are tested at all: the steady-state rule says every module-level
 * map must have a stated bound, and a cache whose bound is only asserted in
 * prose rots into an unbounded one. Each case pins an invariant that has a
 * real failure mode:
 *
 *  - the TTL is what makes an appended image show up on the next refresh, so
 *    an entry that never expires is a broken refresh button;
 *  - the bound is what keeps a long-lived page from growing forever.
 */
import { describe, expect, it } from 'vitest'
import {
  CATALOGUE_CACHE_MAX,
  CATALOGUE_TTL_MS,
  createMediaCaches,
  TtlCache,
} from '../../src/host/media/media-cache.ts'

describe('ttlCache', () => {
  it('answers a fresh entry and forgets it once the TTL passes', () => {
    let now = 1_000
    const cache = new TtlCache<string>(10, 100, () => now)
    cache.set('a', 'first')
    expect(cache.get('a')).toBe('first')
    now += 99
    expect(cache.get('a')).toBe('first')
    now += 1
    // Expired AT the TTL, not after it: a reader's refresh must see the new
    // answer at the first moment the TTL promises.
    expect(cache.get('a')).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  it('evicts the oldest write past its bound, never the newest', () => {
    const cache = new TtlCache<number>(3, 60_000)
    for (const key of ['a', 'b', 'c']) cache.set(key, 1)
    expect(cache.size).toBe(3)
    cache.set('d', 4)
    expect(cache.size).toBe(3)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('d')).toBe(4)
  })

  it('treats a rewrite as the newest entry', () => {
    const cache = new TtlCache<number>(2, 60_000)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.set('a', 3)
    cache.set('c', 4)
    expect(cache.get('a')).toBe(3)
    expect(cache.get('b')).toBeUndefined()
  })

  it('drops everything on clear (the mount teardown)', () => {
    const cache = new TtlCache<number>(10, 60_000)
    cache.set('a', 1)
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.get('a')).toBeUndefined()
  })

  it('ages an entry out on read, not only on the next write', () => {
    let now = 0
    const cache = new TtlCache<boolean>(10, 50, () => now)
    cache.set('gone', true)
    now = 500
    expect(cache.get('gone')).toBeUndefined()
    expect(cache.size).toBe(0)
  })
})

describe('createMediaCaches', () => {
  it('hands out an independent bounded catalogue cache per mount', () => {
    const caches = createMediaCaches()
    expect(caches.catalogue.max).toBe(CATALOGUE_CACHE_MAX)
    expect(caches.catalogue.ttlMs).toBe(CATALOGUE_TTL_MS)
    // A fresh cache starts empty, so two mounts never share an answer.
    const other = createMediaCaches()
    caches.catalogue.set('k', true)
    expect(other.catalogue.get('k')).toBeUndefined()
  })
})

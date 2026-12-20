/**
 * The bounded memo behind the session media catalogue.
 *
 * The fold is not free: on the largest session on this machine it decodes
 * ~2.3 MB of compressed log. Opening the page, refreshing it, or polling a
 * live conversation must not re-decode the whole history every time, so one
 * folded catalogue is cached per session and invalidated by the live session's
 * own `seq`. A detached session has no cursor, so it rides the TTL alone.
 *
 * Why this module and not a closure inside the routes: the bounds are the
 * interesting part (the repo's steady-state rule requires every module-level
 * map to have one) and they are testable on their own.
 */

/** How long one folded catalogue answers repeat reads (ms). */
export const CATALOGUE_TTL_MS = 5_000

/** Bound on the per-session catalogue cache (open sessions, not files). */
export const CATALOGUE_CACHE_MAX = 8

/** One cached value with the moment it was stored. */
interface Stamped<T> {
  at: number
  value: T
}

/**
 * A bounded map with a per-entry TTL.
 *
 * Eviction is insertion-ordered (the oldest write goes first), which is all a
 * cache of this size needs: every hit answers the same question for the same
 * key, so a hit refreshes nothing and a miss is a cheap recompute.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, Stamped<T>>()

  /**
   * @param max - most entries kept at once.
   * @param ttlMs - how long one entry stays fresh.
   * @param now - clock (injectable so a spec can age entries without sleeping).
   */
  constructor(
    readonly max: number,
    readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The fresh value for one key, or undefined when it is missing or expired.
   * @param key - the cache key.
   * @returns the stored value while it is younger than the TTL.
   */
  get(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined)
      return undefined
    if (this.now() - entry.at >= this.ttlMs) {
      this.entries.delete(key)
      return undefined
    }
    return entry.value
  }

  /**
   * Store one value, evicting the oldest entries past the bound.
   * @param key - the cache key.
   * @param value - the value to memoize.
   */
  set(key: string, value: T): void {
    this.entries.delete(key)
    this.entries.set(key, {
      at: this.now(),
      value,
    })
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next()
      if (oldest.done === true)
        break
      this.entries.delete(oldest.value)
    }
  }

  /** Drop every entry (a spec's reset, or the mount teardown). */
  clear(): void {
    this.entries.clear()
  }

  /** How many entries are held right now. */
  get size(): number {
    return this.entries.size
  }
}

/** The memos one plugin mount owns. */
export interface MediaCaches {
  /** Folded catalogues, keyed by session id (invalidated by the live `seq`). */
  catalogue: TtlCache<unknown>
}

/**
 * Create one mount's cache set.
 *
 * Owned by the MOUNT rather than the module on purpose: a module-level map
 * would be shared by every `apply()` in one process (two mounts in a test
 * process would answer each other's sessions), and the repo's steady-state
 * rule wants each of these to have a stated bound and a single owner.
 * @returns fresh, bounded caches.
 */
export function createMediaCaches(): MediaCaches {
  return {
    catalogue: new TtlCache<unknown>(CATALOGUE_CACHE_MAX, CATALOGUE_TTL_MS),
  }
}

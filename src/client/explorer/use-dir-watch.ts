/**
 * Live refresh for the file tree.
 *
 * The tree lists a folder when it is expanded and caches the level, so
 * anything written outside the plugin — a build, a formatter, the model's own
 * `bash` — stayed invisible until the reader refreshed. DSH 0.1.7 gave its own
 * tree per-directory watching; this plugin owns its tree (it took the `files`
 * kind over), so it carries its own.
 *
 * One socket per session, open for as long as the tree is mounted AND visible.
 * The client announces the folders it has expanded and the host watches
 * exactly those; every notice names a directory whose listing is stale, and
 * the tree drops that one cached level and re-lists it. Folders the reader
 * collapsed are un-watched, so a long session does not accumulate handles.
 *
 * The host keeps every visited tab body mounted, so an un-gated watcher would
 * keep one socket (and its own set of up to 64 `fs.watch` handles on the host)
 * open per tree the reader ever opened, re-listing parked trees for nobody.
 * A parked tree (`visible: false`) therefore closes its socket outright — the
 * host releases that connection's handles when it goes — rather than sending
 * `unwatch` per path, and a tree with nothing to watch (no session, no root)
 * never opens one. Coming back reconnects and force-refreshes every watched
 * directory once, because whatever changed while it was parked was noticed by
 * nobody.
 */
import { useEffect, useMemo, useRef } from 'react'
import { DIRECTORY_CACHE_TTL_MS } from '../../shared/fs-batch.ts'
import { hostWebSocketUrl } from '../shell/host-route-url.ts'

/** One server frame: a stale directory, a watch verdict, or a refusal. */
interface FsWatchFrame {
  dir?: unknown
  ok?: unknown
}

/** What the tree hands the hook. */
export interface DirectoryWatchOptions {
  /** Session whose workspace is being browsed; no socket while undefined. */
  sessionId: string | undefined
  /** The workspace root, always watched (the tree always lists it). */
  root: string | undefined
  /** Expanded directories below the root, in the host's absolute path form. */
  dirs: readonly string[]
  /**
   * Whether the owning tab is on screen. Defaults to true; a parked tree
   * closes its socket (releasing the host's watchers) and re-lists the
   * watched directories once when it comes back.
   */
  visible?: boolean
  /**
   * Directories whose listings are stale.
   *
   * A watch notice names one directory. The parked→visible re-arm names the
   * WHOLE watched set at once: the caller re-lists it in one batch request
   * instead of firing one request per directory.
   * @param dirs - absolute directory paths, exactly the form the tree keys levels by.
   */
  onStale: (dirs: readonly string[]) => void
}

/** How long to wait before re-opening a dropped socket; failures back off to the cap. */
const RETRY_BASE_MS = 1000
const RETRY_MAX_MS = 15_000

/**
 * Keep the file tree's expanded folders watched for the component's lifetime.
 * @param options - session, root, expanded directories, visibility, and the staleness callback.
 */
export function useDirectoryWatch(options: DirectoryWatchOptions): void {
  const { sessionId, root, dirs, visible = true, onStale } = options
  // The expanded set is a fresh array on every render, so neither the socket
  // effect nor the staleness callback may depend on their identity. The
  // CONTENT key (NUL-joined paths — no path can contain one) is what the
  // arrays are derived from, so a re-render with the same expanded set
  // rebuilds neither the wanted list nor the effect dependency.
  const dirsKey = dirs.join('\u0000')
  const wanted = useMemo(() => {
    const listed = dirsKey === ''
      ? []
      : dirsKey.split('\u0000')
    return root === undefined
      ? listed
      : [root, ...listed]
  }, [root, dirsKey])
  const wantedRef = useRef(wanted)
  wantedRef.current = wanted
  const staleRef = useRef(onStale)
  staleRef.current = onStale
  /** Set by the socket effect; reconciles the host's watch set with the tree's. */
  const reconcileRef = useRef<() => void>(() => {})
  // One string per expanded-set change: a stable dependency for the effect below.
  const wantedKey = useMemo(() => wanted.join('\u0000'), [wanted])
  /**
   * Whether a socket should exist at all: a parked tree and a tree with an
   * empty watch set (no session, or no root and nothing expanded) hold none.
   */
  const armed = visible && sessionId !== undefined && wanted.length > 0

  useEffect(() => {
    if (!armed || sessionId === undefined)
      return
    const session = sessionId
    let socket: WebSocket | null = null
    let retry: number | undefined
    let catchUp: number | undefined
    let closed = false
    let failures = 0
    /** Directories the host confirmed it is watching (its own resolved paths). */
    const watching = new Set<string>()

    const send = (op: 'watch' | 'unwatch', path: string): void => {
      if (socket !== null && socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ op, path }))
    }

    /**
     * Bring the host's watch set in line with the tree's expanded set. The
     * host answers every `watch` with the directory it resolved, so `watching`
     * is the host's own answer rather than a client-side guess.
     */
    const reconcile = (): void => {
      const wanted = new Set(wantedRef.current)
      for (const path of wanted) send('watch', path)
      for (const dir of [...watching]) {
        if (wanted.has(dir))
          continue
        send('unwatch', dir)
        watching.delete(dir)
      }
    }
    reconcileRef.current = reconcile

    const connect = (): void => {
      if (closed)
        return
      const url = hostWebSocketUrl('sidebar/ws/fs-watch')
      url.search = new URLSearchParams({ sessionId: session }).toString()
      const current = new WebSocket(url.toString())
      socket = current
      socket.onopen = () => {
        if (closed || current !== socket)
          return
        const recovering = failures > 0
        failures = 0
        watching.clear()
        reconcile()
        // Resubscribing cannot replay missed notices. Let any pre-reconnect
        // host cache entry expire, then refresh the latest expanded set once.
        if (recovering) {
          catchUp = window.setTimeout(() => {
            if (!closed && current === socket)
              staleRef.current(wantedRef.current)
          }, DIRECTORY_CACHE_TTL_MS)
        }
      }
      socket.onmessage = (event) => {
        // A frame that arrives after the teardown (or after the socket was
        // closed) must not re-list: the tree in question is parked or gone.
        if (closed || current !== socket)
          return
        if (typeof event.data !== 'string')
          return
        let frame: FsWatchFrame
        try {
          frame = JSON.parse(event.data) as FsWatchFrame
        }
        catch {
          return
        }
        if (frame === null || typeof frame !== 'object' || typeof frame.dir !== 'string')
          return
        // `ok: true` confirms a watch; `ok: false` refuses one (fenced path,
        // watcher cap, unreadable directory) and must NOT re-list. A frame
        // carrying only `dir` is the stale notice.
        if (frame.ok === true) {
          watching.add(frame.dir)
          return
        }
        if (frame.ok === undefined)
          staleRef.current([frame.dir])
      }
      socket.onclose = () => {
        if (closed || current !== socket)
          return
        socket = null
        if (catchUp !== undefined)
          window.clearTimeout(catchUp)
        failures += 1
        retry = window.setTimeout(connect, Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS))
      }
    }
    connect()

    return () => {
      closed = true
      reconcileRef.current = () => {}
      if (retry !== undefined)
        window.clearTimeout(retry)
      if (catchUp !== undefined)
        window.clearTimeout(catchUp)
      socket?.close()
    }
  }, [sessionId, armed])

  // Reconciling on its own effect keeps an expand/collapse from tearing the
  // socket down and re-opening it.
  useEffect(() => {
    void wantedKey
    reconcileRef.current()
  }, [wantedKey])

  /**
   * Re-armed after being parked: the socket is brand new (the old one's
   * notices are gone with it), so nothing the host saw while the tree was
   * hidden was delivered. Re-list every watched directory once instead of
   * showing a listing that may be minutes old — as ONE batch (the caller
   * re-lists the set in a single `fs.trees` request), not one per directory.
   */
  const wasArmedRef = useRef(armed)
  useEffect(() => {
    const previous = wasArmedRef.current
    wasArmedRef.current = armed
    if (!armed || previous)
      return
    if (wantedRef.current.length > 0)
      staleRef.current(wantedRef.current)
  }, [armed])
}

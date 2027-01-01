import type { Stats } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { CluesService } from '../../clues/service.ts'
import type { Context, SidebarHttpRequest } from '../../shared/context-types.ts'
import type { ArchiveTasks } from '../archive/archive-route.ts'
import type { DirectoryWatchers } from '../fs/fs-watch.ts'
import type { AgentOpenRegistry, AgentOpenRequest } from './agent-opens.ts'
import type { ApiMethod } from './api-dispatch.ts'
/**
 * HTTP routes and WebSocket upgrade handlers for `dsh-better-sidebar`:
 * `/sidebar/api`, `/sidebar/upload`, `/sidebar/write`, `/sidebar/bundle`,
 * `/sidebar/archive`, `/sidebar/file`, `/sidebar/html`,
 * `/sidebar/ws/agent-opens`, and `/sidebar/ws/fs-watch`.
 */
import { stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import { WRITE_BODY_GUARD_BYTES } from '../../shared/editor-limits.ts'
import { decodeHtmlUrl } from '../../shared/html-route.ts'
import { respondArchiveDownload } from '../archive/archive-route.ts'
import { registerBundleRoute } from '../bundle-route.ts'
import { activeWorktreeRootOf } from '../fs/active-worktree.ts'
import { byteRangeOf, streamFileToResponse } from '../fs/file-stream.ts'
import { writeWorkspaceText, writeWorkspaceUpload } from '../fs/fs-operations.ts'
import { fileReadError } from '../fs/fs-read-error.ts'
import { createDirectoryWatchers } from '../fs/fs-watch.ts'
import { resolveTarget } from '../fs/path-security.ts'
import { sessionCwdOf } from '../session-cwd.ts'
import { MAX_CLUE_SAVE_BODY_BYTES, readJsonBody, readTextBody, SidebarError, writeError, writeJson, writeOk } from '../wire.ts'

/** Content types for media files and HTML preview resources, by extension. */
const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  // Media containers: `<video>` / `<audio>` pick their demuxer from this
  // header, so a media file answered as octet-stream is a coin flip even when
  // the browser can decode it. `.ogg` is audio on purpose — a Theora video in
  // Ogg is vanishingly rare next to Vorbis/Opus audio.
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
}

/** Content type served by /sidebar/file and /sidebar/html; unknowns use a binary-safe fallback. */
export function mediaTypeForPath(path: string): string {
  return MEDIA_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * `stat` one path for a raw byte route, turning an unreadable path into the
 * route's own error shape.
 *
 * A bare `stat` rejection escaped as a 500 "internal", which reads as a plugin
 * fault; a file the user asked for that does not exist (or cannot be read) is
 * a 400 with a usable message. The streaming helper opens the file BEFORE
 * committing the response for the same reason — the error has to stay
 * deliverable.
 */
async function statFileForRoute(path: string): Promise<Stats> {
  return await stat(path).catch((error: unknown) => {
    throw fileReadError(path, error)
  })
}

export interface RegisterSidebarRoutesOptions {
  ctx: Context
  fence: (req: SidebarHttpRequest) => boolean
  api: Record<string, ApiMethod>
  archiveTasks: ArchiveTasks
  agentOpenRegistry: AgentOpenRegistry
  disposeOpenTools: () => void
}

/**
 * Register every `/sidebar/*` HTTP route and WebSocket upgrade handler on
 * `ctx.webServer`, along with teardown of the WebSocket servers and registries.
 */
export function registerSidebarRoutes({
  ctx,
  fence,
  api,
  archiveTasks,
  agentOpenRegistry,
  disposeOpenTools,
}: RegisterSidebarRoutesOptions): void {
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'prefix',
    path: '/sidebar/api',
    handler: async (req, res) => {
      if (!fence(req)) {
        writeJson(res, 403, {
          ok: false,
          error: { code: 'forbidden', message: 'forbidden' },
        })
        return
      }
      if (req.method !== 'POST') {
        writeJson(res, 405, {
          ok: false,
          error: { code: 'method-error', message: 'method not allowed' },
        })
        return
      }
      const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
      const method = pathname.startsWith('/sidebar/api/')
        ? pathname.slice('/sidebar/api/'.length)
        : undefined
      if (method === undefined || method.includes('/')) {
        writeError(res, new SidebarError('not-found', 'unknown sidebar API method', 404))
        return
      }
      // Clue methods are cancellable too: the dispatcher below is the one
      // route that serves them (no second route, no second fence).
      const clueService = ctx.get('betterSidebarClues') as CluesService | undefined
      const controller = method === 'fs.searchContent' || method === 'changes.ops' || method === 'selection.translate' || method === 'selection.rewrite' || clueService?.hasApi(method) === true
        ? new AbortController()
        : undefined
      const response = controller === undefined
        ? undefined
        : res as ServerResponse
      const abort = (): void => { controller?.abort() }
      response?.once('close', abort)
      try {
        // The ordinary JSON bound (1 MiB) is right for every control payload,
        // but an EDIT document carries the user's text: `clues.saveEdit` gets
        // the editable-size-derived bound so a 1–5 MiB source document can be
        // written back (see MAX_CLUE_SAVE_BODY_BYTES).
        // The enlarged bound applies only while the clue service actually
        // claims `clues.saveEdit`; a disposed/absent service must not turn the
        // method into a 16 MiB body sink (the dispatcher then answers 404).
        const payload = await readJsonBody(
          req,
          method === 'clues.saveEdit' && clueService?.hasApi(method) === true
            ? MAX_CLUE_SAVE_BODY_BYTES
            : undefined,
        )
        // Own properties only. The dispatch table is an object literal, so a
        // bare lookup resolved Object.prototype members as "methods":
        // POST /sidebar/api/constructor answered 200 {}, toString answered
        // 200 "[object Undefined]", valueOf/hasOwnProperty answered 500.
        // The typeof guard also rejects a non-function own value.
        const handler = Object.hasOwn(api, method)
          ? api[method]
          : undefined
        if (typeof handler === 'function') {
          const result = await handler(payload, controller?.signal)
          if (controller?.signal.aborted !== true)
            writeOk(res, result)
        }
        else if (clueService !== undefined && clueService.hasApi(method)) {
          // The clue service's API seam: later specs (S2+) register their own
          // methods on it, so this is the only dispatcher fallback they need.
          // Caller is the interactive UI; the abort signal is forwarded.
          // S6/S2 integrations may serialize only the payload: forward an
          // optional string `sessionId` exactly like the service's own read
          // methods do. Non-string values are ignored, never coerced.
          const payloadRecord = payload !== null && typeof payload === 'object'
            ? payload as Record<string, unknown>
            : undefined
          const payloadSessionId = payloadRecord?.sessionId
          const result = await clueService.invokeApi(method, payload, {
            caller: 'ui',
            ...(typeof payloadSessionId === 'string'
              ? { sessionId: payloadSessionId }
              : {}),
            ...(controller?.signal === undefined
              ? {}
              : { signal: controller.signal }),
          })
          if (controller?.signal.aborted !== true)
            writeOk(res, result)
        }
        else {
          throw new SidebarError('not-found', `unknown sidebar API method "${method}"`, 404)
        }
      }
      catch (error) {
        if (controller?.signal.aborted !== true)
          writeError(res, error)
      }
      finally {
        response?.off('close', abort)
      }
    },
  }), 'dsh-better-sidebar: /sidebar/api routes')

  // ── Raw upload route ───────────────────────────────────────────────────
  // One request writes one file without JSON/base64 inflation. Folder uploads
  // send each file with a relativePath, preserving the selected directory
  // tree. Bytes stream to a temp sibling and are renamed into place, so a
  // failed or oversized upload never leaves a partial file (see
  // fs-operations.ts for the containment and shape rules).
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'exact',
    path: '/sidebar/upload',
    handler: async (req, res) => {
      if (!fence(req)) {
        writeJson(res, 403, {
          ok: false,
          error: { code: 'forbidden', message: 'forbidden' },
        })
        return
      }
      if (req.method !== 'POST') {
        writeJson(res, 405, {
          ok: false,
          error: { code: 'method-error', message: 'method not allowed' },
        })
        return
      }
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const sessionId = url.searchParams.get('sessionId')
        const dir = url.searchParams.get('dir')
        const relativePath = url.searchParams.get('relativePath')
        if (sessionId === null || dir === null || relativePath === null || relativePath.trim() === '') {
          throw new SidebarError('bad-request', 'sessionId, dir, and relativePath are required')
        }
        const cwd = await activeWorktreeRootOf(ctx, sessionId, await sessionCwdOf(ctx, sessionId, url.searchParams.get('cwd') ?? undefined))
        const { path, size } = await writeWorkspaceUpload({
          cwd,
          dir,
          relativePath,
          chunks: req,
        })
        writeOk(res, { path, size })
      }
      catch (error) {
        writeError(res, error)
      }
    },
  }), 'dsh-better-sidebar: /sidebar/upload route')

  // ── Editor save route ──────────────────────────────────────────────────
  // The document IS the body: no JSON string-escaping, so the 1 MiB JSON
  // envelope no longer caps what an editor can write back. The encoding and
  // line-ending round-trip lives in writeWorkspaceText, unchanged.
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'exact',
    path: '/sidebar/write',
    handler: async (req, res) => {
      if (!fence(req)) {
        writeJson(res, 403, {
          ok: false,
          error: { code: 'forbidden', message: 'forbidden' },
        })
        return
      }
      if (req.method !== 'POST') {
        writeJson(res, 405, {
          ok: false,
          error: { code: 'method-error', message: 'method not allowed' },
        })
        return
      }
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const sessionId = url.searchParams.get('sessionId')
        const path = url.searchParams.get('path')
        if (sessionId === null || path === null || path === '') {
          throw new SidebarError('bad-request', 'sessionId and path are required')
        }
        const cwd = await activeWorktreeRootOf(ctx, sessionId, await sessionCwdOf(ctx, sessionId, url.searchParams.get('cwd') ?? undefined))
        // Optimistic concurrency: the client sends the mtime its draft was
        // based on. Absent = no gate (a brand-new file has no baseline).
        const raw = url.searchParams.get('expectedMtimeMs')
        const parsed = raw === null
          ? Number.NaN
          : Number(raw)
        const expectedMtimeMs = Number.isFinite(parsed)
          ? parsed
          : undefined
        const content = await readTextBody(req, WRITE_BODY_GUARD_BYTES)
        const result = await writeWorkspaceText({
          cwd,
          path,
          content,
          ...(expectedMtimeMs === undefined
            ? {}
            : { expectedMtimeMs }),
        })
        writeOk(res, { ok: true, ...result })
      }
      catch (error) {
        writeError(res, error)
      }
    },
  }), 'dsh-better-sidebar: /sidebar/write route')

  // ── Lazy chunk route (client bundle splits) ─────────────────────────────
  // Serves the client half's split bundles (lib/client-<name>.js) so the
  // heavy preview/terminal libraries load on first use, not at page start
  // (see bundle-route.ts / src/client/chunk-loader.ts).
  ctx.effect(() => registerBundleRoute(ctx, fence), 'dsh-better-sidebar: /sidebar/bundle chunk route')

  // ── Archive routes (zip one selection, watch it build, download it) ─────
  // The file tree's "zip and download" action is a three-step flow: POST
  // `archive.build` resolves every `path` through the same lexical resolver as
  // fs.tree / /sidebar/file and returns an id IMMEDIATELY; the system's zip
  // (or tar) packs the selection into a temp file in the background, reported
  // through `archive.status`; and GET /sidebar/archive STREAMS the finished
  // file once, with the RFC 5987 disposition. `archiveTasks` owns the
  // concurrency cap, the TTL, and deleting the temp file.
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'exact',
    path: '/sidebar/archive',
    handler: async (req, res) => {
      if (!fence(req)) {
        writeJson(res, 403, {
          ok: false,
          error: { code: 'forbidden', message: 'forbidden' },
        })
        return
      }
      if (req.method !== 'GET') {
        writeJson(res, 405, {
          ok: false,
          error: { code: 'method-error', message: 'method not allowed' },
        })
        return
      }
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        await respondArchiveDownload(archiveTasks, {
          sessionId: url.searchParams.get('sessionId'),
          id: url.searchParams.get('id'),
        }, res)
      }
      catch (error) {
        writeError(res, error)
      }
    },
  }), 'dsh-better-sidebar: /sidebar/archive route')

  // ── Media route (images for the editor) ─────────────────────────────────
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'prefix',
    path: '/sidebar/file',
    handler: async (req, res) => {
      if (!fence(req)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      if (req.method !== 'GET') {
        res.writeHead(405)
        res.end()
        return
      }
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const sessionId = url.searchParams.get('sessionId')
        const raw = url.searchParams.get('path')
        if (sessionId === null || raw === null)
          throw new SidebarError('bad-request', 'sessionId and path are required')
        const cwd = await activeWorktreeRootOf(ctx, sessionId, await sessionCwdOf(ctx, sessionId, url.searchParams.get('cwd') ?? undefined))
        // Resolution is the shared contract's alone: relative joins the
        // session cwd, absolute stays, `~` expands against the home (#713),
        // remote-mirror namespaces project. Pre-joining here would paste a
        // `~` target after the cwd and hide it from the resolver.
        const path = resolveTarget(cwd, raw)
        const info = await statFileForRoute(path)
        if (!info.isFile()) {
          throw new SidebarError('fs-error', 'not a file', 400)
        }
        const type = mediaTypeForPath(path)
        // Raw bytes either way (binary-safe); ?download=1 switches the
        // disposition so the browser saves the file instead of showing it.
        // Only scriptable DOCUMENT types get an opaque-origin CSP. An inert
        // image/binary keeps its existing response surface: the CSP sandbox
        // does nothing for an <img>, and a directly opened image must not gain
        // a needless behaviour change. nosniff + no-referrer are safe everywhere.
        const documentType = type === 'text/html' || type === 'application/xhtml+xml' || type === 'image/svg+xml'
        const headers: Record<string, string> = {
          'content-type': type,
          'cache-control': 'no-cache',
          // Advertised on every media response: a media element asks for
          // `bytes=0-` first, and only a 206 tells it that seeking is a byte
          // question rather than "download the rest and hope".
          'accept-ranges': 'bytes',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        }
        if (documentType) {
          headers['content-security-policy'] = type === 'image/svg+xml'
            ? 'sandbox; object-src \'none\''
            : 'sandbox allow-scripts allow-popups allow-downloads allow-modals; object-src \'none\''
        }
        if (url.searchParams.get('download') === '1') {
          headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(basename(path))}`
        }
        // A byte window is honoured for ANY file — the media route is the one
        // place a browser talks HTTP range against this plugin (downloads
        // resume through it too). Unsatisfiable means the header named a window
        // past EOF: 416 with `bytes */size` is the RFC 7233 answer, and the
        // response carries no body.
        const rawRange = req.headers.range
        const range = byteRangeOf(typeof rawRange === 'string'
          ? rawRange
          : undefined, info.size)
        if (range === 'unsatisfiable') {
          res.writeHead(416, { ...headers, 'content-range': `bytes */${info.size}` })
          res.end()
          return
        }
        // Streamed, not buffered: there is no size gate left, and the host's
        // memory stays flat whatever the file weighs (see file-stream.ts).
        await streamFileToResponse(path, info.size, res, headers, range)
      }
      catch (error) {
        writeError(res, error)
      }
    },
  }), 'dsh-better-sidebar: /sidebar/file media route')

  // ── HTML preview route (sandboxed HTML + its relative assets) ───────────
  // Serves files under the session cwd for the built-in HTML previewer. The
  // URL is path-encoded (see html-route.ts) so the previewed page's relative
  // assets (./style.css, img/x.png) resolve back into this route with the
  // session scope intact — a query-encoded URL would drop the scope when the
  // browser resolves relatives. Every response carries the CSP `sandbox`
  // directive: inside the editor's iframe the sandbox ATTRIBUTE is the
  // boundary, this header is defense-in-depth so even a top-level load of
  // the URL (e.g. a popup opened by a previewed page) stays in an opaque
  // origin with no same-origin access to the GUI.
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'prefix',
    path: '/sidebar/html',
    handler: async (req, res) => {
      if (!fence(req)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      if (req.method !== 'GET') {
        res.writeHead(405)
        res.end()
        return
      }
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const decoded = decodeHtmlUrl(url.pathname)
        if (!decoded.ok) {
          writeError(res, new SidebarError('bad-request', decoded.message, decoded.status))
          return
        }
        const { sessionId, path } = decoded.ref
        // The session's authoritative cwd (client cwd cannot ride in the URL
        // — the path encoding has no query; a detached first request falls
        // back to the process cwd and is normally refused by the workspace
        // real-path guard, with the same semantics as the media route's
        // fallback.
        const cwd = await activeWorktreeRootOf(ctx, sessionId, await sessionCwdOf(ctx, sessionId))
        const absolute = resolveTarget(cwd, path)
        const info = await statFileForRoute(absolute)
        if (!info.isFile()) {
          throw new SidebarError('fs-error', 'not a file', 400)
        }
        const type = mediaTypeForPath(absolute)
        // Streamed for the same reason as the media route: the previewed page
        // and every relative asset it pulls through here are unbounded now.
        await streamFileToResponse(absolute, info.size, res, {
          'content-type': type === 'text/html'
            ? 'text/html; charset=utf-8'
            : type,
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          // The sandbox directive (no allow-same-origin → opaque origin) is
          // the previewer's security boundary even for top-level loads;
          // object-src 'none' blocks plugin embeds.
          'content-security-policy': 'sandbox allow-scripts allow-popups allow-downloads allow-modals; object-src \'none\'',
        })
      }
      catch (error) {
        writeError(res, error)
      }
    },
  }), 'dsh-better-sidebar: /sidebar/html preview route')

  // ── Agent opens push WebSocket ─────────────────────────────────────────
  // Pushes `sidebar_open` requests for one session to the sidebar view: the
  // host queues each request in the registry (consume-on-send), so a
  // connected view applies it immediately and a disconnected one gets the
  // replay when it attaches. The client mirrors each request into an
  // editor / folder-window / browser tab open.
  const agentOpenWss = new WebSocketServer({ noServer: true })
  ctx.effect(() => ctx.webServer.registerUpgrade({
    auth: 'anonymous',
    path: '/sidebar/ws/agent-opens',
    handler: (req, socket, head) => {
      if (!fence(req)) {
        socket.destroy()
        return
      }
      agentOpenWss.handleUpgrade(req as unknown as IncomingMessage, socket as unknown as Duplex, head as Buffer, (ws) => {
        void attachAgentOpen(agentOpenRegistry, ws, req)
      })
    },
  }), 'dsh-better-sidebar: agent-opens push WebSocket')

  // ── File-tree directory watch WebSocket ────────────────────────────────
  // The file tree lists a folder when it is expanded and would otherwise stay
  // stale for the rest of the session. One socket per session carries the
  // reader's expanded-folder set; the host watches exactly those directories
  // and pushes a debounced notice per change, so the tree re-lists in place.
  // Paths are resolved exactly like `fs.tree`'s (same resolution, same
  // lexical rules), so the watch observes what the tree can list.
  const fsWatchWss = new WebSocketServer({ noServer: true })
  ctx.effect(() => ctx.webServer.registerUpgrade({
    auth: 'anonymous',
    path: '/sidebar/ws/fs-watch',
    handler: (req, socket, head) => {
      if (!fence(req)) {
        socket.destroy()
        return
      }
      fsWatchWss.handleUpgrade(req as unknown as IncomingMessage, socket as unknown as Duplex, head as Buffer, (ws) => {
        void attachFsWatch(ctx, ws, req)
      })
    },
  }), 'dsh-better-sidebar: file-tree watch WebSocket')

  ctx.effect(() => () => {
    disposeOpenTools()
    agentOpenRegistry.dispose()
    // `WebSocketServer.close()` on a `noServer` server only stops accepting
    // upgrades: with ws@8 an already-upgraded socket is NOT terminated (the
    // server just waits for it), so the accepted sockets must be closed
    // explicitly or every fs-watch `fs.watch` handle and the agent-opens
    // subscriber set survives the plugin unmount until the browser disconnects.
    // The sockets' own `close` handlers stay the ones releasing those
    // resources (they are idempotent, and a socket already closing ignores a
    // second close).
    for (const wss of [agentOpenWss, fsWatchWss]) {
      for (const client of wss.clients) client.close()
      wss.close()
    }
  }, 'dsh-better-sidebar: teardown')
}

/** One `watch` / `unwatch` frame from the file tree. */
interface FsWatchFrame {
  op?: unknown
  path?: unknown
}

/**
 * Serve one session's directory-watch socket until it closes.
 *
 * Frames are `{ op: 'watch' | 'unwatch', path }`, where `path` is relative to
 * the session's workspace exactly like `fs.tree`'s. A path that fails
 * resolution, or a rejection past the watcher cap, is answered with
 * `{ dir, ok: false }` so the client can stop asking rather than retry.
 * @param ctx - host plugin context (session cwd).
 * @param ws - the accepted socket.
 * @param req - the upgrade request carrying `?sessionId=`.
 */
async function attachFsWatch(
  ctx: Context,
  ws: WebSocket,
  req: SidebarHttpRequest,
): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const sessionId = url.searchParams.get('sessionId')
    if (sessionId === null) {
      ws.close(1008, 'sessionId is required')
      return
    }
    const watchers = createDirectoryWatchers(
      (event) => {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ dir: event.dir }))
      },
      (dir, error) => {
        ctx.logger.warn('dsh-better-sidebar: cannot watch %s', dir)
        ctx.logger.warn(error)
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ dir, ok: false }))
      },
    )
    ws.on('close', () => { watchers.close() })
    ws.on('error', () => { watchers.close() })
    ws.on('message', (data) => {
      void handleFsWatchFrame(ctx, ws, watchers, sessionId, data)
    })
  }
  catch (error) {
    ws.close(1011, error instanceof Error
      ? error.message
      : String(error))
  }
}

/**
 * Apply one watch frame.
 * @param ctx - host plugin context.
 * @param ws - the owning socket.
 * @param watchers - the socket's watcher set.
 * @param sessionId - the session the socket was opened for.
 * @param data - the raw frame text.
 */
async function handleFsWatchFrame(
  ctx: Context,
  ws: WebSocket,
  watchers: DirectoryWatchers,
  sessionId: string,
  data: unknown,
): Promise<void> {
  let frame: FsWatchFrame
  try {
    frame = JSON.parse(typeof data === 'string'
      ? data
      : String(data)) as FsWatchFrame
  }
  catch {
    return
  }
  const path = typeof frame.path === 'string'
    ? frame.path
    : undefined
  if (path === undefined || path === '')
    return
  try {
    const cwd = await activeWorktreeRootOf(ctx, sessionId, await sessionCwdOf(ctx, sessionId))
    const dir = resolveTarget(cwd, path)
    if (frame.op === 'unwatch') {
      watchers.remove(dir)
      return
    }
    if (frame.op !== 'watch')
      return
    const ok = watchers.add(dir)
    if (ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ dir, ok }))
  }
  catch (error) {
    // The tree keeps working without live refresh; a refused path is reported
    // once so the client stops asking for it.
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        dir: path,
        ok: false,
        reason: error instanceof Error
          ? error.message
          : String(error),
      }))
    }
  }
}

/** Push queued `sidebar_open` requests for one session to a connected view. */
async function attachAgentOpen(
  registry: AgentOpenRegistry,
  ws: WebSocket,
  req: SidebarHttpRequest,
): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const sessionId = url.searchParams.get('sessionId')
    if (sessionId === null) {
      ws.close(1008, 'sessionId is required')
      return
    }
    const send = (request: AgentOpenRequest): void => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(request))
      }
    }
    // Attach replays the queued (undelivered) requests for this session; the
    // disposer detaches the view on socket close/error so later opens queue
    // instead of accumulating on a dead socket.
    const unsubscribe = registry.attach(sessionId, send)
    ws.on('close', () => { unsubscribe() })
    ws.on('error', () => { unsubscribe() })
  }
  catch (error) {
    ws.close(1011, error instanceof Error
      ? error.message
      : String(error))
  }
}

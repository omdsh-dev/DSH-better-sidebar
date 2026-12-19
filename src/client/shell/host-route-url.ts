/**
 * Prefix-safe resolution of the plugin's own host routes (HTTP and WebSocket).
 *
 * The client half talks to the Host at `/sidebar/*`. Built with a leading
 * slash those URLs pin themselves to the ORIGIN ROOT, so a GUI served under a
 * reverse-proxy directory (`https://host/dataops/proxy/3080/`) sends every
 * request OUTSIDE the prefix: the JSON API answers 404, lazy chunks never
 * load, media and HTML previews stay blank, and the WebSockets close with
 * 1006. Resolving a RELATIVE path against the page's own base keeps the
 * request under the page's own directory.
 *
 * The two transports need DIFFERENT bases, and the desktop shell is why:
 *
 * - **HTTP** rides the PAGE base (`document.baseURI`). In the Electron shell
 *   the page is `dsh-app://app/`, and the shell's protocol handler forwards
 *   every non-static path to the Host (`protocol.handle` → `forwardWebRequest`
 *   in the shell's `main.js`), so `dsh-app://app/sidebar/api/…` reaches the
 *   Host same-origin — the exact shape `fetch('/sidebar/api/…')` produced
 *   before the prefix fix. The shell also publishes
 *   `__DSH_TRANSPORT__.streamBaseUrl` = the Host's real origin
 *   (`new URL(hostUrl).origin`), which is a DIFFERENT origin from the page:
 *   sending the plugin's JSON POSTs there makes them cross-origin, and the
 *   plugin's routes answer no `Access-Control-Allow-*` headers (the shell's own
 *   UI avoids this by going through the same-origin forwarding), so the browser
 *   rejects them — every tree/git/editor request fails as "Failed to fetch".
 * - **WebSocket** needs that injected base: a custom scheme cannot host `ws:`,
 *   and `dsh-app://app`'s host is the literal string `app`, whose DNS lookup
 *   never completes (see `desktop-env.ts`). The Host accepts the shell page's
 *   origin on those sockets.
 *
 * A third base-independent fact rides on top: a paired REMOTE page reaches the
 * Host only through the remote Web UI plugin's gated `/remote` channel, so a
 * NAVIGATION — the one request kind the page cannot give a header — must name
 * that channel explicitly (see {@link hostNavigationUrl}). Fetched routes must
 * not: the channel rewrites those itself and attaches the cookieless device
 * credential on the way. WebSockets must not either: their gated twins are a
 * fixed list the channel registers, and a prefix outside that list only turns a
 * 403 into a 404.
 */
import { hostHttpBase, hostTransportBase } from './desktop-env.ts'

/**
 * Placeholder origin for the non-DOM case (specs / SSR): resolution needs an
 *  absolute base, but the caller never issues the resulting request.
 */
const PLACEHOLDER_ORIGIN = 'http://dsh.internal/'

/** The page global the remote channel publishes while it is installed. */
interface RemoteChannelPage {
  /** Seat object of `@linxin666/dsh-remote-web-ui`; deleted when the channel retires. */
  __DSH_REMOTE_CHANNEL_BOOT__?: unknown
}

/** The path prefix the gated channel answers on. */
const CHANNEL_PREFIX = '/remote'

/**
 * The channel prefix host routes must carry on THIS page, or ''.
 *
 * A paired remote page reaches the Host through the remote Web UI plugin's
 * `/remote` gateway. The harness browser-auth cookie is authority-bound and a
 * phone never holds one, so the plugin's own fence (`connection.admit`) answers
 * 403 to every `/sidebar/*` request that does not ride that channel. Fetch,
 * WebSocket and resource `src` traffic is rewritten for us; a NAVIGATION — a
 * download anchor, `window.open`, a link the user middle-clicks — cannot be,
 * because the page cannot attach a header to it. Naming the channel in the URL
 * is the only way such a request arrives, and the pairing cookie a navigation
 * carries authenticates it.
 *
 * The seat is read as an opaque global rather than imported, so this package
 * keeps no compile-time dependency on a plugin that may be absent, retired, or
 * replaced: no seat means the page is local (or reaches the Host by some other
 * means) and every route keeps its plain path.
 * @returns `/remote` while the channel seat is installed, otherwise ''.
 */
export function channelRoutePrefix(): string {
  return (globalThis as RemoteChannelPage).__DSH_REMOTE_CHANNEL_BOOT__ === undefined
    ? ''
    : CHANNEL_PREFIX
}

/**
 * Resolve one host route against the injected base, without the channel
 * prefix. Leading slashes are stripped on purpose — keeping one would discard
 * a reverse-proxy prefix.
 * @param path - The route, with or without a leading slash
 * (`sidebar/api/fs.tree`, `sidebar/ws/fs-watch`).
 * @param baseUrl - Override for the shared transport base; specs pass a static
 * prefix so resolution stays pure.
 * @returns The absolute route URL (the base's origin + any prefix included).
 */
function resolveRoute(path: string, baseUrl: string): URL {
  return new URL(path.replace(/^\/+/, ''), directoryBase(baseUrl))
}

/**
 * Resolve one HTTP host route against the injected base.
 * @param path - The route, with or without a leading slash
 * (`sidebar/api/fs.tree`, `sidebar/file?sessionId=…`).
 * @param baseUrl - Override for the shared transport base; specs pass a static
 * prefix so resolution stays pure.
 * @returns The absolute route URL (the base's origin + any prefix included).
 */
export function hostRouteUrl(path: string, baseUrl: string = hostHttpBase()): URL {
  return resolveRoute(path, baseUrl)
}

/**
 * Resolve one host route the browser will NAVIGATE to — a download anchor, a
 * `window.open` target, a preview iframe — on the channel when this page rides
 * one.
 *
 * Deliberately separate from {@link hostRouteUrl}: a fetched route must stay on
 * its plain path so the channel's own fetch patch still rewrites it AND attaches
 * the cookieless device credential. A URL that already carries the channel
 * prefix is skipped by that patch, so pre-prefixing a fetch would silently drop
 * the credential and break a paired browser that blocks cookies. A navigation
 * has the opposite constraint — the page cannot attach a header to it at all —
 * so naming the channel in the URL is the only way it arrives, authenticated by
 * the pairing cookie it carries.
 * @param path - The route, with or without a leading slash
 * (`sidebar/file?sessionId=…&download=1`, `sidebar/html/s/ws/index.html`).
 * @param baseUrl - Override for the shared transport base.
 * @returns The absolute route URL, channel-prefixed when the channel is
 * installed (never doubled).
 */
export function hostNavigationUrl(path: string, baseUrl: string = hostHttpBase()): URL {
  const relative = path.replace(/^\/+/, '')
  const prefix = channelRoutePrefix()
  if (prefix === '' || relative.startsWith(`${prefix.slice(1)}/`))
    return resolveRoute(relative, baseUrl)
  return resolveRoute(`${prefix.slice(1)}/${relative}`, baseUrl)
}

/**
 * {@link hostRouteUrl} with the `ws:`/`wss:` scheme `WebSocket` requires.
 *
 * Deliberately WITHOUT the channel prefix: the gated twins of these sockets are
 * the fixed list the channel registers upgrade routes for, and a prefix on any
 * other path only turns the fence's 403 into a 404.
 * @param path - The socket route (`sidebar/ws/fs-watch`).
 * @param baseUrl - Override for the transport base.
 * @returns The absolute `ws:`/`wss:` URL.
 */
export function hostWebSocketUrl(path: string, baseUrl: string = hostTransportBase()): URL {
  const url = resolveRoute(path, baseUrl)
  url.protocol = url.protocol === 'https:'
    ? 'wss:'
    : 'ws:'
  return url
}

/**
 * Turn any transport base into a directory base: drop the query (the launch
 * token rides there) and the hash, then force a trailing slash. DSH serves the
 * GUI from a directory, so a base without the final slash is the same prefix
 * with the browser's own trailing-slash elision — resolving against it
 * verbatim would replace its last segment instead of appending to it.
 */
function directoryBase(baseUrl: string): string {
  const url = new URL(baseUrl === ''
    ? PLACEHOLDER_ORIGIN
    : baseUrl, PLACEHOLDER_ORIGIN)
  url.search = ''
  url.hash = ''
  if (!url.pathname.endsWith('/'))
    url.pathname += '/'
  return url.href
}

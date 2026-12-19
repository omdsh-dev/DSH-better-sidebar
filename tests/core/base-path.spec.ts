import type { SessionScope } from '../../src/client/shell/api.ts'
/**
 * Reverse-proxy base paths (issue #753).
 *
 * The plugin's client half talks to the Host at `/sidebar/*`. Every one of
 * those URLs used to be built with a LEADING SLASH — `fetch('/sidebar/api/…')`,
 * `new URL('/sidebar/ws/…', base)`, `` `${origin}/sidebar/file?…` `` — which
 * pins the request to the ORIGIN ROOT. Behind a reverse proxy that serves the
 * GUI at `https://host/dataops/proxy/3080/`, the browser therefore asks
 * `https://host/sidebar/…`: the JSON API 404s, lazy chunks never load, media
 * and HTML previews stay blank, and the WebSockets close with 1006.
 *
 * These cases pin the resolver's contract (relative path + page prefix), the
 * single base authority (`__DSH_TRANSPORT__` first — the desktop shell's
 * `dsh-app://` origin is unreachable, see desktop-env.ts), and the URLs the
 * REAL call sites produce under a prefix.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { archiveDownloadUrl, downloadUrl, htmlUrl, mediaSrcUrl, mediaUrl } from '../../src/client/shell/api.ts'
import { channelRoutePrefix, hostNavigationUrl, hostRouteUrl, hostWebSocketUrl } from '../../src/client/shell/host-route-url.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import '../browser-globals.ts'

/** A code-server-style prefix: a directory path, behind https. */
const PROXY = 'https://host.example.test/dataops/proxy/3080/'
const scope: SessionScope = { sessionId: 's1', cwd: '/ws' }

/**
 * Run `body` with the page served under `base` — the one input the resolver
 *  reads when the shell injected no transport.
 */
async function withPageBase(base: string, body: () => void | Promise<void>): Promise<void> {
  const document = globalThis.document as { baseURI?: string }
  const previous = document.baseURI
  Object.defineProperty(document, 'baseURI', { value: base, configurable: true, writable: true })
  try {
    await body()
  }
  finally {
    Object.defineProperty(document, 'baseURI', { value: previous, configurable: true, writable: true })
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__
})

describe('hostRouteUrl / hostWebSocketUrl', () => {
  it('keeps the page prefix for every HTTP route family', () => {
    expect(hostRouteUrl('sidebar/api/fs.tree', PROXY).href)
      .toBe('https://host.example.test/dataops/proxy/3080/sidebar/api/fs.tree')
    expect(hostRouteUrl('sidebar/upload?sessionId=s', PROXY).href)
      .toBe('https://host.example.test/dataops/proxy/3080/sidebar/upload?sessionId=s')
    expect(hostRouteUrl('sidebar/file?sessionId=s&path=%2Fws%2Fa.png', PROXY).href)
      .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s&path=%2Fws%2Fa.png')
    expect(hostRouteUrl('sidebar/html/s/ws/index.html', PROXY).href)
      .toBe('https://host.example.test/dataops/proxy/3080/sidebar/html/s/ws/index.html')
    expect(hostRouteUrl('sidebar/bundle/editor.js', PROXY).href)
      .toBe('https://host.example.test/dataops/proxy/3080/sidebar/bundle/editor.js')
    expect(hostRouteUrl('sidebar/archive?sessionId=s&id=a', PROXY).href)
      .toBe('https://host.example.test/dataops/proxy/3080/sidebar/archive?sessionId=s&id=a')
  })

  it('accepts the route with or without its leading slash and never keeps it', () => {
    // A leading slash is the bug itself: it replaces the whole prefix.
    expect(hostRouteUrl('/sidebar/api/fs.tree', PROXY).href)
      .toBe(hostRouteUrl('sidebar/api/fs.tree', PROXY).href)
    expect(hostRouteUrl('///sidebar/api/fs.tree', PROXY).pathname)
      .toBe('/dataops/proxy/3080/sidebar/api/fs.tree')
  })

  it('upgrades the WebSocket scheme and keeps the prefix', () => {
    expect(hostWebSocketUrl('sidebar/ws/fs-watch', PROXY).href)
      .toBe('wss://host.example.test/dataops/proxy/3080/sidebar/ws/fs-watch')
    expect(hostWebSocketUrl('sidebar/ws/agent-opens', 'http://127.0.0.1:4199/app/').href)
      .toBe('ws://127.0.0.1:4199/app/sidebar/ws/agent-opens')
  })

  it('treats a launch-token query and a missing trailing slash as a directory prefix', () => {
    expect(hostRouteUrl('sidebar/api/fs.tree', 'https://host.test/dataops/proxy/3080?token=abc').href)
      .toBe('https://host.test/dataops/proxy/3080/sidebar/api/fs.tree')
    expect(hostRouteUrl('sidebar/bundle/editor.js', 'https://host.test/dataops/proxy/3080#frag').href)
      .toBe('https://host.test/dataops/proxy/3080/sidebar/bundle/editor.js')
    // The launch URL's own token must never ride along into the route.
    expect(hostRouteUrl('sidebar/api/fs.tree', 'https://host.test/?token=abc').href)
      .toBe('https://host.test/sidebar/api/fs.tree')
  })

  it('splits the base per transport in the desktop shell: HTTP rides the page, WS the injected origin', async () => {
    // 2718725: the Electron shell serves the GUI from `dsh-app://app/`, whose
    // host is the literal string `app` — resolving a WebSocket against it never
    // connects, so sockets use the injected Host origin.
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'http://127.0.0.1:4199/' })
    await withPageBase('dsh-app://app/', () => {
      // HTTP stays on the page: the shell's protocol handler forwards every
      // non-static dsh-app path to the Host same-origin, and the plugin's own
      // routes carry no CORS headers — a cross-origin POST to the injected
      // origin is rejected by the browser ("Failed to fetch").
      expect(hostRouteUrl('sidebar/api/fs.tree', undefined).href)
        .toBe('dsh-app://app/sidebar/api/fs.tree')
      expect(hostRouteUrl('sidebar/bundle/editor.js', undefined).href)
        .toBe('dsh-app://app/sidebar/bundle/editor.js')
    })
    expect(hostWebSocketUrl('sidebar/ws/fs-watch', undefined).href)
      .toBe('ws://127.0.0.1:4199/sidebar/ws/fs-watch')
  })

  it('falls back to the injected base for HTTP when the page has none (specs, SSR)', () => {
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'http://127.0.0.1:4199/' })
    const document = globalThis.document as { baseURI?: string }
    const previous = document.baseURI
    Object.defineProperty(document, 'baseURI', { value: '', configurable: true, writable: true })
    try {
      expect(hostRouteUrl('sidebar/api/fs.tree', undefined).href)
        .toBe('http://127.0.0.1:4199/sidebar/api/fs.tree')
    }
    finally {
      Object.defineProperty(document, 'baseURI', { value: previous, configurable: true, writable: true })
    }
  })

  it('keeps the injected base for HTTP on an ordinary http(s) page (same origin)', () => {
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'http://127.0.0.1:4199/' })
    expect(hostRouteUrl('sidebar/api/fs.tree', 'http://127.0.0.1:4199/').href)
      .toBe('http://127.0.0.1:4199/sidebar/api/fs.tree')
  })
})

describe('the real call sites resolve through the page prefix', () => {
  it('builds the media, download, HTML and archive URLs under the prefix', async () => {
    await withPageBase(PROXY, () => {
      expect(mediaUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws')
      expect(mediaSrcUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws')
      expect(downloadUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws&download=1')
      expect(htmlUrl({ sessionId: 's1' }, '/ws/index.html'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/html/s1/ws/index.html')
      expect(archiveDownloadUrl({ sessionId: 's1' }, 'job-1'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/archive?sessionId=s1&id=job-1')
    })
  })

  it('posts the JSON API under the prefix', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value: {} }),
      } as unknown as Response
    }))
    await withPageBase(PROXY, async () => {
      const { api } = await import('../../src/client/shell/api.ts')
      await api.settingsGet()
      await api.fsTree(scope, '/ws')
    })
    expect(urls).toEqual([
      'https://host.example.test/dataops/proxy/3080/sidebar/api/settings.get',
      'https://host.example.test/dataops/proxy/3080/sidebar/api/fs.tree',
    ])
  })

  it('names the gated channel on the URLs the browser NAVIGATES to or streams as media', async () => {
    // A paired remote page reaches the Host only through the remote Web UI
    // plugin's /remote gateway: the plugin's own fence answers 403 to a plain
    // /sidebar/* request, and a NAVIGATION (download anchor, window.open, a
    // preview iframe) cannot carry the device header that would authenticate
    // it. Naming the channel in the URL is the only way such a request
    // arrives, and the pairing cookie it carries authenticates it. Media
    // elements need the same prefix: the channel patches img/script/iframe
    // `src`, not HTMLMediaElement.src.
    vi.stubGlobal('__DSH_REMOTE_CHANNEL_BOOT__', {})
    expect(channelRoutePrefix()).toBe('/remote')
    await withPageBase(PROXY, () => {
      expect(downloadUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/remote/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws&download=1')
      expect(mediaSrcUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/remote/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws')
      expect(mediaUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws')
      expect(htmlUrl({ sessionId: 's1' }, '/ws/index.html'))
        .toBe('https://host.example.test/dataops/proxy/3080/remote/sidebar/html/s1/ws/index.html')
      expect(archiveDownloadUrl({ sessionId: 's1' }, 'job-1'))
        .toBe('https://host.example.test/dataops/proxy/3080/remote/sidebar/archive?sessionId=s1&id=job-1')
    })
  })

  it('leaves FETCHED routes on their plain path so the channel can still attach the device credential', async () => {
    // The channel's fetch patch only rewrites a path it recognises; a URL that
    // already carries /remote skips that branch AND loses the cookieless
    // device credential it would have attached. The JSON API must therefore
    // stay unprefixed — the rewrite is the channel's job, not ours.
    vi.stubGlobal('__DSH_REMOTE_CHANNEL_BOOT__', {})
    await withPageBase(PROXY, () => {
      expect(hostRouteUrl('sidebar/api/fs.tree').href)
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/api/fs.tree')
      expect(hostRouteUrl('sidebar/upload?sessionId=s1').href)
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/upload?sessionId=s1')
      // The PDF preview and external `fetchStrategy='mediaUrl'` viewers
      // fetch the media route through the same patched fetch.
      expect(mediaUrl(scope, '/ws/img/a.png'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s1&path=%2Fws%2Fimg%2Fa.png&cwd=%2Fws')
    })
  })

  it('never doubles the channel prefix', () => {
    vi.stubGlobal('__DSH_REMOTE_CHANNEL_BOOT__', {})
    expect(hostNavigationUrl('/remote/sidebar/file?x=1', PROXY).pathname)
      .toBe('/dataops/proxy/3080/remote/sidebar/file')
    expect(hostNavigationUrl('remote/sidebar/file?x=1', PROXY).pathname)
      .toBe('/dataops/proxy/3080/remote/sidebar/file')
  })

  it('keeps WebSocket paths off the channel: its gated twins are a fixed list', () => {
    vi.stubGlobal('__DSH_REMOTE_CHANNEL_BOOT__', {})
    // /sidebar/ws/fs-watch and /sidebar/ws/sidechat are NOT registered upgrade
    // routes on the channel; prefixing them would turn the fence's 403 into a
    // 404 without ever connecting.
    expect(hostWebSocketUrl('sidebar/ws/fs-watch', PROXY).href)
      .toBe('wss://host.example.test/dataops/proxy/3080/sidebar/ws/fs-watch')
    expect(hostWebSocketUrl('sidebar/ws/sidechat', PROXY).href)
      .toBe('wss://host.example.test/dataops/proxy/3080/sidebar/ws/sidechat')
  })

  it('keeps every plain path once the channel retires', async () => {
    vi.stubGlobal('__DSH_REMOTE_CHANNEL_BOOT__', {})
    vi.unstubAllGlobals()
    expect(channelRoutePrefix()).toBe('')
    await withPageBase(PROXY, () => {
      expect(downloadUrl(scope, '/ws/a.bin'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/file?sessionId=s1&path=%2Fws%2Fa.bin&cwd=%2Fws&download=1')
    })
  })

  it('exposes the same resolution to consumer plugins through the service', async () => {
    await withPageBase(PROXY, () => {
      const service = createBetterSidebarService(createSidebarStore())
      expect(service.features).toContain('hostRouteUrl')
      expect(service.hostRouteUrl('/sidebar/api/fs.read'))
        .toBe('https://host.example.test/dataops/proxy/3080/sidebar/api/fs.read')
    })
  })
})

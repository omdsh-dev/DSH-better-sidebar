/**
 * Desktop HTML preview isolation.
 *
 * DSH Desktop only attaches its renderer capability header to frames whose
 * origin is the app origin; the sandboxed preview iframe is deliberately an
 * opaque origin, so loading `/sidebar/html/...` directly from it answers 403.
 * The host therefore runs a loopback-only preview server behind an unguessable
 * path token, and injects that base into the boot HTML. These tests mount the
 * real host plugin with a fake context, pull the injected base out of the
 * `webserver/index-inject` table, and exercise the side server over real HTTP:
 * the HTML and its relative assets load under the token, while a wrong token
 * and non-GET requests are refused. The original host route stays registered.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../src/index.ts'
import { htmlUrl } from '../src/client/api.ts'
import { encodeHtmlUrl } from '../src/html-route.ts'
import type { SidebarWebRoute } from '../src/context-types.ts'

const GLOBAL_NAME = '__DSH_BETTER_SIDEBAR_HTML_BASE__'
const SCRIPT_SANDBOX_CSP = "sandbox allow-scripts allow-popups allow-downloads allow-modals; object-src 'none'"
const roots: string[] = []
const disposers: Array<() => void> = []

afterEach(async () => {
  vi.unstubAllGlobals()
  for (const dispose of disposers.splice(0).reverse())
    dispose()
  // On Windows a streamed response may outlive the fetch promise by a tick.
  await new Promise(resolve => setTimeout(resolve, 100))
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

/** A temp workspace whose session cwd is the returned directory. */
function workspace(name: string): string {
  const root = mkdtempSync(join(tmpdir(), `dsh-sidebar-isolated-html-${name}-`))
  roots.push(root)
  return root
}

/** Mount the plugin and wait for the isolated preview base injection. */
async function mount(workspacePath: string): Promise<{ base: string, routes: SidebarWebRoute[] }> {
  const routes: SidebarWebRoute[] = []
  const injectListeners: Array<(table: Array<{ kind: 'global', name: string, value: unknown }>) => void> = []
  const ctx = {
    webRuntime: { trustedHosts: [] },
    webServer: {
      register: (route: SidebarWebRoute) => { routes.push(route); return () => {} },
      registerUpgrade: () => () => {},
    },
    sessions: { get: () => ({ header: { cwd: workspacePath } }) },
    tools: { register: () => () => {} },
    effect: (fn: () => void | (() => void)) => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    inject: () => () => {},
    on: (event: string, listener: unknown) => {
      if (event === 'webserver/index-inject')
        injectListeners.push(listener as (table: Array<{ kind: 'global', name: string, value: unknown }>) => void)
      return () => {}
    },
    get: () => undefined,
  }
  apply(ctx as never, {})

  let base = ''
  await vi.waitFor(() => {
    const table: Array<{ kind: 'global', name: string, value: unknown }> = []
    for (const listener of injectListeners) listener(table)
    const row = table.find(row => row.kind === 'global' && row.name === GLOBAL_NAME)
    expect(row).toBeDefined()
    base = String(row?.value ?? '')
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{32}\/$/)
  }, { timeout: 5_000 })
  return { base, routes }
}

describe('isolated HTML preview server', () => {
  it('injects a randomized loopback base and serves the page plus relative assets under it', async () => {
    const ws = workspace('serve')
    writeFileSync(join(ws, 'index.html'), '<!doctype html><link rel="stylesheet" href="./style.css"><h1>preview-ok</h1>')
    writeFileSync(join(ws, 'style.css'), 'h1 { color: red }\n')

    const { base, routes } = await mount(ws)
    expect(routes.some(route => route.path === '/sidebar/html' && route.kind === 'prefix')).toBe(true)
    // The token lives in the path, not as a guessable fixed port or a query.
    const baseUrl = new URL(base)
    expect(baseUrl.hostname).toBe('127.0.0.1')
    expect(baseUrl.search).toBe('')

    vi.stubGlobal(GLOBAL_NAME, base)
    const pageUrl = htmlUrl({ sessionId: 's', cwd: ws }, 'index.html')
    expect(pageUrl).toBe(new URL(encodeHtmlUrl('s', join(ws, 'index.html')).replace(/^\/+/, ''), base).href)

    const page = await fetch(pageUrl)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toBe(SCRIPT_SANDBOX_CSP)
    expect(await page.text()).toContain('preview-ok')

    const asset = await fetch(new URL('./style.css', pageUrl))
    expect(asset.status).toBe(200)
    expect(await asset.text()).toBe('h1 { color: red }\n')
  })

  it('refuses a wrong path token, a non-GET method, and keeps the original route fenced', async () => {
    const ws = workspace('refuse')
    writeFileSync(join(ws, 'index.html'), '<h1>secret</h1>')
    const { base, routes } = await mount(ws)
    const baseUrl = new URL(base)
    const suffix = base.slice(baseUrl.origin.length + 1) // "<token>/"
    const token = suffix.slice(0, -1)

    // Another path on the same loopback port does not reach the preview route.
    const wrong = await fetch(`${baseUrl.origin}/not-the-token/sidebar/html/s/index.html`)
    expect(wrong.status).toBe(404)

    vi.stubGlobal(GLOBAL_NAME, base)
    const pageUrl = htmlUrl({ sessionId: 's', cwd: ws }, 'index.html')
    const post = await fetch(pageUrl, { method: 'POST' })
    expect(post.status).toBe(405)

    // The original host route is still mounted behind the renderer fence.
    const route = routes.find(candidate => candidate.path === '/sidebar/html')
    expect(route).toBeDefined()
    const req = { url: encodeHtmlUrl('s', join(ws, 'index.html')), method: 'GET', headers: { host: 'evil.example' } }
    let status = 0
    const res = {
      statusCode: 200,
      headersSent: false,
      writeHead: (code: number) => { status = code },
      write: () => true,
      end: () => {},
      destroy: () => {},
    }
    await route!.handler(req as never, res as never)
    expect(status).toBe(403)
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/)
  })
})

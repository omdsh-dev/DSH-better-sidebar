/**
 * Headless-render mount lane: prove the npm-packed plugin mounts into a real
 * `dsh web` instance and renders without crashing the shell.
 *
 * The server is NOT started here — `scripts/e2e-mount.sh` boots `dsh web`
 * (with the plugin mounted through the official `dsh plugin add` channel) and
 * injects the base URL via `DSH_E2E_URL`. This spec:
 *
 *  1. seeds one workspace + one session through the host's own RPC surface
 *     (the same `workspace.create` / `session.create` calls the UI makes),
 *     so the sidebar has a real session to render;
 *  2. loads the page in headless Chromium and asserts the shell and the
 *     plugin's `[data-dsh-better-sidebar]` host mount;
 *  3. asserts the plugin's crash markers never appear (no RenderBoundary /
 *     fail() strips, no `pageerror`, no plugin-prefixed console errors);
 *  4. expands DSH's native right Sidebar, sweeps every tab type the COMPOSED
 *     guide offers (the plugin's own Files / Changes / Tasks / Side chat, plus
 *     whatever the host contributes — its own terminal and browser tab types
 *     when those packages are mounted) through its guide page, and then opens
 *     seeded files through the Files window's tree (separate mode: each file
 *     opens its own new tab, the seeded home "Files" tab stays the explorer),
 *     while response waits armed before goto prove the lazily-fetched editor
 *     chunk (client-editor.js) and the mermaid chunk (client-mermaid.js,
 *     rendered SVG diagram + zoom modal) loaded.
 *
 * Deterministic by construction: every wait is on a DOM/network marker, the
 * suite is serial (one server instance), and any crash trips the very next
 * assertion.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { PAGE_URL, composerEditable, createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage, sidebarApi } from './host'

/** Workspace the sidebar renders against (created by the lane's seeding). */
const WORKSPACE_PATH = process.env.DSH_E2E_WORKSPACE ?? join(tmpdir(), 'dsh-e2e-workspace')

/** A file seeded into the workspace, opened through the Files window's tree to
 *  exercise the file-open path (editor chunk = client-editor.js). */
const SEEDED_FILE = 'hello.txt'

/** A markdown file with a mermaid fence, opened through the Files window's
 *  tree to force the lazily-packed mermaid chunk (client-mermaid.js) to load
 *  and render a sanitized SVG diagram. */
const SEEDED_MD_FILE = 'diagram.md'

/** A GitHub-style README markdown (badge div, <details> nesting markdown,
 *  inline tags in table cells), opened through the Files window's tree to
 *  prove raw-HTML runs render as sanitized DOM and the TOC outline works. */
const SEEDED_README_FILE = 'readme-style.md'

/** A minimal draw.io document opened through the Files window's tree to force
 *  the lazy maxGraph chunk (`client-drawio.js`) and an inert SVG preview. */
const SEEDED_DRAWIO_FILE = 'architecture.drawio'

/** A 1×1 PNG for the markdown local-image probe. */
const SEEDED_PNG = 'pic.png'
const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

/**
 * The plugin's crash markers. The client mounts inside an error boundary that
 * renders a strip whose text starts with these prefixes instead of crashing
 * (see src/client/index.tsx `fail()` and src/client/RenderBoundary.tsx).
 */
const CRASH_STRIP_PATTERNS = [/^dsh-better-sidebar:/, /^\[dsh-better-sidebar\]/]

/**
 * The tab types the plugin itself contributes, plus the host-owned kind the
 * guide is asserted to still offer.
 *
 * `terminal` is DSH's own right-Sidebar type: this plugin deliberately ships
 * neither terminal nor browser (it used to own both), so the guide must show
 * exactly ONE `terminal` entry when the host mounts that package — a second
 * entry would mean the plugin is shadowing the host again.
 *
 * `browser` is deliberately NOT in this list and is asserted ABSENT below: DSH
 * 0.1.7 disables `@deepseek-ai/dsh-client-ui-sidebar-browser` outside the
 * desktop profile ("Web profiles opt in; Desktop retains sandboxed HTTP(S)
 * Browser tabs"), and every lane here drives the web profile. Listing it would
 * demand a guide entry the host itself has stopped offering.
 */
const PLUGIN_TABS = ['files', 'git', 'subagent', 'dsh-better-sidebar:sidechat', 'clues'] as const
const HOST_OWNED_TABS = ['terminal'] as const
const NATIVE_TABS: readonly string[] = [...PLUGIN_TABS, ...HOST_OWNED_TABS]

let api: APIRequestContext
/** The seeded session id (captured by seedSession; the Side Chat smoke's parent). */
let seededSessionId: string

/** Seed one workspace + one session (plus files for the editor/mermaid-chunk
 *  probes) through the host's unary RPC surface. */
async function seedSession(): Promise<void> {
  mkdirSync(WORKSPACE_PATH, { recursive: true })
  writeFileSync(join(WORKSPACE_PATH, SEEDED_FILE), 'hello from the mount lane\n')
  // The mermaid-chunk probe file: a markdown doc whose preview must fetch
  // client-mermaid.js and render the fence into an SVG diagram. The
  // reference-style link's definition sits AFTER the fence: it only
  // resolves when the preview is one single markdown parse (the mermaid
  // path must not split the document into independent MarkdownText blocks).
  writeFileSync(join(WORKSPACE_PATH, SEEDED_MD_FILE), [
    '# Diagram',
    '',
    '[before][shared]',
    '',
    '```mermaid',
    'graph TD',
    '  A[Hello] --> B[World]',
    '```',
    '',
    '[shared]: https://example.com',
    '',
    'tail text',
    '',
  ].join('\n'))
  // The local-image probe: the markdown preview's media route must serve the
  // relative path, and a data:image destination must render as an <img>.
  writeFileSync(join(WORKSPACE_PATH, SEEDED_PNG), Buffer.from(ONE_PIXEL_PNG, 'base64'))
  const seededPngUrl = pathToFileURL(join(WORKSPACE_PATH, SEEDED_PNG)).href
  // The README-style probe file: raw-HTML runs (badge wall div with an
  // embedded script, a <details> nesting a fence + heading) plus inline tags
  // inside a table cell. The script must be sanitized away in the preview.
  writeFileSync(join(WORKSPACE_PATH, SEEDED_README_FILE), [
    '# Readme Style',
    '',
    '<div align="center">',
    '  <img alt="badge" src="https://img.shields.io/badge/x-y-blue" />',
    '  <script>alert(1)</script>',
    '</div>',
    '',
    '<a id="readme-anchor"></a>',
    '## Setup',
    '',
    '![local image](pic.png)',
    '',
    `![data image](data:image/png;base64,${ONE_PIXEL_PNG})`,
    '',
    `![file url image](${seededPngUrl})`,
    '',
    '[docs link][def]',
    '',
    '<details>',
    '<summary><b>Steps</b></summary>',
    '',
    '### Inside',
    '',
    '```sh',
    'dsh plugin --profile web add x',
    '```',
    '',
    '</details>',
    '',
    '## Table',
    '',
    '| col | note |',
    '| --- | --- |',
    '| alpha | line one<br/>line two |',
    '',
    '[def]: https://example.com/def',
    '',
  ].join('\n'))
  // The draw.io probe file: a plain mxGraphModel whose label is asserted in
  // the rendered SVG. The compressed save form is covered by the unit suite;
  // this lane proves the real lazy chunk and image path.
  writeFileSync(join(WORKSPACE_PATH, SEEDED_DRAWIO_FILE), [
    '<mxGraphModel dx="900" dy="600" grid="0">',
    '  <root>',
    '    <mxCell id="0" />',
    '    <mxCell id="1" parent="0" />',
    '    <mxCell id="a" value="Drawio smoke" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">',
    '      <mxGeometry x="40" y="60" width="140" height="60" as="geometry" />',
    '    </mxCell>',
    '  </root>',
    '</mxGraphModel>',
    '',
  ].join('\n'))
  // Seeded through the lanes' dual-protocol RPC helper (./host): 0.1.1-rc.x
  // dot endpoints first, 0.1.2-alpha.1+ slash endpoints on 404 fallback, and
  // the request context carries the auth cookie when the launch URL had a
  // one-time token.
  const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: WORKSPACE_PATH })
  const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
  seededSessionId = session.value.sessionId
}

test.beforeAll(async () => {
  api = await createHostApi()
  await seedSession()
})


test.beforeEach(async ({ page }) => {
  // First-visit help has its own real-host test. These shell sweeps use an
  // acknowledged browser and navigate PAGE_URL directly rather than gotoPage.
  await page.addInitScript(() => {
    // Init scripts run in EVERY frame; a sandboxed preview frame (no
    // allow-same-origin) throws on localStorage access. Only the top document
    // carries the plugin's storage.
    if (window === window.top) localStorage.setItem('dsh-better-sidebar:clues-help-seen-v2', '1')
  })
})

test.afterAll(async () => {
  await api?.dispose()
})

/** Set the side-chat page mode through the scratch profile's settings route. */
async function setSidechatTabs(mode: 'single' | 'multiple'): Promise<void> {
  const current = await api.post(sidebarApi('settings.get'), { data: {} })
  expect(current.ok(), `settings.get: ${current.status()}`).toBe(true)
  const body = await current.json() as { value?: { pluginSettings?: Record<string, Record<string, unknown>> } }
  const pluginSettings = {
    ...(body.value?.pluginSettings ?? {}),
    sidechat: { ...(body.value?.pluginSettings?.sidechat ?? {}), tabs: mode },
  }
  const update = await api.post(sidebarApi('settings.update'), { data: { patch: { pluginSettings } } })
  expect(update.ok(), `settings.update (sidechat tabs): ${update.status()} ${await update.text()}`).toBe(true)
}

/** Stub the side-chat transport for deterministic host/DOM-only assertions. */
async function stubSidechat(page: Page): Promise<{ starts: () => number; pulls: string[] }> {
  const state = { starts: 0, pulls: [] as string[] }
  await page.route('**/sidebar/api/sidechat.*', async route => {
    const method = route.request().url().split('/').pop()
    const body = route.request().postDataJSON() as { childId?: string }
    let value: unknown = { accepted: true }
    if (method === 'sidechat.start') value = { childId: `test-thread-${++state.starts}` }
    if (method === 'sidechat.info') value = { live: false, preset: 'test' }
    if (method === 'sidechat.models') value = { available: false, groups: [], failures: [] }
    if (method === 'sidechat.events') {
      state.pulls.push(body.childId ?? '')
      value = { events: [], live: [], pending: [] }
    }
    await route.fulfill({ json: { ok: true, value } })
  })
  return { starts: () => state.starts, pulls: state.pulls }
}

test('sidechat default: repeated guide opens keep the one shared page', async ({ page }) => {
  await setSidechatTabs('single')
  const sidechat = await stubSidechat(page)
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)
  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  await expect.poll(() => sidechat.starts()).toBe(1)
  const tabs = page.locator('[data-sidebar-right-panel] [role="tab"]')
  const initial = await tabs.count()
  await page.locator('[data-dockkit-add-tab]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  // The host focuses the shared page; no second thread and no second tab.
  await expect(tabs).toHaveCount(initial)
  expect(sidechat.starts()).toBe(1)
})

test('sidechat multi-instance: both plus buttons preserve independent tabs across reload', async ({ page }) => {
  await setSidechatTabs('multiple')
  const sidechat = await stubSidechat(page)
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)
  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  await expect.poll(() => sidechat.starts()).toBe(1)
  await expect.poll(() => sidechat.pulls.includes('test-thread-1')).toBe(true)
  const tabs = page.locator('[data-sidebar-right-panel] [role="tab"]')
  const initial = await tabs.count()
  await page.locator('[data-dockkit-add-tab]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  await expect.poll(() => sidechat.starts()).toBe(2)
  await expect(tabs).toHaveCount(initial + 1)
  await expect.poll(() => sidechat.pulls.includes('test-thread-2')).toBe(true)
  await page.locator('[data-dsh-native-tab-host]:visible button[aria-label="新建对话"], [data-dsh-native-tab-host]:visible button[aria-label="New thread"]').click()
  await expect.poll(() => sidechat.starts()).toBe(3)
  await expect(tabs).toHaveCount(initial + 2)
  await expect.poll(() => sidechat.pulls.includes('test-thread-3')).toBe(true)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dsh-sidebar:v1:native-sidechat-bindings') ?? '[]') as Array<{ threadId: string }>)
  expect(saved.map(row => row.threadId).sort()).toEqual(['test-thread-1', 'test-thread-2', 'test-thread-3'])
  sidechat.pulls.length = 0
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await expect(tabs).toHaveCount(initial + 2, { timeout: 30_000 })
  for (let index = 0; index < await tabs.count(); index++) await tabs.nth(index).click()
  await expect.poll(() => new Set(sidechat.pulls).size).toBe(3)
  expect(sidechat.starts(), 'reload must not create replacement threads').toBe(3)
  await setSidechatTabs('single')
})

test('plugin mounts into the DSH shell and survives a built-in tab sweep', async ({ page }) => {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })

  // A fake Window Controls Overlay so the test can play the desktop shell's
  // native window-control band. It starts at 0 (plain-browser behaviour, so
  // every other assertion in this lane stays exactly as before); the mermaid
  // section below raises it and measures the REAL layout.
  await page.addInitScript(() => {
    const listeners = new Set<() => void>()
    const band = { height: 0, visible: true }
    Object.defineProperty(navigator, 'windowControlsOverlay', {
      configurable: true,
      value: {
        get visible() { return band.visible },
        getTitlebarAreaRect: () => ({ x: 0, y: 0, width: window.innerWidth, height: band.height }),
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'geometrychange') listeners.add(listener)
        },
        removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener) },
      },
    })
    ;(window as unknown as { __setTitlebarBand(height: number): void }).__setTitlebarBand = (height) => {
      band.height = height
      for (const listener of listeners) listener()
    }
  })

  // Load the shell. The app renders into #root; the plugin appends its own
  // [data-dsh-better-sidebar] host once its client half activates.
  //
  // The editor chunk (client-editor.js) loads as soon as ANY files-window tab
  // renders — the seeded home tab mounts the moment the panel expands, long
  // before the tree click below — so the response wait must be armed BEFORE
  // goto, or it misses the fetch and times out.
  const editorChunk = page.waitForResponse(
    (response) => response.url().includes('/sidebar/bundle/editor.js'),
    { timeout: 120_000 },
  )
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 90_000 })
  const sidebar = page.locator('[data-dsh-better-sidebar]')
  await expect(sidebar).toBeAttached({ timeout: 90_000 })
  // The unified panel host: the fixed containing block every panel lives in
  // (data-dsh-panel-host). Its presence is part of the injection contract.
  await expect(page.locator('[data-dsh-panel-host]')).toBeAttached({ timeout: 90_000 })
  // The host's global z-index is part of the layering contract: it must
  // sit above the AppFrame overlay layer (20) and below DSH's ui-cordis
  // dynamic-plugin panel (fixed, 30) so that surface is never hidden behind
  // the workbench, and below the DSH float stack (100+).
  const hostZ = await page.locator('[data-dsh-panel-host]').evaluate(
    (el) => Number.parseFloat(getComputedStyle(el).zIndex),
  )
  expect(hostZ).toBeGreaterThan(20)
  expect(hostZ).toBeLessThan(30)

  // A keyless boot stacks onboarding takeovers that mask the whole shell; see
  // dismissOnboarding.
  await dismissOnboarding(page)

  // The seeded session must give the sidebar a session scope: without it the
  // workbench has no pane to render and the tab sweep is impossible.
  const tabBar = sidebar.locator('[title]')
  await expect(tabBar.first()).toBeAttached({ timeout: 90_000 })

  // Regression: with the panels still COLLAPSED, the document must not grow
  // beyond the viewport. Collapsed panels are slid off-screen with
  // `transform: translate(102%)`, and a transformed element still
  // contributes to its ancestors' scrollable overflow — unclipped, the
  // hidden panels extended the document's scroll area and the whole page
  // became draggable left-right and up-down. The panel host clips at the
  // viewport edge (overflow: hidden), so scrollWidth/scrollHeight must stay
  // within the viewport here. (Assert <= not == : a classic scrollbar
  // narrows clientWidth, so scrollWidth may sit slightly under innerWidth.)
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          overflowX: document.documentElement.scrollWidth <= window.innerWidth,
          overflowY: document.documentElement.scrollHeight <= window.innerHeight,
        })),
      { timeout: 30_000 },
    )
    .toEqual({ overflowX: true, overflowY: true })

  // Crash-marker assertions shared by every step.
  const assertNoCrash = async (): Promise<void> => {
    await expect
      .poll(async () => pageErrors, { timeout: 5_000 })
      .toEqual([])
    // Fail with the actual strip text so a regression is diagnosable from
    // the test report alone (a strip renders the client fail() message).
    const stripTexts = await sidebar.locator('div').evaluateAll(
      (nodes, patterns) => nodes.filter((node) => {
        const text = (node.textContent ?? '').trim()
        return patterns.some((pattern) => pattern.test(text))
      }).map((node) => (node.textContent ?? '').trim()),
      CRASH_STRIP_PATTERNS,
    )
    expect(stripTexts, 'a dsh-better-sidebar error strip is present in the sidebar').toEqual([])
  }

  // The native Sidebar's way in lives in the conversation header's corner,
  // which DSH renders only for a session with content — the seeded session
  // starts blank, so give it one message first.
  await sendFirstMessage(page)

  // The plugin's own surface is the bottom workbench: its expand/collapse
  // control is registered into DSH's session-header utilities (the header's
  // corner belongs to the native sidebar), and the workbench host itself is
  // mounted. Both are stable addressing surfaces for user CSS / presets.
  // 宿主会为每个保留会话渲染隐藏的会话头副本（rect 仍在）——入口断言看**可见**的那个，
  // 而不是统计 attached 节点数。
  await expect(page.locator('[data-dsh-bottom-toggle]:visible').first()).toBeAttached({ timeout: 30_000 })
  await expect(page.locator('[data-dsh-bottom-panel]')).toBeAttached()

  // DSH 0.1.5 owns the right column: the plugin contributes tab TYPES to the
  // host's native right Sidebar instead of drawing its own panel. Open it
  // through the host's own control (the conversation header's corner) and
  // drive the plugin's content from the guide page the surface seeds.
  const pane = page.locator('[data-sidebar-right-panel]')
  const addTab = page.locator('[data-dockkit-add-tab]').first()
  await page.locator('[data-sidebar-right-expand]').first().click()
  await expect(pane).toBeVisible({ timeout: 30_000 })
  await expect(
    page.locator('[data-sidebar-right-guide]'),
    'a freshly expanded surface shows the guide page',
  ).toBeVisible({ timeout: 30_000 })

  // The start page is the PLUGIN's chain takeover, not the host's shipped
  // guide: the marker exists only on the plugin's grid, and its column count
  // follows the measured pane width (two columns from 520px on).
  const startPage = page.locator('[data-dsh-guide-grid]')
  await expect(startPage, 'the plugin start-page takeover must own the guide body').toBeVisible({ timeout: 30_000 })
  const startPageGeometry = await startPage.evaluate((element) => ({
    width: element.clientWidth,
    columns: element.getAttribute('data-guide-columns'),
    align: element.getAttribute('data-guide-align'),
  }))
  expect(startPageGeometry.columns).toBe(startPageGeometry.width >= 520 ? '2' : '1')
  expect(startPageGeometry.align).toBe('center')
  expect(await startPage.locator('[data-sidebar-right-guide-entry]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-sidebar-right-guide-entry'))))
    .toEqual(['files', 'dsh-better-sidebar:sidechat', 'git', 'clues', 'subagent', 'terminal'])
  const clueCard = startPage.locator('[data-sidebar-right-guide-entry="clues"]')
  await expect(clueCard).toContainText('Clues (beta)')
  await expect(clueCard).toContainText('A context hub for local files, Feishu and GitHub')
  await expect(startPage.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]')).not.toContainText('beta')
  // The host's terminal card keeps its native shell menu under the takeover.
  await expect(
    page.locator('[data-sidebar-right-guide-entry="terminal"] [data-guide-shell-menu]'),
    'the terminal card must expose the host shell menu',
  ).toHaveCount(1, { timeout: 30_000 })

  // More opens the same settings surface, not a second settings document.
  await startPage.locator('[data-guide-more]').click()
  await page.getByRole('menuitem', { name: 'Sidebar settings', exact: true }).click()
  const guideSettings = pane.locator('[data-window-docked="true"]').filter({ has: page.locator('[data-sidebar-settings]') })
  await expect(guideSettings).toBeVisible()
  await expect(guideSettings.locator('[data-sidebar-settings]')).toContainText('General')
  await guideSettings.locator('[data-window-float]').click()
  const floatingGuideSettings = page.locator('[data-floating-window]').filter({ has: page.locator('[data-sidebar-settings]') })
  await floatingGuideSettings.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(startPage).toBeVisible()

  // Every built-in descriptor must be registered as a native tab type: the
  // guide lists one entry per type, so a missing entry is a real regression
  // (descriptor removed, registration failed, or the type got disabled).
  for (const kind of NATIVE_TABS) {
    await expect(
      page.locator(`[data-sidebar-right-guide-entry="${kind}"]`),
      `the plugin's native tab type "${kind}" is not offered by the guide`,
    ).toHaveCount(1)
  }

  // The browser kind the plugin handed to the host is NOT offered on a web
  // profile: DSH 0.1.7 mounts its browser package only for the desktop
  // profile. Pinned rather than merely omitted, so a future lane that starts
  // seeing a browser entry learns the host changed its mind.
  await expect(
    page.locator('[data-sidebar-right-guide-entry="browser"]'),
    'the web profile must not offer a browser guide entry at DSH 0.1.7',
  ).toHaveCount(0)

  // Compare real boxes with the official compass title: jsdom cannot catch
  // a nested inline SVG's baseline offset or the host gap plus our margin.
  const chipGeometry = (node: Element) => {
    const svg = node.querySelector('svg')!
    const icon = svg.getBoundingClientRect()
    const row = node.getBoundingClientRect()
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    let text: Node | null
    while ((text = walker.nextNode()) !== null) {
      if (text.textContent?.trim() && !svg.contains(text)) break
    }
    if (text === null) throw new Error('tab title text is missing')
    const range = document.createRange()
    range.selectNodeContents(text)
    return {
      width: icon.width,
      height: icon.height,
      gap: range.getBoundingClientRect().left - icon.right,
      offset: icon.top + icon.height / 2 - (row.top + row.height / 2),
    }
  }
  const activeChipTitle = pane.locator('[data-dockkit-tab][aria-selected="true"] [data-dockkit-tab-title]').first()
  const officialGeometry = await activeChipTitle.evaluate(chipGeometry)

  // Sweep every type through the guide. Each open mounts a real viewer (the
  // editor and mermaid chunks arrive lazily); a failure anywhere surfaces as a
  // pageerror or a crash strip, both of which the next assertion sees. A pane
  // holds one guide tab, so re-seed it through the strip's add control before
  // every pick.
  for (const kind of NATIVE_TABS) {
    if (await page.locator('[data-sidebar-right-guide]').count() === 0) await addTab.click()
    const entry = page.locator(`[data-sidebar-right-guide-entry="${kind}"]`)
    await expect(entry, `guide entry "${kind}" must be reachable`).toHaveCount(1, { timeout: 30_000 })
    let changesRequests = 0
    /** Count the session-event requests the browser actually issues while idle. */
    const countChangesRequest = (request: { url(): string }): void => {
      if (request.url().includes('/sidebar/api/changes.ops')) changesRequests += 1
    }
    if (kind === 'git') page.on('request', countChangesRequest)
    await entry.click()
    if (kind === 'git') {
      await page.locator('[data-dsh-native-tab-host]:visible').getByRole('tab', { name: /^(Session|本轮文件)$/ }).click()
      await page.waitForTimeout(8_000)
      page.off('request', countChangesRequest)
      expect(changesRequests, '空窗 8 秒内应有一次基线请求和一条等待中的增量请求').toBe(2)
    }
    await page.waitForTimeout(1_500)
    await assertNoCrash()
    if (kind === 'files' || kind === 'git') {
      const geometry = await activeChipTitle.evaluate(chipGeometry)
      expect(geometry.width).toBe(officialGeometry.width)
      expect(geometry.height).toBe(officialGeometry.height)
      expect(Math.abs(geometry.gap - officialGeometry.gap), `${kind} icon/title spacing`).toBeLessThan(0.5)
      expect(Math.abs(geometry.offset - officialGeometry.offset), `${kind} icon vertical centring`).toBeLessThan(0.5)
    }
  }

  // The sweep opened the Side Chat type, whose view auto-creates a thread and
  // polls the transcript — that poll MUST ride the plugin's own
  // sidechat.events route (the host transport this lane locks). The poll runs
  // only while the tab is visible, so activate it first — THROUGH ITS GUIDE
  // ENTRY, not by chip text: the chip follows the thread's own display title
  // once the tab keeps its record (the state-retention fix), so `/Side Chat/`
  // no longer names it.
  if (await page.locator('[data-sidebar-right-guide]').count() === 0) await addTab.click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  await expect
    .poll(
      () => page.evaluate(() =>
        performance.getEntriesByType('resource').some(entry => entry.name.includes('/sidebar/api/sidechat.events'))),
      { timeout: 30_000 },
    )
    .toBe(true)

  // The native tab body host is a BLOCK scroller with a definite height, not a
  // flex container, so a tab root that only declares `flex: 1` collapses to its
  // content height — exactly how the side-chat composer used to drift away from
  // the pane bottom. The native adapter wraps every body in a full-height column
  // host; assert the box really fills its pane and the composer sits on the
  // pane's floor. This is the regression guard for that fill contract.
  await expect
    .poll(
      () => page.evaluate(() => {
        const hosts = [...document.querySelectorAll('[data-dsh-native-tab-host]')]
        const host = hosts.find(element => element.getBoundingClientRect().height > 0)
        if (host === undefined) return 'no visible native tab host'
        // The wrapper's parent is the SLOT HOST, which renders with
        // `display: contents` and therefore has no box of its own; the pane
        // body is the first ancestor that actually draws one.
        const view = host.ownerDocument.defaultView
        let paneBody = host.parentElement
        while (paneBody !== null && (view?.getComputedStyle(paneBody).display ?? '') === 'contents') {
          paneBody = paneBody.parentElement
        }
        if (paneBody === null) return 'the native tab host has no boxed ancestor'
        const fillGap = Math.round(paneBody.getBoundingClientRect().height - host.getBoundingClientRect().height)
        if (Math.abs(fillGap) > 2) return `tab body does not fill its pane: gap ${fillGap}px`
        const composer = document.querySelector('[class*="sidechatComposer"]')
        if (composer === null) return 'the side-chat composer is not rendered'
        // The composer's own 8px bottom margin is the only allowed gap.
        const bottomGap = Math.round(paneBody.getBoundingClientRect().bottom - composer.getBoundingClientRect().bottom)
        return bottomGap <= 12 ? 'filled' : `the composer sits ${bottomGap}px above the pane bottom`
      }),
      { timeout: 30_000 },
    )
    .toBe('filled')

  // DSH 0.1.5-rc.1+ renders a guide entry's `description` line only while
  // the guide lists at most 4 entries (`MAX_DESCRIBED_ENTRIES` in the host's
  // GuideBody) — a longer list drops every description and shows titles
  // alone. Shrink the enabled set through the plugin's OWN settings route
  // (scratch-profile prefs only, never the user's) so three types stay
  // enabled (files / sidechat / browser), then require the Files capsule to
  // really grow its description line. This is the host-side proof of the
  // rc.1 description restore: before it every entry was a title-only
  // capsule, so no entry count could ever surface the text.
  const settingsGet = await api.post(sidebarApi('settings.get'), { data: {} })
  expect(settingsGet.ok(), `settings.get: ${settingsGet.status()}`).toBe(true)
  const settingsGetBody = (await settingsGet.json()) as { value?: { tabsEnabled?: Record<string, boolean> } }
  const originalTabsEnabled = settingsGetBody.value?.tabsEnabled ?? {}
  /** The types this check switches off (leaving three entries, i.e. ≤4). */
  const shrunken = ['git', 'subagent'] as const
  try {
    // Send the FULL map back (the route's patch is key-wise merged, so a
    // full map is correct whether the host merges or replaces).
    const tabsEnabled: Record<string, boolean> = { ...originalTabsEnabled }
    for (const id of shrunken) tabsEnabled[id] = false
    const tabsUpdate = await api.post(sidebarApi('settings.update'), { data: { patch: { tabsEnabled } } })
    expect(tabsUpdate.ok(), `settings.update (tabsEnabled): ${tabsUpdate.status()} ${await tabsUpdate.text()}`).toBe(true)
    // Re-seed the guide (a pane holds one guide tab) and wait for the
    // shrunken list: the three remaining entries render their descriptions.
    if (await page.locator('[data-sidebar-right-guide]').count() === 0) await addTab.click()
    const filesCapsule = page.locator('[data-sidebar-right-guide-entry="files"]')
    await expect(filesCapsule, 'the Files entry must still be offered after the shrink').toHaveCount(1, { timeout: 30_000 })
    await expect(
      filesCapsule,
      'with ≤4 guide entries the Files capsule must render its description line',
    ).toContainText('workspace tree', { timeout: 30_000 })
    for (const disabled of shrunken) {
      await expect(
        page.locator(`[data-sidebar-right-guide-entry="${disabled}"]`),
        `the disabled "${disabled}" type must leave the guide`,
      ).toHaveCount(0)
    }
  } finally {
    // Restore the profile's original prefs even on failure. The patch merges
    // key-wise, so sending the original map back is NOT enough — the three
    // `false` entries written above would survive. Every key this check
    // touched is restored explicitly (an absent key means enabled, so a key
    // the profile never set goes back to `true`). This lane's later tests
    // (perf.e2e.ts) sweep the guide and would otherwise find types missing.
    const restored: Record<string, boolean> = { ...originalTabsEnabled }
    for (const id of shrunken) restored[id] = originalTabsEnabled[id] ?? true
    const restore = await api.post(sidebarApi('settings.update'), { data: { patch: { tabsEnabled: restored } } })
    expect(restore.ok(), `settings.update (restore tabsEnabled): ${restore.status()} ${await restore.text()}`).toBe(true)
  }

  // Side Chat host-route smoke against the REAL host: create a thread child
  // under the seeded session (custom-seed creation through AgentRegistry),
  // deliver a follow-up, cancel, and release it. The turn itself cannot run
  // (keyless boot has no model route), but admission + creation + the wire
  // envelope must all succeed — this is the deepest functional proof the
  // mount lane can make without a provider, and it is what caught the 0.1.5
  // `sessionPersistence.inspect` removal.
  const start = await api.post(sidebarApi('sidechat.start'), {
    data: { sessionId: seededSessionId, question: 'mount lane smoke' },
  })
  expect(start.ok(), `sidechat.start: ${start.status()} ${await start.text()}`).toBe(true)
  const startBody = (await start.json()) as { ok: boolean; value?: { childId?: string }; error?: { code?: string; message?: string } }
  expect(startBody.ok, `sidechat.start envelope: ${JSON.stringify(startBody)}`).toBe(true)
  const childId = startBody.value?.childId
  expect(childId, 'sidechat.start must return a child session id').toMatch(/^session-/)
  const list = await hostRpc<{ items: Array<{ sessionId: string }> }>(api, 'session.list', {})
  expect(
    list.value.items.some(item => item.sessionId === childId),
    'the thread child must appear in the host session list',
  ).toBe(true)
  const eventsLive = await api.post(sidebarApi('sidechat.events'), { data: { childId } })
  expect(eventsLive.ok(), `sidechat.events (live): ${eventsLive.status()} ${await eventsLive.text()}`).toBe(true)
  const eventsLiveBody = (await eventsLive.json()) as { ok: boolean; value?: { events?: Array<{ type: string }>; live?: unknown[]; pending?: unknown[] } }
  expect(eventsLiveBody.ok, `sidechat.events envelope: ${JSON.stringify(eventsLiveBody)}`).toBe(true)
  expect(Array.isArray(eventsLiveBody.value?.events), 'sidechat.events must answer an events array').toBe(true)
  expect(Array.isArray(eventsLiveBody.value?.live), 'sidechat.events must answer a live-delta array').toBe(true)
  expect(Array.isArray(eventsLiveBody.value?.pending), 'sidechat.events must answer a pending-queue array').toBe(true)
  // Nothing is queued yet, so the queue is empty and dequeue is a no-op.
  const dequeueIdle = await api.post(sidebarApi('sidechat.dequeue'), { data: { childId } })
  expect(dequeueIdle.ok(), `sidechat.dequeue (idle): ${dequeueIdle.status()} ${await dequeueIdle.text()}`).toBe(true)
  const dequeueIdleBody = (await dequeueIdle.json()) as { value?: { accepted?: boolean; removed?: number } }
  expect(dequeueIdleBody.value, 'sidechat.dequeue must answer {accepted, removed}').toMatchObject({ accepted: true, removed: 0 })
  // The per-thread model picker's catalog: the host service is present in the
  // web profile, so the picker must be able to list groups (its ABSENCE is
  // also a valid answer — `available: false` — but the shape must hold).
  const models = await api.post(sidebarApi('sidechat.models'), { data: {} })
  expect(models.ok(), `sidechat.models: ${models.status()} ${await models.text()}`).toBe(true)
  const modelsBody = (await models.json()) as { ok: boolean; value?: { available?: boolean; groups?: unknown[] } }
  expect(modelsBody.value, 'sidechat.models must answer {available, groups}').toMatchObject({ available: expect.any(Boolean) })
  expect(Array.isArray(modelsBody.value?.groups), 'sidechat.models must answer a groups array').toBe(true)
  // Model selection validates through the host LLM service: an unroutable
  // provider is a bad-request, never a silent acceptance.
  const badModel = await api.post(sidebarApi('sidechat.model'), {
    data: { childId, provider: 'definitely-not-a-provider', model: 'nope' },
  })
  const badModelBody = (await badModel.json()) as { ok: boolean; error?: { code?: string } }
  expect(badModelBody.ok, 'an unroutable model must be rejected').toBe(false)
  expect(badModelBody.error?.code, 'the rejection must be a bad-request').toBe('bad-request')
  for (const method of ['sidechat.prompt', 'sidechat.cancel', 'sidechat.dispose']) {
    const response = await api.post(sidebarApi(method), {
      data: method === 'sidechat.prompt' ? { childId, text: 'follow-up' } : { childId },
    })
    expect(response.ok(), `${method}: ${response.status()} ${await response.text()}`).toBe(true)
  }
  // After dispose the agent is gone: the same read must fall back to the
  // PERSISTED log (the cold path a re-opened tab polls).
  const eventsCold = await api.post(sidebarApi('sidechat.events'), { data: { childId } })
  expect(eventsCold.ok(), `sidechat.events (cold): ${eventsCold.status()} ${await eventsCold.text()}`).toBe(true)
  // A cold thread has no live inbox, so dequeue reports nothing removed
  // instead of failing (the queue is a runtime object).
  const dequeueCold = await api.post(sidebarApi('sidechat.dequeue'), { data: { childId, messageId: 'nope' } })
  expect(dequeueCold.ok(), `sidechat.dequeue (cold): ${dequeueCold.status()} ${await dequeueCold.text()}`).toBe(true)
  const dequeueColdBody = (await dequeueCold.json()) as { value?: { removed?: number } }
  expect(dequeueColdBody.value, 'a cold dequeue removes nothing').toMatchObject({ accepted: true, removed: 0 })

  // The editor chunk (client-editor.js) only loads when the plugin's files
  // window renders. The plugin took the built-in `files` kind over, so the
  // guide's Files entry IS the plugin's explorer: open it and click the seeded
  // file in its tree — the highest-risk surface (CodeMirror chunk + fs routes).
  if (await page.locator('[data-sidebar-right-guide]').count() === 0) await addTab.click()
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()
  const fileRow = pane.locator(`[role="button"][title$="${SEEDED_FILE}"]:visible`)
  await expect(fileRow, `the seeded "${SEEDED_FILE}" file must appear in the plugin's explorer`).toHaveCount(1, { timeout: 30_000 })
  // Click near the row's LEFT edge: hovering reveals an @-reference button at
  // the row's right end, and a center click on a narrow dock lands on it
  // (referencing the file into the composer instead of opening it).
  await fileRow.click({ position: { x: 8, y: 8 } })
  await editorChunk
  await expect(
    pane.locator('.cm-editor').first(),
    'the plugin editor must render the seeded file inside the native tab',
  ).toBeVisible({ timeout: 30_000 })
  // Find-in-file (Cmd/Ctrl+F): the plain-text tab is a code viewer with no
  // edit toggle — the editor is mounted in its "preview" (read-mostly)
  // surface, which must search too. The extension rides the SHARED base
  // extension list, so this proves the search panel opens in a real browser
  // against the lazily-loaded editor chunk (the jsdom spec covers the unit
  // level). Mod is Cmd on macOS, Ctrl everywhere else.
  await pane.locator('.cm-content:visible').first().click()
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+f`)
  const searchPanel = pane.locator('.cm-panels-top .cm-search')
  await expect(
    searchPanel,
    'Cmd/Ctrl+F must open the top-pinned search panel in the code viewer',
  ).toHaveCount(1, { timeout: 10_000 })
  await page.keyboard.press('Escape')
  await expect(searchPanel, 'Escape must close the search panel').toHaveCount(0, { timeout: 10_000 })
  await page.waitForTimeout(1_500)
  await assertNoCrash()

  // The mermaid chunk (client-mermaid.js) only loads when a previewed markdown
  // file contains a mermaid fence. Open the seeded diagram file from the
  // explorer and require the full round-trip: chunk fetch + sanitized SVG
  // diagram in the preview.
  const mermaidChunk = page.waitForResponse(
    (response) => response.url().includes('/sidebar/bundle/mermaid.js'),
    { timeout: 30_000 },
  )
  await pane.getByRole('tab', { name: /Files|文件/ }).first().click()
  const mdRow = pane.locator(`[role="button"][title$="${SEEDED_MD_FILE}"]:visible`)
  await expect(mdRow, `the seeded "${SEEDED_MD_FILE}" file must appear in the plugin's explorer`).toHaveCount(1, { timeout: 30_000 })
  await mdRow.click({ position: { x: 8, y: 8 } })
  // The editor tab keeps its CodeMirror host mounted and hides it in preview
  // mode; whether CodeMirror has virtualized the document's last line by now is
  // a matter of when its hidden view was measured, so the matching element is
  // not stable. Only the VISIBLE copy is the preview this assertion is about.
  await expect(
    pane.getByText('tail text').filter({ visible: true }),
    'the markdown preview must render the seeded document',
  ).toHaveCount(1, { timeout: 30_000 })
  await mermaidChunk
  await expect(
    pane.locator('[data-mermaid-diagram] svg'),
    'the mermaid fence must render into an SVG diagram in the markdown preview',
  ).toHaveCount(1, { timeout: 30_000 })
  await expect(
    pane.locator('[data-mermaid-diagram]').first(),
    'the diagram node labels must render inside the SVG',
  ).toContainText('Hello', { timeout: 30_000 })
  // Cross-fence semantics: the reference-style link [before][shared] must
  // resolve to the definition that sits AFTER the fence — proof that the
  // preview is a single markdown parse and not per-fence fragments.
  await expect(
    pane.locator('a[href="https://example.com"]').first(),
    'reference-style links with definitions across a mermaid fence must resolve',
  ).toContainText('before', { timeout: 30_000 })
  // Click-to-enlarge: clicking the diagram opens the zoom modal (portalled to
  // document.body), Esc closes it again.
  const modal = page.locator('[data-mermaid-modal]')
  await pane.locator('[data-mermaid-diagram] svg').first().click()
  await expect(modal, 'clicking the diagram must open the zoom modal').toHaveCount(1, { timeout: 10_000 })
  // Issue #683: the modal must zoom the CONTENT while the painted card stays
  // put. Measured in the real browser because this is a LAYOUT defect — jsdom
  // reports every rect as 0 and cannot tell the two apart. The pre-fix code
  // painted the card on the transformed <svg>, so three "+" steps grew the
  // white sheet 1.728× together with the diagram and the content:viewport
  // ratio never changed ("跟没有缩放没区别"); the same three steps must now
  // leave the viewport's box byte-identical.
  const zoomGeometry = await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('[data-mermaid-viewport]')
    const stage = viewport?.parentElement ?? null
    const svg = viewport?.querySelector('svg') ?? null
    const box = (element: Element | null): { width: number; height: number } => {
      const rect = element?.getBoundingClientRect()
      return { width: Math.round(rect?.width ?? 0), height: Math.round(rect?.height ?? 0) }
    }
    const scaleOf = (element: Element | null): number => {
      const matrix = /matrix\(([-\d.]+)/.exec(element === null ? '' : getComputedStyle(element).transform)
      return matrix === null ? 1 : Number(matrix[1])
    }
    const before = {
      stage: box(stage), viewport: box(viewport), svg: box(svg), scale: scaleOf(svg),
      stageBackground: stage === null ? '' : getComputedStyle(stage).backgroundColor,
      svgBackground: svg === null ? '' : getComputedStyle(svg).backgroundColor,
      svgPadding: svg === null ? '' : getComputedStyle(svg).padding,
    }
    const zoomIn = [...document.querySelectorAll<HTMLButtonElement>('[data-mermaid-modal] button')]
      .find(button => button.textContent === '+')
    for (let step = 0; step < 3; step += 1) zoomIn?.click()
    const after = { stage: box(stage), viewport: box(viewport), svg: box(svg), scale: scaleOf(svg) }
    return { before, after }
  })
  expect(
    zoomGeometry.before.scale,
    'the modal must open framed at or below 1:1 instead of clipping the diagram at 100%',
  ).toBeLessThanOrEqual(1)
  expect(
    zoomGeometry.before.svg.height,
    'the framed diagram must fit inside the viewport',
  ).toBeLessThanOrEqual(zoomGeometry.before.viewport.height + 1)
  expect(
    zoomGeometry.after.scale,
    'the + button must scale the content up',
  ).toBeGreaterThan(zoomGeometry.before.scale)
  expect(zoomGeometry.after.svg, 'the content grows').not.toEqual(zoomGeometry.before.svg)
  expect(
    zoomGeometry.after.viewport,
    'the viewport must NOT scale with the content (issue #683)',
  ).toEqual(zoomGeometry.before.viewport)
  expect(
    zoomGeometry.after.stage,
    'the painted card must NOT scale with the content either',
  ).toEqual(zoomGeometry.before.stage)
  expect(
    zoomGeometry.before.stageBackground,
    'the card surface belongs to the fixed stage',
  ).not.toBe('rgba(0, 0, 0, 0)')
  expect(
    zoomGeometry.before.svgBackground,
    'the transformed svg must carry no surface of its own',
  ).toBe('rgba(0, 0, 0, 0)')
  expect(zoomGeometry.before.svgPadding, 'nor the padding ring').toBe('0px')
  // While it is up, the modal is the plugin's OTHER viewport-sized BODY CHILD:
  // without the app-region reset the shell's blanket `body > :not(#root)`
  // no-drag makes it cancel every window-drag strip (and the macOS
  // double-click-title zoom) until it closes — issue #772. Measured against the
  // SHELL's own darwin rules (present in this page's stylesheet, activated by
  // the platform attribute) rather than a copy: the modal must compute the
  // neutral `none`, while its toolbar buttons keep `no-drag` so a click on them
  // is never a window drag.
  const modalRegions = await page.evaluate(() => {
    const previous = document.documentElement.dataset.platform
    document.documentElement.dataset.platform = 'darwin'
    const modalElement = document.querySelector('[data-mermaid-modal]')
    const region = (element: Element | null): string => element === null
      ? 'missing'
      : getComputedStyle(element).getPropertyValue('-webkit-app-region').trim()
    const result = { modal: region(modalElement), button: region(modalElement?.querySelector('button') ?? null) }
    if (previous === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = previous
    return result
  })
  expect(modalRegions.modal, 'the zoom modal must opt out of app-region computation').toBe('none')
  // DSH 0.2.2 removed the blanket control rule: only chrome rows/controls
  // declare no-drag, and everything else computes the neutral `initial`
  // (`none`), which contributes no drag box. That is exactly what a toolbar
  // button inside the modal needs — a click must never start a window drag.
  expect(modalRegions.button, 'its buttons must never start a window drag').toBe('none')
  // Issue #805: the shell draws its native window controls OVER the page's
  // top-right and those pointer events never reach the document, so the
  // toolbar must sit below that band. At the reporter's 42px overlay a bare
  // 16px inset left only the bottom 10px of each 36px button clickable while
  // `elementFromPoint` still answered the button — the control read as dead.
  // Play the band and measure the real layout.
  const toolbar = page.locator('[data-mermaid-modal] [data-mermaid-toolbar]')
  const toolbarTop = async (): Promise<number> => await toolbar.evaluate(
    (element) => Math.round(element.getBoundingClientRect().top),
  )
  expect(await toolbarTop(), 'with no band the toolbar keeps its 16px inset').toBe(16)
  await page.evaluate(() => {
    ;(window as unknown as { __setTitlebarBand(h: number): void }).__setTitlebarBand(36)
  })
  await expect.poll(toolbarTop, 'a 36px band must push the toolbar clear of it').toBe(52)
  await page.evaluate(() => {
    ;(window as unknown as { __setTitlebarBand(h: number): void }).__setTitlebarBand(0)
  })
  await expect.poll(toolbarTop, 'shrinking the band must pull the toolbar back').toBe(16)
  await page.keyboard.press('Escape')
  await expect(modal, 'Esc must close the zoom modal').toHaveCount(0, { timeout: 10_000 })
  await assertNoCrash()

  // Selection references commit as CHIPS, not quoted blocks: select a line in
  // the markdown preview, click the floating "add to conversation" button, and
  // require the composer to hold one reference chip whose label is
  // `path:lines` — with no fenced body anywhere in the draft. This is the
  // whole point of the chip path: a host that ignores the reference-insert
  // event degrades to plain text and fails right here.
  // Seed the draft with a word that does NOT end in whitespace: the host's
  // chip insert only adds a space after the chip, so without the plugin's own
  // leading separator the chip would read `hello` + chip with no gap.
  const composer = composerEditable(page)
  await composer.click()
  await page.keyboard.type('hello')
  const previewLine = pane.locator('p', { hasText: 'tail text' }).first()
  // A real drag selects the text and fires mouseup with the selection still
  // live; a synthetic triple-click can clear it before mouseup reaches the
  // preview container's handler.
  const lineBox = await previewLine.boundingBox()
  expect(lineBox, 'the preview line must have a measurable box').not.toBeNull()
  await page.mouse.move(lineBox!.x + 1, lineBox!.y + lineBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(lineBox!.x + lineBox!.width - 1, lineBox!.y + lineBox!.height / 2, { steps: 8 })
  await page.mouse.up()
  const selectionMenu = page.locator('[data-clue-selection-menu]')
  await expect(selectionMenu, 'selecting preview text must raise the selection action menu')
    .toBeVisible({ timeout: 10_000 })
  await selectionMenu.locator('[data-clue-selection-action="insertMain"]').click()
  // `data-composer-chip` is the host's own anchor for a composer chip (its
  // JSDoc names e2e as the reason it exists) — a bare `[class*="reference"]`
  // match could land on any element whose hashed class happens to contain it.
  //
  // The chip's VISIBLE label is the localized `quoteChip` string ("引用 …" /
  // "Quote …") carrying the file name and line range; the compact `path:line`
  // form is the chip's clipboard text, not its face (#1111). Match the file
  // name, not the separator, and require exactly one chip so a duplicated
  // insert still fails.
  const chip = page.locator('[data-composer-chip]').filter({ hasText: SEEDED_MD_FILE })
  await expect(chip, 'the selection must land in the composer as a reference chip')
    .toHaveCount(1, { timeout: 10_000 })
  // A selection chip's `ref` is a fenced block, not a path: the host must not
  // mark it openable, or a click would hand that block to the file opener.
  await expect(chip, 'a selection chip must not advertise itself as openable')
    .not.toHaveClass(/openable/u)
  const composerText = await composer.innerText()
  expect(composerText, 'the draft must not carry the quoted body the chip replaced')
    .not.toContain('```')
  // The chip must not fuse with the word typed before it. The exact separator
  // is the composer's business (Lexical may render it as a line break rather
  // than a space), so assert the boundary, not the character.
  expect(composerText, 'the chip must not stick to the word typed before it')
    .toMatch(/hello\s/u)
  await assertNoCrash()

  // README-style markdown (raw-HTML runs + TOC): open the seeded file and
  // require the full round-trip — sanitized HTML leaves (badge image as a real
  // element, active content stripped), markdown nested inside the unclosed
  // <details> run, the inline pass turning the table cell's <br/> into an
  // element, the reference link resolving across the HTML run, and the TOC
  // outline jumping into the collapsed details (auto-expanding it).
  await pane.getByRole('tab', { name: /Files|文件/ }).first().click()
  const readmeRow = pane.locator(`[role="button"][title$="${SEEDED_README_FILE}"]:visible`)
  await expect(
    readmeRow,
    `the seeded "${SEEDED_README_FILE}" file must appear in the plugin's explorer`,
  ).toHaveCount(1, { timeout: 30_000 })
  await readmeRow.click({ position: { x: 8, y: 8 } })
  await expect(
    pane.locator('[data-dsh-html-segment] img[src*="img.shields.io"]'),
    'the badge-wall div must render its image as a real element',
  ).toHaveCount(1, { timeout: 30_000 })
  // Local image: a relative markdown destination must resolve through the
  // plugin media route and actually decode. Data image: the vocabulary now
  // admits data:image, so it must render as an <img>, not alt text.
  const localImages = pane.locator('img[src*="/sidebar/file"]')
  await expect(localImages, 'the relative and file: URL markdown images must render through the media route').toHaveCount(2, { timeout: 30_000 })
  for (let index = 0; index < 2; index += 1) {
    const image = localImages.nth(index)
    await image.scrollIntoViewIfNeeded()
    await expect.poll(
      () => image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
      { message: 'each local markdown image (relative and file: URL) must decode in the real browser' },
    ).toBeGreaterThan(0)
  }
  const dataImage = pane.locator('img[src^="data:image/png;base64,"]').first()
  await expect(dataImage, 'a markdown data:image must render as an <img>').toHaveCount(1, { timeout: 30_000 })
  await dataImage.scrollIntoViewIfNeeded()
  await expect.poll(
    () => dataImage.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    { message: 'the data:image markdown image must decode' },
  ).toBeGreaterThan(0)
  await expect(
    pane.locator('script'),
    'the embedded <script> must be sanitized away',
  ).toHaveCount(0)
  // Scoped by the authored summary, not by the whole panel: the Side Chat tab
  // keeps its own <details> controls (and their nested tool/reasoning rows)
  // mounted in the same column, so a bare `pane.locator('details')` counts
  // those too.
  const details = pane.locator('details:has(summary:has-text("Steps"))')
  await expect(details, 'the details run must render as a real element').toHaveCount(1, { timeout: 30_000 })
  await expect(details.locator('summary'), 'the details summary must render').toHaveCount(1)
  // Direct child, not merely a descendant: HTML only honors a summary there,
  // so a block-leaf wrapper in between silently swaps in the UA's own label.
  await expect(
    details.locator(':scope > summary'),
    'the summary must be a direct child of <details>',
  ).toHaveCount(1)
  await expect(
    details.locator(':scope > summary'),
    'the authored summary text must be the disclosure label',
  ).toHaveText('Steps')
  // The bare anchor line: the id must survive as a real anchor, and the stray
  // `</a>` half of the pair must never be printed as source text.
  await expect(
    pane.locator('a#readme-anchor'),
    'an author anchor must keep its id for deep links',
  ).toHaveCount(1)
  await expect(
    pane.locator('p:has(a#readme-anchor)'),
    'the stray close tag must not be printed next to its anchor',
  ).not.toContainText('</a>')
  await expect(
    details.locator('h3', { hasText: 'Inside' }),
    'the heading between the details tags must nest inside the element',
  ).toHaveCount(1)
  await expect(
    pane.locator('[data-html-inline] br'),
    'the table cell <br/> must render as a real element',
  ).toHaveCount(1, { timeout: 30_000 })
  await expect(
    pane.locator('a[href="https://example.com/def"]'),
    'reference links must resolve across lifted HTML runs',
  ).toHaveCount(1, { timeout: 30_000 })
  const tocButton = pane.locator('[data-dsh-md-toc]')
  await expect(
    tocButton,
    'the TOC button must appear once the document has enough headings',
  ).toHaveCount(1, { timeout: 30_000 })
  await tocButton.click()
  const tocPanel = pane.locator('[data-dsh-md-toc-panel]')
  await expect(tocPanel, 'the TOC panel must open').toHaveCount(1)
  const insideItem = tocPanel.locator('button', { hasText: 'Inside' })
  await expect(insideItem, 'the nested heading must appear in the outline').toHaveCount(1)
  await insideItem.click()
  await expect(
    details,
    'jumping into a collapsed details must expand it',
  ).toHaveAttribute('open', '')
  await assertNoCrash()

  // The plugin's own console prefix must never appear in errors, and no
  // unhandled rejection may escape the sweep.
  const pluginErrors = consoleErrors.filter((text) => /dsh-better-sidebar|Unhandled/.test(text))
  expect(pluginErrors, 'plugin-prefixed or unhandled console errors during the sweep').toEqual([])
  expect(pageErrors, 'pageerrors during the sweep').toEqual([])

  // Final screenshot: the rendered panel with a session is the lane's proof.
  await page.screenshot({ path: 'test-results/mount-final.png' })
})

test('the bottom workbench opens the plugin terminal (#774) without shadowing the host terminal', async ({ page }) => {
  // The bottom terminal is the ONE plugin page that is not a native tab type
  // (`bottomOnly`): it draws its own xterm against the host's session-scoped
  // terminal service. Two things must hold at once in a real browser —
  //  - the tab opens, mounts a real emulator and the chunk is fetched from
  //    /sidebar/bundle/terminal.js, with no console error or pageerror, and
  //  - DSH's own right-Sidebar `terminal` capsule is STILL exactly one: the
  //    plugin must not be shadowing the host again (AGENTS §2).
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })

  const terminalChunk = page.waitForResponse(
    (response) => response.url().includes('/sidebar/bundle/terminal.js'),
    { timeout: 120_000 },
  )
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 90_000 })
  const sidebar = page.locator('[data-dsh-better-sidebar]')
  await expect(sidebar).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)

  // The seeded session already has content — the header's workbench toggle is
  // registered into DSH's session-header utilities, which render only for such
  // a session. Open the native right column FIRST: the guide below is what the
  // shadowing assertion reads, and the bottom panel anchors itself to the
  // center column DSH's AppFrame lays out between the two sidebars, so the
  // column has to be in its settled geometry before the panel measures it.
  await sendFirstMessage(page)
  await page.locator('[data-sidebar-right-expand]').first().click()
  const guide = page.locator('[data-sidebar-right-guide]')
  await expect(guide).toBeVisible({ timeout: 60_000 })
  const hostTerminalEntry = page.locator('[data-sidebar-right-guide-entry="terminal"]')
  await expect(
    hostTerminalEntry,
    'the host terminal capsule must exist before the plugin one (baseline)',
  ).toHaveCount(1, { timeout: 30_000 })

  // The workbench toggle is a TOGGLE, and a session that already shows its
  // seeded editor tab is open on arrival — clicking unconditionally would
  // collapse it, and every later query would then measure the slid-off
  // (translateY(102%)) panel.
  //
  // It is also HIDDEN while the host right sidebar is open (the plugin's own
  // rule: that corner belongs to the host's Split/Fullscreen/Collapse cluster),
  // so the sidebar opened above must be collapsed again before the toggle can
  // be clicked at all. Waiting for it while the panel is open was a race the
  // suite used to win by landing inside the 500 ms re-check window — and lost
  // on 2026-10-15 (identical commit, one run green and one red).
  await page.locator('[data-sidebar-right-toggle]').first().click()
  await expect(
    page.locator('[data-sidebar-right-expand]').first(),
    'the right sidebar must be collapsed before the workbench toggle can render',
  ).toBeVisible({ timeout: 30_000 })
  const bottomExpand = page.locator('[data-dsh-bottom-toggle]:visible').first()
  await expect(bottomExpand).toBeAttached({ timeout: 60_000 })
  if ((await bottomExpand.getAttribute('data-active')) !== 'true') await bottomExpand.click()
  await expect(bottomExpand, 'the workbench must end up expanded').toHaveAttribute('data-active', 'true', { timeout: 30_000 })
  // The layout push is the expanded state's own observable: it is 0 while the
  // workbench is closed (`bottomPushHeight`), so this also proves the panel is
  // on screen rather than mid-slide.
  await expect
    .poll(
      () => page.evaluate(() => Number.parseFloat(
        document.documentElement.style.getPropertyValue('--dsh-sidebar-height'),
      ) || 0),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0)
  const bottomPanel = page.locator('[data-dsh-bottom-panel]')
  await expect(bottomPanel).toBeVisible({ timeout: 30_000 })

  // The workbench's NEW-TAB surface is what must offer the type. An empty pane
  // renders one card per openable type (`PaneEmptyCards`), fed by the very
  // same `buildNewTabOptions` list as the + menu — so a `Terminal` card here
  // is the same registration evidence, and unlike the + button it cannot be
  // pushed out of the viewport by the strip's own scrollport.
  const terminalCard = bottomPanel.getByRole('button', { name: 'Terminal', exact: true })
  await expect(
    terminalCard,
    'the bottom workbench must offer the plugin terminal as an openable type',
  ).toHaveCount(1, { timeout: 30_000 })
  await terminalCard.click()

  const terminal = bottomPanel.locator('[data-dsh-bottom-terminal]')
  await expect(terminal, 'the bottom terminal view must mount').toHaveCount(1, { timeout: 30_000 })
  await expect(
    terminal.locator('.xterm'),
    'a real xterm emulator must be attached (the chunk materialized)',
  ).toHaveCount(1, { timeout: 60_000 })
  await terminalChunk
  // The host service is mounted on the web profile, so the view leaves its
  // pending phases; a PTY the sandbox refuses still ends in a terminal state
  // (failed/disconnected), which the status line reports rather than crashes.
  await expect
    .poll(async () => terminal.getAttribute('data-terminal-state'), { timeout: 60_000 })
    .not.toBe('unavailable')
  expect(
    await terminal.getAttribute('data-terminal-state'),
    'the terminal must not wedge in a pending phase',
  ).not.toBe('loading')

  // Shadowing check: the plugin's entry is bottom-only, so the host's own
  // guide STILL lists exactly one `terminal` capsule — with the plugin's
  // terminal now open beside it — and never one for `terminal-bottom`.
  // The sidebar was collapsed to reach the workbench toggle above, so it is
  // re-opened here: this check IS about the host's guide being intact.
  await page.locator('[data-sidebar-right-expand]').first().click()
  await expect(guide).toBeVisible({ timeout: 30_000 })
  await expect(
    hostTerminalEntry,
    'the plugin must not shadow the host terminal',
  ).toHaveCount(1, { timeout: 30_000 })
  await expect(
    page.locator('[data-sidebar-right-guide-entry="terminal-bottom"]'),
    'a bottom-only type must never take a guide slot',
  ).toHaveCount(0)
  await expect(guide).toBeVisible()

  expect(pageErrors, 'pageerrors during the terminal open').toEqual([])
  expect(
    consoleErrors.filter((text) => /dsh-better-sidebar|Unhandled/.test(text)),
    'plugin-prefixed or unhandled console errors during the terminal open',
  ).toEqual([])
  await page.screenshot({ path: 'test-results/mount-terminal.png' })
})

test('a shell-stamped render URL mounts normally; plugin chrome carries the stable data attributes', async ({ page }) => {
  // The official DSH Desktop shell stamps every render URL with
  // dsh-desktop-mode / dsh-desktop-platform. Those stamps used to drive the
  // title-bar strip mechanism, which is GONE (the plugin paints no top chrome
  // and no rule ever read the strip it published): the stamps are now inert
  // environment reports, and this scenario pins exactly that — a stamped page
  // mounts the plugin untouched.
  await gotoPage(page, { 'dsh-desktop-mode': 'advanced', 'dsh-desktop-platform': 'win32' })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await expect(
    page.locator('body[data-dsh-title-bar-compat]'),
    'nothing may write the retired title-bar attributes any more',
  ).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--dsh-title-bar-strip')))
    .toBe('')
  // The stable addressing surface for custom CSS is mounted: the plugin's own
  // host (its bottom workbench and the header toggle live in DSH's session
  // header, which this stamp-only page has no session for — the
  // native-surface sweep asserts those once a session exists).
  await expect(page.locator('[data-dsh-panel-host]')).toBeAttached()
  // The plugin's interactive chrome opts out of Electron drag regions
  // (issues #103/#111) — inert in plain browsers, present in the bundle
  // (the bundler minifies the property's whitespace, so match loosely).
  const hasNoDragRule = await page.evaluate(() => {
    for (const tag of document.querySelectorAll('style')) {
      if (tag.textContent !== null && /-webkit-app-region:\s*no-drag/.test(tag.textContent)) return true
    }
    return false
  })
  expect(hasNoDragRule, 'the bundle must ship the drag-region opt-out rule').toBe(true)
  // The plugin host is a direct body child, so on macOS it picks up the
  // shell's blanket `body > :not(#root) { no-drag }` and — because app-region
  // ignores pointer-events — the viewport-sized layer inside it cancelled every
  // window-drag strip beneath it (issue #772). A text match only proves the
  // declaration shipped, so this probe reproduces the SHELL's two darwin rules
  // verbatim, flips the platform attribute the shell stamps, and reads the
  // COMPUTED property. Two things to know when reading the expectations below:
  // the strip itself computes `drag` in every configuration (a fix validated
  // against the strip alone proves nothing), and `[data-dsh-panel-host]` is NOT
  // a body child (it lives inside the host), so its own value is pinned by the
  // unit guard rather than by this probe — see the `layer` expectation.
  const regions = await page.evaluate(() => {
    const style = document.createElement('style')
    style.textContent = [
      'html[data-platform=darwin] [data-window-drag]{-webkit-app-region:drag}',
      'html[data-platform=darwin] body>:not(#root){-webkit-app-region:no-drag}',
    ].join('\n')
    const strip = document.createElement('div')
    strip.setAttribute('data-window-drag', '')
    strip.style.cssText = 'position:fixed;top:0;left:0;right:0;height:8px'
    const probe = document.createElement('div')
    document.head.appendChild(style)
    // INSIDE #root: the shell's real drag strip is a frame child, not a body
    // child — a body child would be caught by the blanket rule itself (it is
    // id-bearing, so it outranks the `[data-window-drag]` rule).
    const root = document.querySelector('#root')
    ;(root ?? document.body).appendChild(strip)
    const host = document.querySelector('[data-dsh-better-sidebar]')
    const layer = document.querySelector('[data-dsh-panel-host]')
    // This stamp-only page has no session, so the panel host has no child of
    // its own; `probe` stands in for the workbench panel the same `> *`
    // selector targets in a real session.
    layer?.appendChild(probe)
    const previous = document.documentElement.dataset.platform
    document.documentElement.dataset.platform = 'darwin'
    const read = (element: Element | null): string => element === null
      ? 'missing'
      : getComputedStyle(element).getPropertyValue('-webkit-app-region').trim()
    const result = { strip: read(strip), host: read(host), layer: read(layer), layerChild: read(probe) }
    probe.remove()
    strip.remove()
    style.remove()
    if (previous === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = previous
    return result
  })
  expect(regions.strip, 'the drag strip itself must keep computing `drag`').toBe('drag')
  expect(regions.host, 'the plugin host must not take the shell blanket no-drag').toBe('none')
  // NOT discriminating here, and kept as a regression nail only: the layer is
  // not a body child, and this engine does not propagate the property into it,
  // so it reads `none` pre- and post-fix. Its rule is pinned by
  // tests/panel-host-css.spec.ts; in Electron (#772's CDP reading) the layer
  // DOES end up no-drag through that propagation.
  expect(regions.layer, 'the panel layer must keep its own reset').toBe('none')
  expect(regions.layerChild, 'panels stay no-drag so their controls keep receiving clicks').toBe('no-drag')
})

test('the custom-CSS escape hatch injects the user stylesheet live', async ({ page }) => {
  // The one setting the removed scheme row really owned: user-space CSS. It
  // has no scheme gate any more — a non-empty customCss is always applied.
  const update = await api.post(sidebarApi('settings.update'), {
    data: { patch: { customCss: 'html { --dsh-e2e-marker: 1; }' } },
  })
  expect(update.ok(), `settings.update: ${update.status()}`).toBe(true)
  try {
    await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
    await expect(page.locator('style[data-dsh-custom-css="custom"]')).toBeAttached()
    // The injected CSS is live (a custom property the page can read back).
    const marker = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--dsh-e2e-marker').trim())
    expect(marker).toBe('1')
  } finally {
    await api.post(sidebarApi('settings.update'), { data: { patch: { customCss: '' } } })
  }
})

/**
 * The explorer's @-reference button, twice in a row, against a real composer.
 *
 * The shipped regression this pins: the plugin's insert used to rewrite the
 * whole draft through DSH's `setDraft`, whose contract is "replace the whole
 * draft with plain text, removing inline reference chips" — so the second
 * click flattened the first chip into `@dir/file` text (which the host then
 * decorates as `@dir/` plus an undecorated file name, i.e. the "two-piece"
 * mention). A chip-free second insert is what the host's own picker does; the
 * composer must therefore hold exactly two chips and no plain-text reference.
 */
test('the explorer @-reference button keeps earlier chips (no whole-draft rewrite)', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))

  // One workspace directory for the folder-reference half of this test; it is
  // created before the page loads so the tree's first listing already has it.
  const refDir = 'refs'
  mkdirSync(join(WORKSPACE_PATH, refDir), { recursive: true })

  await gotoPage(page)
  await dismissOnboarding(page)
  // A session with content: the native sidebar's entry point and the composer
  // both need one.
  await sendFirstMessage(page)

  // Chips exist only in the composer, so the marker itself is the anchor
  // (locale-proof, unlike the composer's aria-label).
  const chips = page.locator('[data-composer-chip]')

  // The plugin's explorer, through the host's own right sidebar.
  const pane = page.locator('[data-sidebar-right-panel]')
  await page.locator('[data-sidebar-right-expand]').first().click()
  await expect(pane).toBeVisible({ timeout: 30_000 })
  if (await page.locator('[data-sidebar-right-guide]').count() === 0) {
    await page.locator('[data-dockkit-add-tab]').first().click()
  }
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()

  /** Reveal and click one row's @-reference action (hover-revealed at the row end). */
  const referenceRow = async (file: string): Promise<void> => {
    const row = pane.locator(`[role="button"][title$="${file}"]:visible`)
    await expect(row, `the seeded "${file}" file must appear in the plugin's explorer`).toHaveCount(1, { timeout: 30_000 })
    await row.hover()
    // "@file" (en) / "@文件" (zh) — match the leading trigger instead of a locale.
    await row.getByRole('button', { name: /^@/ }).click({ timeout: 10_000 })
  }

  await referenceRow(SEEDED_FILE)
  await expect(
    chips,
    'the explorer @-reference must reach the composer as one chip',
  ).toHaveCount(1, { timeout: 15_000 })

  await referenceRow(SEEDED_MD_FILE)
  await expect(
    chips,
    'the second @-reference must leave the first chip intact (a whole-draft rewrite would flatten it)',
  ).toHaveCount(2, { timeout: 15_000 })
  await expect(
    chips.first(),
    'the first chip must still carry its own file, not the flattened mention text',
  ).toContainText(SEEDED_FILE, { timeout: 10_000 })
  await expect(
    page.locator('[data-composer-text-ref]'),
    'no mention may degrade into plain decorated text',
  ).toHaveCount(0)

  // The folder branch stays on purpose the host's plain-text insert (its own
  // folder-drill path): one folder reference must land as DSH's decorated
  // `@refs/` token — and it must not disturb the chips.
  const dirRow = pane.locator(`[class*="explorerDir"]:has([class*="explorerName"]:text-is("${refDir}"))`)
  await expect(dirRow, `the seeded "${refDir}" directory must be listed`).toHaveCount(1, { timeout: 30_000 })
  await dirRow.hover()
  await dirRow.getByRole('button', { name: /^@/ }).click({ timeout: 10_000 })
  await expect(
    page.locator('[data-composer-text-ref]'),
    'the folder insert must reach the composer as the host-decorated plain-text token',
  ).toHaveCount(1, { timeout: 15_000 })
  await expect(chips, 'the folder insert must leave both chips intact').toHaveCount(2)

  // Text typed BETWEEN two references must not change how either insert
  // behaves: the next reference still lands as its own chip, and the earlier
  // ones stay chips (the flattened-draft bug used to eat them on any insert).
  const composer = chips.first().locator('xpath=ancestor::*[@contenteditable="true"][1]')
  const typeInComposer = async (text: string): Promise<void> => {
    // DSH 0.2.2 renders a folder mention as an editable text entity
    // (`canInsertTextBefore: true`), so typing where a click happens to land
    // can legitimately split the token. Put the caret at the very END of the
    // composer instead of relying on click position plus `End` (which a chip
    // or an entity can consume).
    await composer.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      range.collapse(false)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      ;(element as HTMLElement).focus()
    })
    await page.keyboard.type(text)
  }

  await typeInComposer('prose between mentions ')
  await expect(chips, 'typing must not touch the chips').toHaveCount(2)
  await referenceRow(SEEDED_README_FILE)
  await expect(
    chips,
    'a reference inserted after interleaved prose must add its own chip and keep the rest',
  ).toHaveCount(3, { timeout: 15_000 })
  await expect(chips.first(), 'the first chip must still carry its own file').toContainText(SEEDED_FILE)
  await expect(
    page.locator('[data-composer-text-ref]'),
    'the folder token stays the only plain-text reference',
  ).toHaveCount(1)

  // The viewer's selection popup: its payload is a fenced MULTI-LINE string
  // that rides the same plain-text insert. It must arrive verbatim (newlines
  // included) and leave every chip alone.
  const mdRow = pane.locator(`[role="button"][title$="${SEEDED_MD_FILE}"]:visible`)
  await expect(mdRow).toHaveCount(1, { timeout: 30_000 })
  await mdRow.click({ position: { x: 8, y: 8 } }) // open the file (not the @ action)
  // Same hidden-CodeMirror copy as above: the preview is the visible one.
  await expect(
    pane.getByText('tail text').filter({ visible: true }),
    'the markdown preview must render the seeded document exactly once',
  ).toHaveCount(1, { timeout: 30_000 })
  // A multi-line selection in the code viewer (CodeMirror): the editor path
  // raises the same popup with a fenced payload carrying the file and its line
  // range — the multi-line shape this module has to hand over verbatim.
  // The preview keeps a hidden CodeMirror host mounted (unsaved edits), so
  // every locator here has to filter for the VISIBLE copy.
  const heading = pane.getByText('Diagram', { exact: true }).filter({ visible: true }).first()
  const tail = pane.getByText('tail text', { exact: true }).filter({ visible: true }).first()
  const headingBox = await heading.boundingBox()
  const tailBox = await tail.boundingBox()
  expect(headingBox, 'the visible preview heading must be laid out').not.toBeNull()
  expect(tailBox, 'the visible preview line must be laid out').not.toBeNull()
  await page.mouse.move(headingBox!.x + 2, headingBox!.y + headingBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(tailBox!.x + tailBox!.width - 2, tailBox!.y + tailBox!.height / 2, { steps: 8 })
  await page.mouse.up()

  const selectionMenu = page.locator('[data-clue-selection-menu]')
  await expect(selectionMenu, 'the selection menu must offer insertion').toBeVisible({ timeout: 10_000 })
  await selectionMenu.locator('[data-clue-selection-action="insertMain"]').click()
  // Since the selection-to-chat rework (#1052) the quote lands as its own
  // reference CHIP — the fenced body is serialized only when the draft is
  // sent — so the chip count grows to four and the three earlier chips stay
  // intact. `buildSelectionInsert` in the unit suite pins the verbatim payload
  // (fences + newlines); the DOM only carries the compact `path:lines` label.
  await expect(
    chips,
    'the multi-line quote must land as its own chip and leave every earlier chip intact',
  ).toHaveCount(4, { timeout: 15_000 })
  await expect(
    chips.last(),
    'the quote chip must carry the file its selection came from',
  ).toContainText(SEEDED_MD_FILE, { timeout: 10_000 })
  await expect(
    page.locator('[data-composer-text-ref]'),
    'the quote must not degrade into decorated plain text',
  ).toHaveCount(1)

  expect(pageErrors, 'no page error while inserting references').toEqual([])
})


test('the Plugins page can serve the shipped detail document image', async ({ page }) => {
  // The Plugins page resolves locale meta.detail through the host's
  // readBundleDetail and then loads each image through this route. Proving
  // the route answers the installed package catches a detail path that only
  // exists in the source tree (or a package.json#files omission) before a
  // user ever opens the page.
  await gotoPage(page)
  const url = new URL('/api/plugin-manager/detail-file', PAGE_URL)
  url.searchParams.set('bundle', 'dsh-better-sidebar')
  url.searchParams.set('document', 'detail/DETAIL.zh.md')
  url.searchParams.set('path', 'overview.zh.svg')
  const response = await page.request.get(url.href)
  expect(response.status(), 'the plugin detail image route').toBe(200)
  expect(response.headers()['content-type'], 'the image media type').toContain('image/svg+xml')
  const body = await response.text()
  expect(body, 'the shipped overview SVG').toContain('<svg')
  expect(body, 'not an empty placeholder').toContain('viewBox')
})


test('the drawio viewer renders a .drawio file from the tree', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))

  await gotoPage(page)
  await dismissOnboarding(page)
  await sendFirstMessage(page)

  const pane = page.locator('[data-sidebar-right-panel]')
  await page.locator('[data-sidebar-right-expand]').first().click()
  await expect(pane).toBeVisible({ timeout: 30_000 })
  if (await page.locator('[data-sidebar-right-guide]').count() === 0) {
    await page.locator('[data-dockkit-add-tab]').first().click()
  }
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()

  // draw.io: the tree click must fetch the standalone maxGraph chunk and
  // render the seeded model as a self-contained SVG image. A broken chunk,
  // decoder, or renderer surfaces as the viewer's error pane or a page error.
  const drawioChunk = page.waitForResponse(
    (response) => response.url().includes('/sidebar/bundle/drawio.js'),
    { timeout: 30_000 },
  )
  const drawioRow = pane.locator(`[role="button"][title$="${SEEDED_DRAWIO_FILE}"]:visible`)
  await expect(drawioRow, `the seeded "${SEEDED_DRAWIO_FILE}" file must appear`).toHaveCount(1, { timeout: 30_000 })
  await drawioRow.click({ position: { x: 8, y: 8 } })
  // A chunk that the server answers with an error would still surface later as
  // a missing preview; assert the response itself so the failure names the cause.
  expect((await drawioChunk).status(), 'the drawio chunk must be served').toBe(200)
  const preview = pane.locator('[data-drawio-preview="ready"] img')
  await expect(preview, 'the draw.io file must render as an SVG image').toBeVisible({ timeout: 30_000 })
  await expect(preview, 'the draw.io preview must carry intrinsic dimensions').toHaveAttribute('width', /[0-9]+/)
  expect(pageErrors, 'no page error while rendering draw.io').toEqual([])
})

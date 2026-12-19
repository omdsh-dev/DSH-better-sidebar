import type { APIRequestContext } from '@playwright/test'
/**
 * `degraded-sync`: the plugin's only RESIDENT frame loop, measured in a real
 * mounted `dsh web` (#1355).
 *
 * A self-scheduling rAF loop inherits the display: 60 passes a second on a
 * 60 Hz panel, 300 on a 300 Hz one. The plugin's one resident loop — the
 * degraded viewport sync, used once the host page transforms <html>/<body>
 * itself — reads `getBoundingClientRect` plus a computed-zoom walk on every
 * pass, so an uncapped loop forces layout at the panel's rate for the same
 * answer. It now runs behind `createFrameLoop` (60 passes/s, none while the
 * page is hidden), and this lane puts a number on that.
 *
 * The lane forces the shape the loop exists for: an init script applies a
 * page-level `scale(0.9)` to <html> BEFORE any page script runs, so the
 * plugin's one-shot geometry probe sees the mismatch and flips degraded mode
 * on. vsync is disabled for the whole file — that `test.use` has to be
 * file-scope, because Playwright refuses `launchOptions` inside a describe
 * group (it forces a new worker) — so Chromium drives rAF flat out: the
 * cheapest reproducible stand-in for a panel faster than the CI machine has.
 *
 * Numbers are recorded as `PERF_JSON` / `PERF_SUMMARY degraded-sync` like the
 * other perf metrics. The pass counter is the loop's OWN: the panel host is
 * the only element whose rect the sync reads.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, hostRpc, PAGE_URL } from './host.ts'

/**
 * This file's own workspace: the lanes run serially against one server, so it
 *  never shares a seed path with mount / drag / perf.
 */
const WORKSPACE_PATH = process.env.DSH_E2E_DEGRADED_WORKSPACE ?? join(tmpdir(), 'dsh-e2e-degraded-sync-workspace')

let api: APIRequestContext

test.beforeAll(async () => {
  api = await createHostApi()
  mkdirSync(WORKSPACE_PATH, { recursive: true })
  writeFileSync(join(WORKSPACE_PATH, 'seed.txt'), 'degraded-sync lane\n')
  const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: WORKSPACE_PATH })
  await hostRpc(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
})

test.afterAll(async () => {
  await api?.dispose()
})

// File-scope on purpose: `launchOptions` forces a new worker, and Playwright
// refuses it inside a describe group. Nothing else in this file needs the
// default (vsync-locked) browser, so the whole file can carry it.
test.use({
  launchOptions: {
    args: ['--disable-gpu-vsync', '--disable-frame-rate-limit'],
  },
})

const DEGRADED_TRANSFORM_PROBE = `(() => {
  // The plugin's geometry probe decides once, at mount, so the transform has to
  // exist before any page script. scale(0.9) leaves the fixed panel host 10%
  // narrower than the viewport — the mismatch the probe looks for. (A pure
  // translate would be compensated by the first pass and the loop would settle.)
  const apply = () => {
    document.documentElement.style.setProperty('transform', 'scale(0.9)', 'important')
    document.documentElement.style.setProperty('transform-origin', '0 0', 'important')
  }
  // An init script can run before the parser has created <html>: apply now if
  // it exists, otherwise on the first mutation that brings it in. Both paths
  // land long before the plugin's mount-time geometry probe.
  if (document.documentElement === null) {
    const observer = new MutationObserver(() => {
      if (document.documentElement === null) return
      observer.disconnect()
      apply()
    })
    observer.observe(document, { childList: true, subtree: true })
  } else {
    apply()
  }
  // Each pass reads the panel host's rect right after the previous pass wrote a
  // transform, so that read IS the forced layout; timing it is the loop's
  // main-thread cost.
  const counts = { passes: 0, ms: 0 }
  const nativeRect = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    if (!(this instanceof Element && this.hasAttribute('data-dsh-panel-host'))) return nativeRect.apply(this, arguments)
    const start = performance.now()
    const rect = nativeRect.apply(this, arguments)
    counts.passes += 1
    counts.ms += performance.now() - start
    return rect
  }
  window.__degraded = { counts, reset: () => { counts.passes = 0; counts.ms = 0 } }
})()`

test('measure: the resident viewport sync runs at the frame budget, not at the panel', async ({ page }) => {
  await page.addInitScript(DEGRADED_TRANSFORM_PROBE)
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 90_000 })
  await expect(page.locator('[data-dsh-panel-host]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)

  // A failed init script (or one that ran before <html> existed) would leave
  // the page untransformed, and every number below would then be worthless.
  const forced = await page.evaluate(() => getComputedStyle(document.documentElement).transform)
  expect(forced, 'the forced page-level transform must have reached the page').not.toBe('none')

  // Degraded mode is the probe's decision, taken once on mount; wait for it
  // rather than assuming, and fail loudly if the forced transform never reached
  // the probe (the numbers below would then mean nothing). The polled value is
  // JSON so a failure prints what the page actually saw — layer present or not,
  // the rect the probe would have judged, and the viewport it compared against.
  await expect
    .poll(
      async () => page.evaluate(() => {
        const layer = document.querySelector<HTMLElement>('[data-dsh-panel-host]')
        const rect = layer === null
          ? null
          : layer.getBoundingClientRect()
        return JSON.stringify({
          state: layer === null
            ? 'no-layer'
            : layer.hasAttribute('data-dsh-panel-host-degraded')
              ? 'degraded'
              : 'ready',
          rect: rect === null
            ? null
            : {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
          viewport: [window.innerWidth, window.innerHeight],
        })
      }),
      { timeout: 30_000 },
    )
    .toContain('"state":"degraded"')

  await page.evaluate(() => (window as unknown as { __degraded: { reset: () => void } }).__degraded.reset())
  const started = Date.now()
  await page.waitForTimeout(5_000)
  const elapsed = Date.now() - started
  const { passes, ms } = await page.evaluate(() =>
    (window as unknown as { __degraded: { counts: { passes: number, ms: number } } }).__degraded.counts)
  const seconds = elapsed / 1000
  const passesPerSecond = Math.round(passes / seconds)
  const layoutMsPerSecond = Math.round(ms / seconds)

  const record = {
    metric: 'degraded-sync',
    windowMs: elapsed,
    passes,
    passesPerSecond,
    layoutMs: Math.round(ms * 10) / 10,
    layoutMsPerPass: passes === 0
      ? 0
      : Math.round((ms / passes) * 1000) / 1000,
    layoutMsPerSecond,
  }
  console.log(`PERF_JSON ${JSON.stringify(record)}`)
  console.log(
    `PERF_SUMMARY degraded-sync ${seconds.toFixed(1)}s: passes=${passes} rate=${passesPerSecond}/s `
    + `forcedLayout=${record.layoutMs}ms (${layoutMsPerSecond}ms/s)`,
  )

  // The budget is 60 passes a second. The ceiling leaves room for the frame
  // that straddles the window's edges, not for a panel-sized cadence.
  expect(
    passesPerSecond,
    'the resident viewport sync must run at the frame budget, not at the panel refresh rate',
  ).toBeLessThanOrEqual(75)
})

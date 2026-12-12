#!/usr/bin/env node
/**
 * #403 baseline: measure, in a real headless Chromium, the three costs the
 * issue reports — and nothing else. No production code is touched.
 *
 *  1. expand  — "展开其余 N 个会话": one synchronous commit that mounts the
 *               remaining rows of a 395-row group (395 rows / ~14-row
 *               viewport, 32px rows). The session-list renderer is DSH host
 *               code (this repo never renders session rows), so this scenario
 *               is a REPLICA of the reported shape: same counts, same row
 *               height, same single-commit shape. Its numbers are an envelope
 *               for the host's list, not the host's own measurement.
 *  2. locate  — unit costs of what the center-column locator does on #root:
 *               the full-tree querySelector (pre-#456 hot path), the cached
 *               fast path (current), a revalidation on a clean tree, and a
 *               revalidation on a tree that a streaming mutation just dirtied
 *               (the case the per-frame path used to hit). Real module.
 *  3. hook    — the REAL useCenterColumn hook mounted with the REAL
 *               resolveCenterColumn while mutations stream into #root at frame
 *               cadence: #root queries, observer callbacks and main-thread ms
 *               per second of streaming, against a stream-only control.
 *  4. interval— the REAL hook's 1.5s retry table in both states: a located
 *               column (steady state) and a missing column (recovery).
 *
 * What is real: both production modules (src/client/center-column.ts and
 * src/client/sidebar/use-center-column.ts) execute as shipped, with React 18
 * (the repo's devDependency, UMD build) driving the hook exactly as the shell
 * does. MutationObserver / querySelector / setInterval calls are counted by
 * wrapping the browser APIs before any page script runs.
 *
 * What is synthetic: the #root DOM tree is built by this script — it is not a
 * captured host tree and no plugin chrome is mounted. See the doc's "真与假"
 * section for the exact limits.
 *
 * Usage:
 *   node scripts/perf-expand-bench.mjs                      # all scenarios, 7 runs
 *   node scripts/perf-expand-bench.mjs --runs 5 --json out.json
 *   node scripts/perf-expand-bench.mjs --scenario hook
 */
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { cpus, totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const VIEWPORT = { width: 1440, height: 900 }

/** 32px rows / 451px list -> ~14 rows on screen, the issue's reported shape. */
const SIDEBAR_HEIGHT = 451
const ROW_HEIGHT = 32

const USAGE = `perf-expand-bench — #403 baseline measurements

  --runs N          measured repetitions per scenario (default 7; each run loads a fresh page)
  --scenario LIST   comma separated: expand,locate,hook,interval (default: all)
  --json PATH       also write the raw per-run JSON here
  --stream-ms N     streaming window for the hook scenario (default 3000)
  --idle-ms N       idle window for the interval scenario (default 6000)
`

// ── CLI ─────────────────────────────────────────────────────────────────────
const options = { runs: 7, scenarios: ['expand', 'locate', 'hook', 'interval'], json: '', streamMs: 3000, idleMs: 6000 }
const argv = process.argv.slice(2)
for (let index = 0; index < argv.length; index += 1) {
  const flag = argv[index]
  const value = argv[index + 1]
  if (flag === '--runs') {
    options.runs = Number(value)
    index += 1
  } else if (flag === '--scenario') {
    options.scenarios = String(value).split(',')
    index += 1
  } else if (flag === '--json') {
    options.json = String(value)
    index += 1
  } else if (flag === '--stream-ms') {
    options.streamMs = Number(value)
    index += 1
  } else if (flag === '--idle-ms') {
    options.idleMs = Number(value)
    index += 1
  } else if (flag === '--help' || flag === '-h') {
    process.stdout.write(USAGE)
    process.exit(0)
  } else {
    throw new Error('unknown flag: ' + flag)
  }
}
if (!Number.isInteger(options.runs) || options.runs < 1) throw new Error('--runs must be a positive integer')

// ── page-side sources ───────────────────────────────────────────────────────

/** Instrumentation: runs before every page script, counts API calls. */
const INIT_SCRIPT = `
(() => {
  const bench = { rootQueries: 0, observerCallbacks: 0, intervals: [], intervalIds: new Map(), longTasks: [] }
  window.__bench = bench

  const nativeQuerySelector = Document.prototype.querySelector
  Document.prototype.querySelector = function (selector) {
    if (typeof selector === 'string' && selector.indexOf('#root') === 0) bench.rootQueries += 1
    return nativeQuerySelector.call(this, selector)
  }

  const NativeMutationObserver = window.MutationObserver
  window.MutationObserver = class extends NativeMutationObserver {
    constructor (callback) {
      super((records, observer) => {
        bench.observerCallbacks += 1
        callback(records, observer)
      })
    }
  }

  const nativeSetInterval = window.setInterval
  const nativeClearInterval = window.clearInterval
  window.setInterval = function (handler, delay) {
    const extra = Array.prototype.slice.call(arguments, 2)
    const record = { delay: delay, ticks: 0, cleared: false }
    const id = nativeSetInterval(function () {
      record.ticks += 1
      return handler.apply(this, extra)
    }, delay)
    bench.intervals.push(record)
    bench.intervalIds.set(id, record)
    return id
  }
  window.clearInterval = function (id) {
    const record = bench.intervalIds.get(id)
    if (record !== undefined) record.cleared = true
    return nativeClearInterval(id)
  }

  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) bench.longTasks.push(entry.duration)
    })
    observer.observe({ type: 'longtask' })
  } catch (error) {
    bench.longTaskError = String(error)
  }
})()
`

/** The hook imports 'react' the way the shell does; UMD React is the global. */
const REACT_SHIM = `
const React = window.React
export const useCallback = React.useCallback
export const useEffect = React.useEffect
export const useRef = React.useRef
export const useState = React.useState
`

/** Synthetic #root: session list + conversation slot host + right panel. */
const APP_TREE = `
export function nodeCount () {
  return document.getElementsByTagName('*').length
}

function element (tag, className) {
  const node = document.createElement(tag)
  if (className !== undefined) node.className = className
  return node
}

function buildRow (index) {
  const row = element('div', 'row')
  row.setAttribute('role', 'option')
  row.setAttribute('data-session', String(index))
  const lead = element('div', 'lead')
  const icon = element('svg', 'ico')
  icon.setAttribute('width', '14')
  icon.setAttribute('height', '14')
  const dot = element('span', 'dot')
  lead.append(icon, dot)
  const body = element('div', 'body')
  const title = element('span', 'title')
  title.textContent = 'Session #' + index + ' 多 agent 并行工作流会话'
  const sub = element('span', 'sub')
  sub.textContent = 'dsh-better-sidebar / dev'
  body.append(title, sub)
  const trail = element('div', 'trail')
  const meta = element('span', 'meta')
  meta.textContent = '2h'
  const actions = element('button', 'more')
  actions.setAttribute('aria-label', 'actions')
  const glyph = element('svg', 'glyph')
  glyph.setAttribute('width', '12')
  glyph.setAttribute('height', '12')
  actions.append(glyph)
  trail.append(meta, actions)
  row.append(lead, body, trail)
  return row
}

function buildSidebar (rows) {
  const sidebar = element('div', 'sidebar')
  const head = element('div', 'side-head')
  head.textContent = '会话'
  const list = element('div', 'list')
  for (let index = 0; index < rows; index += 1) list.append(buildRow(index))
  sidebar.append(head, list)
  return sidebar
}

function buildConversation (messages) {
  const conversation = element('div', 'conversation')
  for (let index = 0; index < messages; index += 1) {
    const message = element('div', 'msg')
    const head = element('div', 'msg-head')
    const role = element('span', 'role')
    role.textContent = index % 2 === 0 ? 'user' : 'assistant'
    const time = element('span', 'time')
    time.textContent = '12:' + String(index % 60)
    head.append(role, time)
    const body = element('div', 'msg-body')
    const lines = 3 + (index % 4)
    for (let line = 0; line < lines; line += 1) {
      const paragraph = element('p', 'line')
      paragraph.textContent = 'line ' + line + ' of message ' + index
      body.append(paragraph)
    }
    message.append(head, body)
    conversation.append(message)
  }
  const last = conversation.lastElementChild
  if (last !== null) {
    const body = last.querySelector('.msg-body')
    if (body !== null) body.id = 'stream-target'
  }
  return conversation
}

export function buildApp (config) {
  const options = config || {}
  const root = document.getElementById('root')
  root.textContent = ''
  const app = element('div', 'app')
  const side = element('div', 'side')
  side.id = 'side-root'
  const sidebarRows = options.sidebarRows === undefined ? 395 : options.sidebarRows
  if (sidebarRows > 0) side.append(buildSidebar(sidebarRows))
  app.append(side)
  const center = element('div', 'center')
  const messages = options.messages === undefined ? 700 : options.messages
  if (options.withHost === false) {
    center.append(buildConversation(messages))
  } else {
    const wrapper = element('div', 'slot-wrap')
    wrapper.style.display = 'contents'
    const host = element('div', 'slot-host')
    host.setAttribute('data-slot', 'main.conversation')
    host.append(buildConversation(messages))
    wrapper.append(host)
    center.append(wrapper)
  }
  const right = element('div', 'right')
  const rightHead = element('div', 'right-head')
  rightHead.textContent = '详情'
  right.append(rightHead)
  app.append(center, right)
  root.append(app)
  return { root: root, center: center }
}
`

/** Scenario drivers. No JSX, no bundler: one module that dispatches on config. */
const DRIVER = `
import { buildApp, nodeCount } from '/app-tree.js'
import { resolveCenterColumn } from '/center-column.js'
import { useCenterColumn } from '/use-center-column.js'

const React = window.React
const ReactDOM = window.ReactDOM
const createElement = React.createElement
const config = window.__benchConfig
const bench = window.__bench

function nextFrame () {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}
function wait (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
function round (value) {
  return Math.round(value * 1000) / 1000
}
function quantiles (list) {
  const sorted = list.slice().sort((left, right) => left - right)
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
  let total = 0
  for (const value of sorted) total += value
  return { median: round(at(0.5)), p95: round(at(0.95)), max: round(sorted[sorted.length - 1]), samples: sorted.length }
}

/**
 * performance.now() is clamped to 100us in Chromium, so a single sub-100us
 * operation reads as 0. Run a fixed batch per sample and divide: the reported
 * unit cost keeps ~0.001ms resolution.
 */
function measureBatch (fn, samples, opsPerSample) {
  const perOp = []
  for (let sample = 0; sample < samples; sample += 1) {
    const start = performance.now()
    for (let op = 0; op < opsPerSample; op += 1) fn(sample * opsPerSample + op)
    perOp.push((performance.now() - start) / opsPerSample)
  }
  return quantiles(perOp)
}

function timerSnapshot () {
  let ticks = 0
  const timers = []
  for (const record of bench.intervals) {
    ticks += record.ticks
    timers.push({ delay: record.delay, ticks: record.ticks, cleared: record.cleared })
  }
  return { ticks: ticks, timers: timers }
}

// ── 1. expand replica ──────────────────────────────────────────────────────
function ExpandRow (props) {
  return createElement('div', { className: 'row', role: 'option', 'data-session': String(props.index) },
    createElement('div', { className: 'lead' },
      createElement('svg', { className: 'ico', width: 14, height: 14 }),
      createElement('span', { className: 'dot' })),
    createElement('div', { className: 'body' },
      createElement('span', { className: 'title' }, 'Session #' + props.index + ' 多 agent 并行工作流会话'),
      createElement('span', { className: 'sub' }, 'dsh-better-sidebar / dev')),
    createElement('div', { className: 'trail' },
      createElement('span', { className: 'meta' }, '2h'),
      createElement('button', { className: 'more', 'aria-label': 'actions' },
        createElement('svg', { className: 'glyph', width: 12, height: 12 }))))
}

function ExpandSidebar () {
  const total = config.rows
  const mounted = config.mounted === undefined ? total : config.mounted
  const [visible, setVisible] = React.useState(config.initial)
  const rows = []
  for (let index = 0; index < visible; index += 1) rows.push(createElement(ExpandRow, { key: index, index: index }))
  const children = [
    createElement('div', { className: 'side-head', key: 'head' }, '会话'),
    createElement('div', { className: 'list', id: 'list', key: 'list' }, rows),
  ]
  if (visible < mounted) {
    children.push(createElement('button', { id: 'more', key: 'more', onClick: () => setVisible(mounted) }, '展开其余 ' + (total - config.initial) + ' 个会话'))
  }
  return createElement('div', { className: 'sidebar' }, children)
}

async function setupExpand () {
  buildApp({ sidebarRows: 0, messages: config.messages === undefined ? 700 : config.messages })
  ReactDOM.createRoot(document.getElementById('side-root')).render(createElement(ExpandSidebar))
  await nextFrame()
  await nextFrame()
  await wait(100)
}

async function runExpand () {
  // createRoot schedules the update instead of committing inside the click, so
  // click() alone would measure nothing. Watch the list: the first childList
  // record marks "rows are in the DOM" (React commit done), and the next rAF
  // marks the frame that will paint them.
  const list = document.querySelector('#side-root .list')
  let insertedAt = 0
  let paintFrameAt = 0
  const insertion = new MutationObserver(() => {
    if (insertedAt !== 0) return
    insertedAt = performance.now()
    requestAnimationFrame(() => { paintFrameAt = performance.now() })
  })
  insertion.observe(list, { childList: true })
  const longTasks = []
  const observer = new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries()) longTasks.push(entry.duration)
  })
  observer.observe({ type: 'longtask' })
  let frames = 0
  let maxFrameMs = 0
  let previous = performance.now()
  let ticking = true
  const tick = () => {
    const now = performance.now()
    maxFrameMs = Math.max(maxFrameMs, now - previous)
    previous = now
    frames += 1
    if (ticking) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  await nextFrame()
  const nodesBefore = nodeCount()
  const start = performance.now()
  document.getElementById('more').click()
  const deadline = start + 3000
  while (insertedAt === 0 && performance.now() < deadline) await nextFrame()
  while (paintFrameAt === 0 && performance.now() < deadline) await nextFrame()
  const nodesAfter = nodeCount()
  await wait(200)
  ticking = false
  insertion.disconnect()
  observer.disconnect()
  let longTaskMs = 0
  for (const duration of longTasks) longTaskMs += duration
  return {
    rowsMounted: config.mounted === undefined ? config.rows - config.initial : config.mounted - config.initial,
    mountMs: round(insertedAt - start),
    paintFrameMs: round(paintFrameAt - start),
    nodeDelta: nodesAfter - nodesBefore,
    maxFrameMs: round(maxFrameMs),
    frames: frames,
    longTaskMs: round(longTaskMs),
    longTaskCount: longTasks.length,
  }
}

// ── 2. locate unit costs ───────────────────────────────────────────────────
async function setupLocate () {
  buildApp(config.tree)
  window.__column = resolveCenterColumn(null)
  if (window.__column === null || window.__column === undefined) throw new Error('center column not found in the synthetic tree')
  await wait(50)
}

function toMicro (quantiles) {
  return { median: round(quantiles.median * 1000), p95: round(quantiles.p95 * 1000), max: round(quantiles.max * 1000) }
}

async function runLocate () {
  const column = window.__column
  const nodes = nodeCount()
  const base = performance.now()
  // A hit stops at the first match; a miss scans the whole #root subtree — the
  // recovery state (no column yet) pays the miss on every retry tick.
  const queryHit = measureBatch(() => document.querySelector('#root [data-slot="main.conversation"]'), 40, 2000)
  const queryMiss = measureBatch(() => document.querySelector('#root [data-slot="main.conversation-missing"]'), 40, 100)
  // Cold miss: a DIFFERENT non-matching selector per call, so Blink cannot
  // reuse the previous answer — this is the real full-subtree scan.
  const coldSelectors = []
  for (let index = 0; index < 4000; index += 1) coldSelectors.push('#root [data-slot="cold-miss-' + index + '"]')
  const queryCold = measureBatch((index) => document.querySelector(coldSelectors[index % coldSelectors.length]), 40, 100)
  const fast = measureBatch(() => resolveCenterColumn(column, { now: () => base }), 40, 5000)
  const revalidate = measureBatch((index) => resolveCenterColumn(column, { now: () => base + 2000 * (index + 1) }), 40, 200)
  const target = document.getElementById('stream-target')
  const dirty = measureBatch((index) => {
    const token = document.createElement('span')
    token.className = 'token'
    token.textContent = 'tok'
    target.append(token)
    resolveCenterColumn(column, { now: () => base + 4000 * (index + 1) })
  }, 30, 50)
  return {
    nodes: nodes,
    queryHitUs: toMicro(queryHit),
    queryMissUs: toMicro(queryMiss),
    queryColdMissUs: toMicro(queryCold),
    fastPathUs: toMicro(fast),
    cleanRevalidateUs: toMicro(revalidate),
    dirtyRevalidateUs: toMicro(dirty),
  }
}

// ── 3. hook under streaming mutations ──────────────────────────────────────
function HookShell () {
  const bottomRef = React.useRef(null)
  useCenterColumn(bottomRef, true)
  return createElement('div', { id: 'bottom-panel', ref: bottomRef })
}

async function mountHook () {
  ReactDOM.createRoot(document.getElementById('bottom-host')).render(createElement(HookShell))
  await nextFrame()
  await nextFrame()
}

async function streamFor (target, durationMs) {
  const start = performance.now()
  let frames = 0
  let mutations = 0
  while (performance.now() - start < durationMs) {
    await nextFrame()
    frames += 1
    const token = document.createElement('span')
    token.className = 'token'
    token.textContent = 'tok'
    target.append(token)
    mutations += 1
    while (target.childElementCount > config.keepTokens) {
      target.removeChild(target.firstElementChild)
      mutations += 1
    }
  }
  return { frames: frames, mutations: mutations, elapsedMs: round(performance.now() - start) }
}

async function setupHook () {
  buildApp(config.tree)
  if (config.mode === 'hook') {
    await mountHook()
    await wait(200)
  }
  // Warm-up (not measured): V8 tier-up and the first layout of the token
  // subtree would otherwise land in whichever run happens to come first.
  await streamFor(document.getElementById('stream-target'), 400)
  await wait(100)
}

async function runHook () {
  const target = document.getElementById('stream-target')
  const beforeTimers = timerSnapshot()
  const queriesBefore = bench.rootQueries
  const callbacksBefore = bench.observerCallbacks
  const longTasksBefore = bench.longTasks.length
  const stream = await streamFor(target, config.streamMs)
  const afterTimers = timerSnapshot()
  const longTasks = bench.longTasks.slice(longTasksBefore)
  let longTaskMs = 0
  for (const duration of longTasks) longTaskMs += duration
  return {
    mode: config.mode,
    elapsedMs: stream.elapsedMs,
    frames: stream.frames,
    mutations: stream.mutations,
    rootQueries: bench.rootQueries - queriesBefore,
    observerCallbacks: bench.observerCallbacks - callbacksBefore,
    intervalTicks: afterTimers.ticks - beforeTimers.ticks,
    longTaskMs: round(longTaskMs),
    timers: afterTimers.timers,
  }
}

// ── 4. the 1.5s retry table ────────────────────────────────────────────────
async function setupInterval () {
  buildApp(config.tree)
  await mountHook()
  await wait(250)
}

async function runInterval () {
  const beforeTimers = timerSnapshot()
  const queriesBefore = bench.rootQueries
  await wait(config.idleMs)
  const afterTimers = timerSnapshot()
  return {
    withHost: config.tree.withHost !== false,
    idleMs: config.idleMs,
    rootQueries: bench.rootQueries - queriesBefore,
    intervalTicks: afterTimers.ticks - beforeTimers.ticks,
    timers: afterTimers.timers,
  }
}

const runners = { expand: runExpand, locate: runLocate, hook: runHook, interval: runInterval }
const setups = { expand: setupExpand, locate: setupLocate, hook: setupHook, interval: setupInterval }
window.__benchSetup = () => setups[config.scenario]()
window.__benchRun = () => runners[config.scenario]()
window.__benchInfo = () => ({ userAgent: navigator.userAgent, nodes: nodeCount() })
window.__benchReady = true
`

const PAGE_CSS = `
  html, body { margin: 0; height: 100%; background: #141414; color: #dddddd; font: 12px/1.4 system-ui, sans-serif; }
  #root { height: 100%; }
  #bottom-host { position: absolute; inset: 0; pointer-events: none; }
  #bottom-panel { position: absolute; left: 0; right: 0; bottom: 0; height: 40px; background: #262626; }
  .app { display: flex; height: 100%; }
  .side { width: 260px; height: ${SIDEBAR_HEIGHT}px; overflow: hidden; border-right: 1px solid #333333; }
  .sidebar { height: 100%; overflow-y: auto; background: #1b1b1b; }
  .side-head { height: 28px; padding: 0 8px; line-height: 28px; color: #888888; }
  .row { display: flex; align-items: center; gap: 6px; height: ${ROW_HEIGHT}px; padding: 0 8px; box-sizing: border-box; border-bottom: 1px solid #202020; overflow: hidden; }
  .row .lead { display: flex; align-items: center; gap: 4px; flex: none; }
  .row .body { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .row .title, .row .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row .sub { color: #777777; font-size: 10px; }
  .row .trail { display: flex; align-items: center; gap: 4px; flex: none; }
  .row .meta { color: #666666; }
  .row .ico { flex: none; background: #3a3a3a; }
  .row .dot { width: 4px; height: 4px; border-radius: 2px; background: #4a4a4a; }
  .row .more { width: 16px; height: 16px; padding: 0; border: 0; background: transparent; }
  .row .glyph { background: #444444; }
  #more { display: block; width: 100%; height: ${ROW_HEIGHT}px; background: #202020; color: #9a9a9a; border: 0; font: inherit; }
  .center { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
  .slot-wrap { display: contents; }
  .slot-host { flex: 1; overflow: hidden; padding: 8px; }
  .conversation { height: 100%; overflow: hidden; }
  .msg { padding: 4px 0; }
  .msg-head { display: flex; gap: 8px; color: #777777; }
  .msg-body p { margin: 2px 0; color: #cccccc; }
  .token { color: #cccccc; }
  .right { width: 240px; border-left: 1px solid #333333; background: #191919; }
  .right-head { height: 28px; padding: 0 8px; line-height: 28px; color: #888888; }
`

const CONTENT_VISIBILITY_CSS = `
  .row { content-visibility: auto; contain-intrinsic-size: auto ${ROW_HEIGHT}px; }
`

// ── scenario matrix ─────────────────────────────────────────────────────────

/** Trees named by shape; the real node count is measured and reported. */
const TREES = {
  small: { sidebarRows: 120, messages: 40 },
  long: { sidebarRows: 395, messages: 700 },
  huge: { sidebarRows: 395, messages: 2400 },
}
const HOOK_TREE = TREES.long

const SCENARIO_CONFIGS = {
  expand: [
    { name: 'baseline', config: { scenario: 'expand', rows: 395, initial: 15, css: 'plain' } },
    { name: 'content-visibility', config: { scenario: 'expand', rows: 395, initial: 15, css: 'cv' } },
    { name: 'windowed-30', config: { scenario: 'expand', rows: 395, initial: 15, mounted: 30, css: 'plain' } },
  ],
  locate: [
    { name: 'small', config: { scenario: 'locate', tree: TREES.small } },
    { name: 'long', config: { scenario: 'locate', tree: TREES.long } },
    { name: 'huge', config: { scenario: 'locate', tree: TREES.huge } },
  ],
  hook: [
    { name: 'hook', config: { scenario: 'hook', mode: 'hook', tree: HOOK_TREE, keepTokens: 40, streamMs: options.streamMs } },
    { name: 'stream-only', config: { scenario: 'hook', mode: 'stream', tree: HOOK_TREE, keepTokens: 40, streamMs: options.streamMs } },
  ],
  interval: [
    { name: 'located', config: { scenario: 'interval', tree: HOOK_TREE, idleMs: options.idleMs } },
    { name: 'recovery', config: { scenario: 'interval', tree: Object.assign({}, HOOK_TREE, { withHost: false }), idleMs: options.idleMs } },
  ],
}

// ── files served to the page ────────────────────────────────────────────────
async function loadPageFiles () {
  if (typeof stripTypeScriptTypes !== 'function') {
    throw new Error('node:module stripTypeScriptTypes is unavailable — Node >= 22.13 is required')
  }
  const centerColumn = stripTypeScriptTypes(await readFile(join(REPO, 'src/client/center-column.ts'), 'utf8'))
  const hook = stripTypeScriptTypes(await readFile(join(REPO, 'src/client/sidebar/use-center-column.ts'), 'utf8'))
    .replaceAll("from 'react'", "from '/react.mjs'")
    .replaceAll("from '../center-column.ts'", "from '/center-column.js'")
  const specifiers = [...hook.matchAll(/from '([^']+)'/g)].map((match) => match[1])
  const leftover = specifiers.find((specifier) => !specifier.startsWith('/'))
  if (leftover !== undefined) throw new Error('unresolved import in the hook module: ' + leftover)
  const react = await readFile(join(REPO, 'node_modules/react/umd/react.production.min.js'), 'utf8')
  const reactDom = await readFile(join(REPO, 'node_modules/react-dom/umd/react-dom.production.min.js'), 'utf8')
  return new Map([
    ['/center-column.js', { type: 'text/javascript', body: centerColumn }],
    ['/use-center-column.js', { type: 'text/javascript', body: hook }],
    ['/react.mjs', { type: 'text/javascript', body: REACT_SHIM }],
    ['/react.production.min.js', { type: 'text/javascript', body: react }],
    ['/react-dom.production.min.js', { type: 'text/javascript', body: reactDom }],
    ['/app-tree.js', { type: 'text/javascript', body: APP_TREE }],
    ['/driver.js', { type: 'text/javascript', body: DRIVER }],
  ])
}

function pageHtml (css) {
  const style = PAGE_CSS + (css === 'cv' ? CONTENT_VISIBILITY_CSS : '')
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>#403 bench</title><style>' + style + '</style></head><body><div id="root"></div><div id="bottom-host"></div><script src="/react.production.min.js"></script><script src="/react-dom.production.min.js"></script><script type="module" src="/driver.js"></script></body></html>'
}

// ── browser harness ────────────────────────────────────────────────────────
let servedFiles = new Map()

async function launchBrowser () {
  let playwright
  try {
    playwright = await import('@playwright/test')
  } catch (error) {
    throw new Error('@playwright/test is not installed — run `pnpm install` first (' + String(error) + ')')
  }
  const attempts = ['bundled', 'msedge', 'chrome']
  let lastError
  for (const channel of attempts) {
    try {
      const browser = channel === 'bundled'
        ? await playwright.chromium.launch({ headless: true })
        : await playwright.chromium.launch({ headless: true, channel: channel })
      return { browser: browser, channel: channel }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

const DURATION_METRICS = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration']
const COUNT_METRICS = ['LayoutCount', 'RecalcStyleCount']

async function readMetrics (client) {
  const { metrics } = await client.send('Performance.getMetrics')
  const map = {}
  for (const metric of metrics) map[metric.name] = metric.value
  return map
}

function deltaMetrics (before, after) {
  const out = {}
  for (const name of DURATION_METRICS) {
    if (before[name] === undefined || after[name] === undefined) continue
    out[name] = Math.round((after[name] - before[name]) * 10000) / 10
  }
  for (const name of COUNT_METRICS) {
    if (before[name] === undefined || after[name] === undefined) continue
    out[name] = Math.round(after[name] - before[name])
  }
  return out
}

async function runOnce (browser, baseUrl, files, scenarioConfig) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await page.addInitScript({ content: INIT_SCRIPT })
  await page.addInitScript({ content: 'window.__benchConfig = ' + JSON.stringify(scenarioConfig.config) + ';' })
  const client = await context.newCDPSession(page)
  await client.send('Performance.enable')
  servedFiles = new Map(files)
  servedFiles.set('/index.html', { type: 'text/html', body: pageHtml(scenarioConfig.config.css) })
  await page.goto(baseUrl + '/index.html', { waitUntil: 'load' })
  await page.waitForFunction(() => window.__benchReady === true)
  await page.evaluate(() => window.__benchSetup())
  const before = await readMetrics(client)
  const result = await page.evaluate(() => window.__benchRun())
  const after = await readMetrics(client)
  const info = await page.evaluate(() => window.__benchInfo())
  await client.detach()
  await context.close()
  return { scenario: scenarioConfig.config.scenario, variant: scenarioConfig.name, result: result, cdp: deltaMetrics(before, after), info: info }
}

// ── aggregation ────────────────────────────────────────────────────────────
function flatten (value, prefix, out) {
  if (value === null || value === undefined) return out
  if (typeof value === 'number') {
    out[prefix] = value
    return out
  }
  if (typeof value !== 'object' || Array.isArray(value)) return out
  for (const [key, child] of Object.entries(value)) flatten(child, prefix === '' ? key : prefix + '.' + key, out)
  return out
}

function aggregate (runs) {
  const perRun = runs.map((run) => flatten({ result: run.result, cdp: run.cdp }, '', {}))
  const names = perRun.length === 0 ? [] : Object.keys(perRun[0])
  const out = {}
  for (const name of names) {
    const values = perRun.map((entry) => entry[name]).filter((value) => typeof value === 'number')
    if (values.length === 0) continue
    const sorted = values.slice().sort((left, right) => left - right)
    out[name] = {
      median: Math.round(sorted[Math.floor(sorted.length / 2)] * 1000) / 1000,
      min: Math.round(sorted[0] * 1000) / 1000,
      max: Math.round(sorted[sorted.length - 1] * 1000) / 1000,
    }
  }
  return out
}

function formatStat (stat) {
  return stat.median + ' (' + stat.min + '–' + stat.max + ')'
}

// ── main ───────────────────────────────────────────────────────────────────
async function main () {
  const files = await loadPageFiles()
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://bench').pathname
    const file = servedFiles.get(path)
    if (file === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('not found')
      return
    }
    response.writeHead(200, { 'content-type': file.type, 'cache-control': 'no-store' })
    response.end(file.body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = 'http://127.0.0.1:' + server.address().port

  const { browser, channel } = await launchBrowser()
  const environment = {
    browser: browser.version(),
    channel: channel,
    node: process.version,
    platform: process.platform + ' ' + process.arch,
    cpu: cpus().length > 0 ? cpus()[0].model : 'unknown',
    cores: cpus().length,
    memoryGiB: Math.round(totalmem() / (1024 * 1024 * 1024) * 10) / 10,
    viewport: VIEWPORT.width + 'x' + VIEWPORT.height,
    sidebarHeight: SIDEBAR_HEIGHT,
    rowHeight: ROW_HEIGHT,
    runs: options.runs,
    streamMs: options.streamMs,
    idleMs: options.idleMs,
    startedAt: new Date().toISOString(),
  }
  process.stdout.write('environment: ' + JSON.stringify(environment) + '\n\n')

  const report = { environment: environment, scenarios: {} }
  for (const scenario of options.scenarios) {
    const variants = SCENARIO_CONFIGS[scenario]
    if (variants === undefined) throw new Error('unknown scenario: ' + scenario)
    report.scenarios[scenario] = {}
    // Interleave variants per repetition: machine drift (thermal, AV) then
    // hits every variant equally instead of biasing the later ones.
    const collected = new Map(variants.map((variant) => [variant.name, []]))
    for (let index = 0; index < options.runs; index += 1) {
      for (const variant of variants) collected.get(variant.name).push(await runOnce(browser, baseUrl, files, variant))
      process.stdout.write('  rep ' + (index + 1) + '/' + options.runs + ': ' + scenario + ' done\n')
    }
    for (const variant of variants) {
      const runs = collected.get(variant.name)
      const stats = aggregate(runs)
      report.scenarios[scenario][variant.name] = { stats: stats, runs: runs }
      process.stdout.write('== ' + scenario + ' / ' + variant.name + ' ==\n')
      for (const [name, stat] of Object.entries(stats)) {
        process.stdout.write('  ' + name.padEnd(32) + ' ' + formatStat(stat) + '\n')
      }
      process.stdout.write('\n')
    }
  }
  await browser.close()
  await new Promise((resolve) => server.close(resolve))

  if (options.json !== '') {
    await writeFile(options.json, JSON.stringify(report, null, 2))
    process.stdout.write('raw JSON: ' + options.json + '\n')
  }
}

await main()

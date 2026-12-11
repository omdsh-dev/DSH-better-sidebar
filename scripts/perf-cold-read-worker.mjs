/**
 * One cold process of the #1063 cold-read baseline.
 *
 * The parent (scripts/perf-cold-read-bench.mjs) creates the scene once — a
 * workspace, 39,886,933-byte session artifacts, session ids — and then runs
 * THIS file in a fresh node process per repetition. "Full cold restart" means
 * every module-level cache in lib/index.js starts empty, exactly like a host
 * restart; nothing is shared between repetitions except the scene files.
 *
 * What is real:
 * - the shipped host-half entry (lib/index.js) and its route table, API
 *   dispatch, route fences, JSON bodies and the media route;
 * - the cwd resolution under test: sessionCwdOf / storedHeaderCwdOf /
 *   activeWorktreeRootOf / cwdOf in-flight sharing / the worktree scan.
 *
 * What is injected (and why the numbers are still useful):
 * - `sessionPersistence`: stat() reads the FIRST 4 KiB of the 39 MB artifact
 *   (header-only, like the host) and counts calls; open() (whole-log decode)
 *   counts and rejects, so a regression that falls back to a full read shows
 *   up as a non-zero `openCalls` instead of silently passing;
 * - `git`: node:child_process.spawn is patched before lib/index.js loads. Each
 *   spawn costs PERF_GIT_DELAY_MS (450 ms for the slow-git scenario), answers
 *   the two rev-parse shapes the resolver reads, and is counted. The "slow
 *   machine" is therefore an injected constant, not this machine's disk speed.
 *
 * Results are written as JSON to --json; the parent aggregates repetitions.
 */
import { EventEmitter } from 'node:events'
import { Readable, Writable } from 'node:stream'
import { syncBuiltinESMExports } from 'node:module'
import cp, { execFileSync } from 'node:child_process'
import { open, readFile } from 'node:fs/promises'
import { existsSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, sep } from 'node:path'
import os from 'node:os'
import { performance } from 'node:perf_hooks'

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const ENTRY = join(REPO_ROOT, 'lib', 'index.js')
if (!existsSync(ENTRY)) throw new Error(`missing ${ENTRY}: run \`pnpm bundle\` (or \`pnpm build\`) before the benchmark`)

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const scenario = arg('scenario')
const dataRoot = arg('data')
const jsonPath = arg('json')
if (scenario === undefined || dataRoot === undefined || jsonPath === undefined) {
  throw new Error('usage: node scripts/perf-cold-read-worker.mjs --scenario <cold|slow-git|graph> --data <dir> --json <file>')
}

/* ── injected git ─────────────────────────────────────────────────────────── */

/** Every fake spawn this run: { kind, cwd, output }. */
const gitCalls = []
/** Native absolute directory -> the top level git would report for it. */
const gitTop = new Map()
/** Injected per-spawn latency; the slow-git scenario sets 450. */
let gitDelayMs = 0

const realSpawn = cp.spawn
cp.spawn = function patchedSpawn(command, argv, options) {
  if (command !== 'git' || !Array.isArray(argv) || argv[0] !== '-C') {
    return realSpawn.call(cp, command, argv, options)
  }
  const cwd = argv[1] ?? ''
  const at = argv.indexOf('rev-parse')
  const rest = at === -1 ? [] : argv.slice(at + 1)
  let call
  if (rest[0] === '--show-toplevel') {
    call = { kind: 'show-toplevel', cwd, output: gitTop.get(cwd) ?? '' }
  } else if (rest.includes('--absolute-git-dir')) {
    // Equal gitDir/commonDir = a main checkout (not a linked worktree), which
    // is what makes the scan reject every candidate and probe all of them.
    const top = gitTop.get(cwd) ?? cwd
    call = { kind: 'identity', cwd, output: `${top}${sep}.git
${top}${sep}.git
` }
  } else {
    call = { kind: rest[0] ?? 'other', cwd, output: '' }
  }
  gitCalls.push(call)
  return fakeChild(call.output)
}
syncBuiltinESMExports()

/**
 * A minimal ChildProcess: runGit only needs stdout/stderr streams, kill() and
 * the close event, so no OS process is involved and the injected latency is
 * the whole cost.
 */
function fakeChild(text) {
  const child = new EventEmitter()
  const stdout = new Readable({ read() {} })
  const stderr = new Readable({ read() {} })
  child.stdout = stdout
  child.stderr = stderr
  child.kill = () => {}
  setTimeout(() => {
    if (text !== '') stdout.push(text)
    stdout.push(null)
    stderr.push(null)
    child.emit('close', 0)
  }, gitDelayMs)
  return child
}

/* ── injected host services ───────────────────────────────────────────────── */

/** Cold-read counters: the point of the whole exercise. */
const counters = {
  statCalls: 0,
  openCalls: 0,
  bytesRead: 0,
  perSession: new Map(),
  warns: [],
}

function makePersistence(headerCwdOf, artifactOf) {
  return {
    async stat(id) {
      counters.statCalls += 1
      counters.perSession.set(id, (counters.perSession.get(id) ?? 0) + 1)
      const handle = await open(artifactOf(id), 'r')
      try {
        const buffer = Buffer.alloc(4096)
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
        counters.bytesRead += bytesRead
        return { header: { cwd: headerCwdOf.get(id) } }
      } finally {
        await handle.close()
      }
    },
    async open() {
      counters.openCalls += 1
      throw new Error('whole-log cold read: the cwd path must never decode the log')
    },
  }
}

function makeLiveSession(spec) {
  const events = spec.candidates.map((path, index) => ({ type: 'tool/call', seq: index + 1, data: { cwd: path } }))
  return {
    header: { cwd: spec.base },
    seq: events.length,
    eventAt: (index) => events[index],
    snapshotEvents: () => events,
  }
}

/**
 * Mount the real plugin against the fake host. Same shape as the smoke suite's
 * mount helper: the cordis surface the plugin body touches is registration,
 * effects, the two injected services and the logger.
 */
function mountPlugin(apply, host) {
  const routes = []
  const connection = { admit: () => ({ peer: null }) }
  const ctx = {
    connection,
    webServer: {
      register: (route) => { routes.push(route); return () => {} },
      registerUpgrade: () => () => {},
    },
    sessions: { get: (id) => host.live.get(id) },
    tools: { register: () => () => {} },
    effect: (fn) => { fn() },
    inject: (deps, callback) => {
      if (deps.includes('connection.authentication')) callback({ connection })
      return () => {}
    },
    on: () => () => {},
    get: (key) => host.services[key],
    logger: {
      info: () => {},
      debug: () => {},
      error: () => {},
      warn: (...items) => { counters.warns.push(items.map(String).join(' ')) },
    },
  }
  apply(ctx)
  return routes
}

/* ── route invocation ─────────────────────────────────────────────────────── */

async function callApi(routes, method, payload) {
  const route = routes.find((item) => item.path === '/sidebar/api')
  if (route === undefined) throw new Error('the /sidebar/api route was not registered')
  const body = Buffer.from(JSON.stringify(payload))
  const request = {
    method: 'POST',
    url: `/sidebar/api/${method}`,
    headers: { host: '127.0.0.1:3080' },
    [Symbol.asyncIterator]: async function* () { yield body },
  }
  const response = {
    status: 0,
    body: '',
    headersSent: false,
    writeHead(status) { this.status = status; this.headersSent = true },
    end(chunk) { this.body += String(chunk ?? '') },
    destroy() {},
    once() {},
    off() {},
  }
  await route.handler(request, response)
  let parsed
  try { parsed = JSON.parse(response.body) } catch { parsed = undefined }
  return { status: response.status, ok: parsed?.ok === true }
}

class SinkResponse extends Writable {
  constructor() {
    super()
    this.status = 0
    this.headersSent = false
  }

  writeHead(status) {
    this.status = status
    this.headersSent = true
    return this
  }

  _write(_chunk, _encoding, callback) {
    callback()
  }
}

/** GET /sidebar/file for a missing path: resolves the cwd, then 400s. */
async function callFile(routes, sessionId) {
  const route = routes.find((item) => item.path === '/sidebar/file')
  if (route === undefined) throw new Error('the /sidebar/file route was not registered')
  const request = {
    method: 'GET',
    url: `/sidebar/file?sessionId=${encodeURIComponent(sessionId)}&path=probe-missing.txt`,
    headers: { host: '127.0.0.1:3080' },
  }
  const response = new SinkResponse()
  const finished = new Promise((resolve) => response.once('finish', resolve))
  await route.handler(request, response)
  if (!response.writableEnded) response.end()
  await finished
  return { status: response.status, ok: false }
}

/* ── statistics ───────────────────────────────────────────────────────────── */

function percentile(values, fraction) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]
}

function stats(samples) {
  return {
    count: samples.length,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    max: percentile(samples, 1),
    mean: samples.length === 0 ? 0 : samples.reduce((sum, value) => sum + value, 0) / samples.length,
  }
}

const round = (value) => Math.round(value * 1000) / 1000

function countValues(items, key) {
  const map = {}
  for (const item of items) map[item[key]] = (map[item[key]] ?? 0) + 1
  return map
}

/* ── scenarios ────────────────────────────────────────────────────────────── */

/**
 * Full cold restart, all sessions detached except the one the UI restores:
 * - 30 detached sessions answer one startup cwd poll each (their header read
 *   must be shared to ONE stat per session — that is the OOM regression);
 * - the restored session fires the same 12 API calls and 36 fs-watch-frame
 *   file reads that produced the 0.28.0 read storm (12 + 36 = 48 concurrent).
 */
async function runCold(routes, data) {
  counters.warns.length = 0
  const tasks = []
  for (const id of data.cold.detached) tasks.push({ kind: 'api', sessionId: id })
  for (let i = 0; i < data.cold.burst.api; i++) tasks.push({ kind: 'api', sessionId: data.cold.active })
  for (let i = 0; i < data.cold.burst.file; i++) tasks.push({ kind: 'file', sessionId: data.cold.active })

  const before = process.memoryUsage()
  let peakExternal = before.external
  let peakRss = before.rss
  const sampler = setInterval(() => {
    const current = process.memoryUsage()
    peakExternal = Math.max(peakExternal, current.external)
    peakRss = Math.max(peakRss, current.rss)
  }, 2)

  const samples = []
  const started = performance.now()
  const statuses = await Promise.all(tasks.map(async (task) => {
    const at = performance.now()
    const result = task.kind === 'api'
      ? await callApi(routes, 'session.cwd', { sessionId: task.sessionId })
      : await callFile(routes, task.sessionId)
    samples.push({ kind: task.kind, ms: performance.now() - at })
    return { kind: task.kind, status: result.status }
  }))
  const burstMs = performance.now() - started
  clearInterval(sampler)

  const afterBurst = counters.statCalls
  const warmSamples = []
  await Promise.all(data.cold.detached.map(async (id) => {
    const at = performance.now()
    await callApi(routes, 'session.cwd', { sessionId: id })
    warmSamples.push(performance.now() - at)
  }))

  const perSession = [...counters.perSession.values()]
  const latencies = samples.map((sample) => sample.ms)
  return {
    scenario: 'cold',
    tasks: tasks.length,
    burstMs: round(burstMs),
    apiLatencyMs: stats(samples.filter((sample) => sample.kind === 'api').map((sample) => sample.ms)),
    fileLatencyMs: stats(samples.filter((sample) => sample.kind === 'file').map((sample) => sample.ms)),
    allLatencyMs: stats(latencies),
    statuses: countValues(statuses, 'status'),
    statCalls: counters.statCalls,
    statCallsDuringBurst: afterBurst,
    openCalls: counters.openCalls,
    bytesRead: counters.bytesRead,
    distinctSessionsRead: counters.perSession.size,
    maxReadsPerSession: perSession.length === 0 ? 0 : Math.max(...perSession),
    warmReaskMs: stats(warmSamples),
    warmStatDelta: counters.statCalls - afterBurst,
    externalPeakDeltaBytes: Math.max(0, peakExternal - before.external),
    rssPeakDeltaBytes: Math.max(0, peakRss - before.rss),
    warnLines: counters.warns.length,
    warnSample: counters.warns.slice(0, 3),
  }
}

/**
 * Slow git: 24 ATTACHED sessions, each with 24 tool-call paths to probe, all
 * asked at once under a 450 ms/spawn injection. This is the first-scan storm
 * §1 of #1063 describes (base rev-parse + up to 24 candidate probes), not the
 * detached cold path — a cold session never runs git at all.
 */
async function runSlowGit(routes, data) {
  counters.warns.length = 0
  const sessions = data.slow.sessions
  const samples = []
  const started = performance.now()
  const statuses = await Promise.all(sessions.map(async (session) => {
    const at = performance.now()
    const result = await callApi(routes, 'session.cwd', { sessionId: session.id })
    samples.push(performance.now() - at)
    return { status: result.status, ok: result.ok }
  }))
  const stampedeMs = performance.now() - started
  const firstSpawnCalls = gitCalls.length

  const warmSamples = []
  await Promise.all(sessions.map(async (session) => {
    const at = performance.now()
    await callApi(routes, 'session.cwd', { sessionId: session.id })
    warmSamples.push(performance.now() - at)
  }))

  return {
    scenario: 'slow-git',
    sessions: sessions.length,
    candidatesPerSession: sessions[0]?.candidates.length ?? 0,
    injectedSpawnMs: gitDelayMs,
    stampedeMs: round(stampedeMs),
    latencyMs: stats(samples),
    statuses: countValues(statuses, 'status'),
    okCount: statuses.filter((status) => status.ok).length,
    gitSpawnCalls: firstSpawnCalls,
    spawnsByKind: countValues(gitCalls, 'kind'),
    warmReaskMs: stats(warmSamples),
    warmSpawnDelta: gitCalls.length - firstSpawnCalls,
    warnLines: counters.warns.length,
    warnSample: counters.warns.slice(0, 3),
  }
}

/**
 * Git Graph last-page append over 10,000 loaded commits + a 50-row page.
 *
 * The merge is measured twice on identical data: the CURRENT indexed form
 * (Set of loaded full hashes, merged by #1241) and the pre-#1241 control
 * (`previous.entries.some(...)`), which is the baseline this stage is
 * compared against. layoutGraph is the real client layout pass the component
 * reruns on every append, so "append" is reported as merge, layout and their
 * sum rather than as the dedupe alone.
 */
async function runGraph() {
  const { layoutGraph } = await import(pathToFileURL(join(REPO_ROOT, 'src', 'client', 'changes', 'graph-layout.ts')).href)
  const hashOf = (value) => createHash('sha1').update(String(value)).digest('hex')
  const entryOf = (value) => ({
    hash: hashOf(value).slice(0, 7),
    hashFull: hashOf(value),
    parents: [hashOf(value + 1)],
    subject: `commit ${value}`,
    author: 'baseline',
    date: '2026-12-12T00:00:00Z',
  })
  const previous = { entries: Array.from({ length: 10_000 }, (_, index) => entryOf(index)) }
  // 50 rows: 45 new, 3 exact duplicates of loaded commits, 2 commits whose
  // SHORT hash collides with a different loaded commit (must be kept).
  const duplicated = previous.entries.slice(0, 3).map((entry) => ({ ...entry }))
  const shortCollisions = previous.entries.slice(3, 5).map((entry) => ({ ...entry, hashFull: `${entry.hash}${'f'.repeat(33)}`, subject: 'short-hash collision' }))
  const fresh = Array.from({ length: 45 }, (_, index) => entryOf(100_000 + index))
  const page = { entries: [...fresh, ...duplicated, ...shortCollisions] }

  function mergeSome(base, incoming) {
    return {
      ...incoming,
      entries: [...base.entries, ...incoming.entries.filter((entry) => !base.entries.some((old) => old.hashFull === entry.hashFull))],
    }
  }

  function mergeSet(base, incoming) {
    const loaded = new Set(base.entries.map((entry) => entry.hashFull))
    return {
      ...incoming,
      entries: [...base.entries, ...incoming.entries.filter((entry) => !loaded.has(entry.hashFull))],
    }
  }

  let hold = 0
  function timeIt(fn, iterations) {
    const samples = []
    for (let index = 0; index < iterations; index++) {
      const at = performance.now()
      const value = fn()
      samples.push(performance.now() - at)
      hold += value.entries.length
    }
    return samples
  }

  const oldResult = mergeSome(previous, page)
  const setResult = mergeSet(previous, page)
  const similar = JSON.stringify(oldResult.entries) === JSON.stringify(setResult.entries)
  const duplicateFiltered = oldResult.entries.length === previous.entries.length + fresh.length + shortCollisions.length
  const collisionKept = shortCollisions.every((entry) => setResult.entries.some((kept) => kept.hashFull === entry.hashFull))

  const mergeSomeMs = timeIt(() => mergeSome(previous, page), 20)
  const mergeSetMs = timeIt(() => mergeSet(previous, page), 20)
  const layoutSamples = []
  for (let index = 0; index < 5; index++) {
    const at = performance.now()
    const rows = layoutGraph(setResult.entries)
    layoutSamples.push(performance.now() - at)
    hold += rows.length
  }
  const mergeSetMedian = percentile(mergeSetMs, 0.5)
  const mergeSomeMedian = percentile(mergeSomeMs, 0.5)
  return {
    scenario: 'graph',
    loadedEntries: previous.entries.length,
    pageEntries: page.entries.length,
    mergeSomeMs: { ...stats(mergeSomeMs), median: round(mergeSomeMedian) },
    mergeSetMs: { ...stats(mergeSetMs), median: round(mergeSetMedian) },
    layoutMs: stats(layoutSamples),
    appendSomeMs: stats(mergeSomeMs.map((ms, index) => ms + (layoutSamples[index % layoutSamples.length] ?? 0))),
    appendSetMs: stats(mergeSetMs.map((ms, index) => ms + (layoutSamples[index % layoutSamples.length] ?? 0))),
    speedup: mergeSomeMedian === 0 ? null : round(mergeSomeMedian / mergeSetMedian),
    semantics: { sameEntries: similar, duplicateFiltered, collisionKept },
    hold,
  }
}

/* ── entry point ──────────────────────────────────────────────────────────── */

const data = JSON.parse(await readFile(join(dataRoot, 'data.json'), 'utf8'))
const environment = {
  node: process.version,
  platform: `${process.platform} ${os.release()} (${process.arch})`,
  cpu: os.cpus()[0]?.model ?? 'unknown',
  cores: os.cpus().length,
  memoryGiB: round(os.totalmem() / 1024 / 1024 / 1024),
  git: execFileSync('git', ['--version'], { encoding: 'utf8' }).trim(),
  commit: execFileSync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
}

let result
if (scenario === 'cold' || scenario === 'slow-git') {
  const headerCwd = new Map()
  for (const id of data.cold.detached) headerCwd.set(id, data.workspace)
  headerCwd.set(data.cold.active, data.workspace)
  for (const session of data.slow.sessions) {
    headerCwd.set(session.id, session.base)
    gitTop.set(session.base, session.base)
    session.candidates.forEach((candidate, index) => {
      gitTop.set(candidate, join(dataRoot, 'fake-tops', `${session.id}-${index}`))
    })
  }
  if (scenario === 'slow-git') gitDelayMs = data.slow.spawnDelayMs

  const artifactOf = (id) => join(dataRoot, 'sessions', `${id}.zstd`)
  const services = {
    sessionPersistence: makePersistence(headerCwd, artifactOf),
    workingDirectory: {
      defaultDirectory: data.workspace,
      get: (session) => session.header.cwd ?? data.workspace,
    },
  }
  const live = new Map()
  for (const session of data.slow.sessions) live.set(session.id, makeLiveSession(session))

  const plugin = await import(pathToFileURL(ENTRY).href)
  const routes = mountPlugin(plugin.apply, { services, live })
  result = scenario === 'cold' ? await runCold(routes, data) : await runSlowGit(routes, data)
} else if (scenario === 'graph') {
  result = await runGraph()
} else {
  throw new Error(`unknown scenario "${scenario}"`)
}

writeFileSync(jsonPath, JSON.stringify({ ...result, entry: ENTRY, environment }, null, 2))

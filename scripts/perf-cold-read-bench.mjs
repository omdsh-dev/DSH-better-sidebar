/**
 * #1063 cold-read baseline: scene construction, cold repetitions, aggregation.
 *
 *   pnpm build
 *   node scripts/perf-cold-read-bench.mjs --runs 5 --files 150000
 *
 * The scene is built ONCE per invocation; every repetition is a fresh node
 * process (scripts/perf-cold-read-worker.mjs), so every module-level cache in
 * lib/index.js is cold exactly like after a host restart. Numbers here are
 * plugin-internal wall times: HTTP transport, the browser and the host's own
 * startup work are out of scope (the files measured are documented in
 * docs/plans/2026-12-12-perf-cold-read-baseline.md).
 *
 * Three scenarios:
 *   cold      — full cold restart: 30 detached sessions + one restored session
 *               firing the 12 API / 36 fs-watch-frame burst; counts header
 *               reads (sessionPersistence.stat), whole-log opens and p95;
 *   slow-git  — 24 attached sessions × 24 tool-call candidates, all asked at
 *               once with a 450 ms injected spawn; counts git spawns and
 *               latency (the first-scan storm of #1063 §1);
 *   graph     — Git Graph last-page append over 10,000 loaded commits: the
 *               current Set merge vs the pre-#1241 some() control, plus the
 *               real layoutGraph pass.
 *
 * Exit code is 0 even when a scenario check reports false: this lane measures,
 * it does not gate CI. Read the printed CHECK lines.
 */
import { spawnSync } from 'node:child_process'
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WORKER = join(REPO_ROOT, 'scripts', 'perf-cold-read-worker.mjs')

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const runs = Number(arg('runs', '5'))
const files = Number(arg('files', '2000'))
const sessionBytes = Number(arg('session-bytes', '39886933'))
const detachedSessions = Number(arg('detached', '30'))
const activeApiCalls = Number(arg('active-api', '12'))
const activeFileCalls = Number(arg('active-file', '36'))
const slowSessions = Number(arg('slow-sessions', '24'))
const candidatesPerSession = Number(arg('candidates', '24'))
const spawnDelayMs = Number(arg('spawn-delay', '450'))
const scenarios = String(arg('scenarios', 'cold,slow-git,graph')).split(',').map((value) => value.trim()).filter((value) => value !== '')
const jsonTarget = arg('json', '')
const keep = process.argv.includes('--keep')

/* ── scene ────────────────────────────────────────────────────────────────── */

const root = join(tmpdir(), `dsh-perf-cold-read-${Date.now()}`)
const workspace = join(root, 'workspace')
const sessionsDir = join(root, 'sessions')
const artifact = join(sessionsDir, 'session.v4.jsonl.zstd')

function createWorkspace() {
  mkdirSync(workspace, { recursive: true })
  const body = 'cold-read-baseline\n'
  for (let index = 0; index < files; index++) {
    writeFileSync(join(workspace, `f${String(index).padStart(6, '0')}.txt`), body)
  }
}

function createArtifacts(ids) {
  mkdirSync(sessionsDir, { recursive: true })
  const chunk = randomBytes(1024 * 1024)
  const handle = openSync(artifact, 'w')
  try {
    let written = 0
    while (written < sessionBytes) {
      const length = Math.min(chunk.length, sessionBytes - written)
      writeSync(handle, chunk, 0, length)
      written += length
    }
  } finally {
    closeSync(handle)
  }
  for (const id of ids) linkSync(artifact, join(sessionsDir, `${id}.zstd`))
}

function createSlowScene() {
  const sessions = []
  for (let index = 0; index < slowSessions; index++) {
    const base = join(root, 'slow', 'bases', `w${index}`)
    mkdirSync(base, { recursive: true })
    const candidates = []
    for (let candidate = 0; candidate < candidatesPerSession; candidate++) {
      const path = join(base, `cand${candidate}`)
      mkdirSync(path)
      candidates.push(path)
    }
    sessions.push({ id: `live${index}`, base, candidates })
  }
  return sessions
}

const coldNeeded = scenarios.includes('cold')
const slowNeeded = scenarios.includes('slow-git')
if (coldNeeded) createWorkspace()
const slow = slowNeeded ? createSlowScene() : []
const detached = Array.from({ length: coldNeeded ? detachedSessions : 0 }, (_, index) => `detached${index}`)
const active = 'restored'
const ids = [...detached, active, ...slow.map((session) => session.id)]
createArtifacts(ids)

writeFileSync(join(root, 'data.json'), JSON.stringify({
  workspace,
  sessionBytes,
  workspaceFiles: coldNeeded ? files : 0,
  cold: { detached, active, burst: { api: activeApiCalls, file: activeFileCalls } },
  slow: { spawnDelayMs, sessions: slow },
}, null, 2))

/* ── repetitions ──────────────────────────────────────────────────────────── */

function runWorker(scenario, index) {
  const output = join(root, `run-${scenario}-${index}.json`)
  const child = spawnSync(process.execPath, [
    WORKER,
    '--scenario', scenario,
    '--data', root,
    '--json', output,
  ], { encoding: 'utf8', cwd: REPO_ROOT, env: process.env })
  if (child.status !== 0) {
    throw new Error(`${scenario} run ${index} failed (exit ${String(child.status)})\n${child.stdout}\n${child.stderr}`)
  }
  return JSON.parse(readFileSyncSafe(output))
}

function readFileSyncSafe(path) {
  return readFileSync(path, 'utf8')
}

const perScenario = {}
for (const scenario of scenarios) {
  const repetitions = []
  for (let index = 0; index < runs; index++) repetitions.push(runWorker(scenario, index))
  perScenario[scenario] = repetitions
}

/* ── aggregation ──────────────────────────────────────────────────────────── */

function median(values) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

const round = (value) => Math.round(value * 1000) / 1000

/** Per-run scalar -> { median, min, max } over the repetitions. */
function spread(values) {
  if (values.length === 0) return { median: 0, min: 0, max: 0 }
  return { median: round(median(values)), min: round(Math.min(...values)), max: round(Math.max(...values)) }
}

function summarizeCold(repetitions) {
  return {
    statCalls: spread(repetitions.map((run) => run.statCalls)),
    openCalls: spread(repetitions.map((run) => run.openCalls)),
    bytesRead: spread(repetitions.map((run) => run.bytesRead)),
    distinctSessionsRead: spread(repetitions.map((run) => run.distinctSessionsRead)),
    maxReadsPerSession: spread(repetitions.map((run) => run.maxReadsPerSession)),
    burstMs: spread(repetitions.map((run) => run.burstMs)),
    p50Ms: spread(repetitions.map((run) => run.allLatencyMs.p50)),
    p95Ms: spread(repetitions.map((run) => run.allLatencyMs.p95)),
    p99Ms: spread(repetitions.map((run) => run.allLatencyMs.p99)),
    apiP95Ms: spread(repetitions.map((run) => run.apiLatencyMs.p95)),
    fileP95Ms: spread(repetitions.map((run) => run.fileLatencyMs.p95)),
    warmReaskP95Ms: spread(repetitions.map((run) => run.warmReaskMs.p95)),
    warmStatDelta: spread(repetitions.map((run) => run.warmStatDelta)),
    externalPeakDeltaBytes: spread(repetitions.map((run) => run.externalPeakDeltaBytes)),
    rssPeakDeltaBytes: spread(repetitions.map((run) => run.rssPeakDeltaBytes)),
    warnLines: spread(repetitions.map((run) => run.warnLines)),
    warnSample: repetitions[0]?.warnSample ?? [],
    checks: {
      oneStatPerSession: repetitions.every((run) => run.statCalls === run.distinctSessionsRead && run.maxReadsPerSession === 1),
      noWholeLogRead: repetitions.every((run) => run.openCalls === 0),
      warmReaskFree: repetitions.every((run) => run.warmStatDelta === 0),
      tasks: repetitions[0]?.tasks ?? 0,
      statuses: repetitions[0]?.statuses ?? {},
    },
  }
}

function summarizeSlow(repetitions) {
  return {
    injectedSpawnMs: repetitions[0]?.injectedSpawnMs ?? 0,
    sessions: repetitions[0]?.sessions ?? 0,
    candidatesPerSession: repetitions[0]?.candidatesPerSession ?? 0,
    gitSpawnCalls: spread(repetitions.map((run) => run.gitSpawnCalls)),
    spawnsPerSession: round((repetitions[0]?.gitSpawnCalls ?? 0) / (repetitions[0]?.sessions ?? 1)),
    stampedeMs: spread(repetitions.map((run) => run.stampedeMs)),
    p50Ms: spread(repetitions.map((run) => run.latencyMs.p50)),
    p95Ms: spread(repetitions.map((run) => run.latencyMs.p95)),
    maxMs: spread(repetitions.map((run) => run.latencyMs.max)),
    warmReaskP95Ms: spread(repetitions.map((run) => run.warmReaskMs.p95)),
    warmSpawnDelta: spread(repetitions.map((run) => run.warmSpawnDelta)),
    warnLines: spread(repetitions.map((run) => run.warnLines)),
    checks: {
      allResolved: repetitions.every((run) => run.okCount === run.sessions),
      warmReaskFree: repetitions.every((run) => run.warmSpawnDelta === 0),
      spawnsByKind: repetitions[0]?.spawnsByKind ?? {},
    },
  }
}

function summarizeGraph(repetitions) {
  const first = repetitions[0]
  return {
    loadedEntries: first?.loadedEntries ?? 0,
    pageEntries: first?.pageEntries ?? 0,
    mergeSomeMs: spread(repetitions.map((run) => run.mergeSomeMs.median)),
    mergeSetMs: spread(repetitions.map((run) => run.mergeSetMs.median)),
    layoutMs: spread(repetitions.map((run) => run.layoutMs.p50)),
    appendSomeMs: spread(repetitions.map((run) => run.appendSomeMs.p50)),
    appendSetMs: spread(repetitions.map((run) => run.appendSetMs.p50)),
    speedup: spread(repetitions.map((run) => run.speedup)),
    checks: {
      sameEntries: repetitions.every((run) => run.semantics.sameEntries),
      duplicateFiltered: repetitions.every((run) => run.semantics.duplicateFiltered),
      collisionKept: repetitions.every((run) => run.semantics.collisionKept),
    },
  }
}

const summary = {
  ticket: 'T-016 / omdsh-dev/dsh-better-sidebar#1063',
  generatedAt: new Date().toISOString(),
  method: {
    repetitions: runs,
    aggregation: 'per-run metric, then median across repetitions; p95/p99 are within-run samples; min/max over repetitions',
    coldRestart: 'one fresh node process per repetition; scene files shared, module state not',
    gitInjection: `child_process.spawn patched before lib/index.js loads: each git call costs ${spawnDelayMs} ms and is counted`,
    headerRead: 'sessionPersistence.stat reads the first 4 KiB of the session artifact; open() counts and rejects a whole-log read',
  },
  scene: {
    workspaceFiles: coldNeeded ? files : 0,
    sessionArtifactBytes: sessionBytes,
    sessions: ids.length,
    detachedSessions: detached.length,
    activeSessionBurst: { api: activeApiCalls, file: activeFileCalls },
    slowGit: slowNeeded ? { sessions: slow.length, candidatesPerSession, injectedSpawnMs: spawnDelayMs } : null,
    graph: { loadedEntries: 10_000, pageEntries: 50 },
  },
  environment: perScenario[scenarios[0]]?.[0]?.environment ?? {},
  results: {},
}

if (perScenario.cold) summary.results.cold = summarizeCold(perScenario.cold)
if (perScenario['slow-git']) summary.results['slow-git'] = summarizeSlow(perScenario['slow-git'])
if (perScenario.graph) summary.results.graph = summarizeGraph(perScenario.graph)

/* ── report ───────────────────────────────────────────────────────────────── */

const { environment } = summary
console.log('# #1063 cold-read baseline')
console.log(`environment: node ${environment.node}, ${environment.platform}, ${environment.cores} cores, ${environment.cpu}`)
console.log(`             git ${environment.git}, commit ${environment.commit}`)
console.log(`method:      ${runs} cold repetitions, median across runs; one fresh node process per run`)
console.log(`scene:       ${summary.scene.workspaceFiles} workspace files, ${sessionBytes} B session artifact x ${ids.length} sessions`)
console.log('')

if (summary.results.cold) {
  const cold = summary.results.cold
  console.log('cold restart (30 detached + 1 restored session, 12 API + 36 file burst):')
  console.log(`  sessionPersistence.stat calls   ${cold.statCalls.median} (min ${cold.statCalls.min}, max ${cold.statCalls.max})`)
  console.log(`  reads per session (max)         ${cold.maxReadsPerSession.median}`)
  console.log(`  whole-log open() calls          ${cold.openCalls.median}`)
  console.log(`  header bytes read               ${cold.bytesRead.median}`)
  console.log(`  burst wall time                 ${cold.burstMs.median} ms`)
  console.log(`  route p50 / p95 / p99           ${cold.p50Ms.median} / ${cold.p95Ms.median} / ${cold.p99Ms.median} ms`)
  console.log(`  warm re-ask p95                 ${cold.warmReaskP95Ms.median} ms (extra reads ${cold.warmStatDelta.median})`)
  console.log(`  external memory peak delta      ${cold.externalPeakDeltaBytes.median} B`)
  console.log(`  checks                          ${JSON.stringify(cold.checks)}`)
  console.log(`PERF_JSON ${JSON.stringify({ scenario: 'cold', statCalls: cold.statCalls.median, p95Ms: cold.p95Ms.median, burstMs: cold.burstMs.median })}`)
  console.log('')
}

if (summary.results['slow-git']) {
  const slowRun = summary.results['slow-git']
  console.log(`slow git (${slowRun.sessions} attached sessions x ${slowRun.candidatesPerSession} candidates, ${slowRun.injectedSpawnMs} ms/spawn):`)
  console.log(`  git spawns                      ${slowRun.gitSpawnCalls.median} (${slowRun.spawnsPerSession}/session)`)
  console.log(`  stampede wall time              ${slowRun.stampedeMs.median} ms`)
  console.log(`  per-session p50 / p95 / max     ${slowRun.p50Ms.median} / ${slowRun.p95Ms.median} / ${slowRun.maxMs.median} ms`)
  console.log(`  warm re-ask p95                 ${slowRun.warmReaskP95Ms.median} ms (extra spawns ${slowRun.warmSpawnDelta.median})`)
  console.log(`  warn lines                      ${slowRun.warnLines.median}`)
  console.log(`  checks                          ${JSON.stringify(slowRun.checks)}`)
  console.log(`PERF_JSON ${JSON.stringify({ scenario: 'slow-git', spawnCalls: slowRun.gitSpawnCalls.median, p95Ms: slowRun.p95Ms.median, stampedeMs: slowRun.stampedeMs.median })}`)
  console.log('')
}

if (summary.results.graph) {
  const graph = summary.results.graph
  console.log(`git graph append (${graph.loadedEntries} loaded + ${graph.pageEntries} page rows):`)
  console.log(`  some() merge (pre-#1241)        ${graph.mergeSomeMs.median} ms`)
  console.log(`  Set merge (current)             ${graph.mergeSetMs.median} ms (${graph.speedup.median}x faster)`)
  console.log(`  layoutGraph                     ${graph.layoutMs.median} ms`)
  console.log(`  append (merge + layout)         ${graph.appendSomeMs.median} -> ${graph.appendSetMs.median} ms`)
  console.log(`  checks                          ${JSON.stringify(graph.checks)}`)
  console.log(`PERF_JSON ${JSON.stringify({ scenario: 'graph', mergeSomeMs: graph.mergeSomeMs.median, mergeSetMs: graph.mergeSetMs.median, layoutMs: graph.layoutMs.median })}`)
  console.log('')
}

const target = jsonTarget === '' ? join(tmpdir(), 'dsh-perf-cold-read-baseline.json') : jsonTarget
writeFileSync(target, JSON.stringify(summary, null, 2))
console.log(`json: ${target}`)

if (!keep) rmSync(root, { recursive: true, force: true, maxRetries: 3 })

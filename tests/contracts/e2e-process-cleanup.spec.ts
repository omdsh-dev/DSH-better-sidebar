import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/')
const hasBash = spawnSync('bash', ['--version'], { stdio: 'ignore' }).status === 0
const isWindows = process.platform === 'win32'
const toPosix = (path: string) => path.replaceAll('\\', '/')
const script = (name: string) => readFileSync(join(root, 'scripts', name), 'utf8')

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate())
      return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error(`timed out waiting for ${label}`)
}

function killPid(pid: number): void {
  if (!isAlive(pid))
    return
  if (isWindows) {
    spawnSync('taskkill', [
      '/PID',
      String(pid),
      '/T',
      '/F',
    ], { stdio: 'ignore' })
  }
  else {
    try { process.kill(pid, 'SIGKILL') }
    catch { }
  }
}

interface Fixture {
  base: string
  scratch: string
  probe: string
  src: string
  harness: string
  leafPid: string
  midPid: string
  rootPid: string
  ready: string
}

const fixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of fixtures.splice(0).reverse()) {
    for (const file of [fixture.rootPid, fixture.midPid, fixture.leafPid]) {
      if (!existsSync(file))
        continue
      const pid = Number(readFileSync(file, 'utf8').trim())
      if (Number.isInteger(pid) && pid > 0)
        killPid(pid)
    }
    rmSync(fixture.base, { recursive: true, force: true })
  }
})

/**
 * A three-level wrapper tree: bash wrapper → node (mid) → node (leaf), where
 * only the wrapper PID is visible to `e2e_start_dsh_web`'s caller as `$!`.
 * That mirrors the npx → node → cmd → node chain on Windows/MSYS.
 */
function makeFixture(): Fixture {
  const base = toPosix(mkdtempSync(join(tmpdir(), 'dsh-e2e-cleanup-')))
  const scratch = `${base}/scratch`
  const probe = `${base}/probe`
  const src = `${base}/src`
  mkdirSync(scratch)
  mkdirSync(probe)
  mkdirSync(src)

  writeFileSync(`${src}/leaf.cjs`, [
    'const fs = require(\'node:fs\')',
    'fs.writeFileSync(process.argv[2], String(process.pid))',
    'setInterval(() => {}, 1000)',
  ].join('\n'))
  writeFileSync(`${src}/mid.cjs`, [
    'const { spawn } = require(\'node:child_process\')',
    'const { existsSync, writeFileSync } = require(\'node:fs\')',
    'const { join } = require(\'node:path\')',
    'const [leafPidFile, midPidFile, readyFile] = process.argv.slice(2)',
    'const child = spawn(process.execPath, [join(__dirname, \'leaf.cjs\'), leafPidFile], { stdio: \'ignore\', windowsHide: true })',
    'writeFileSync(midPidFile, String(process.pid))',
    'const timer = setInterval(() => {',
    '  if (existsSync(leafPidFile)) {',
    '    clearInterval(timer)',
    '    writeFileSync(readyFile, String(child.pid ?? \'\'))',
    '  }',
    '}, 25)',
    'setInterval(() => {}, 1000)',
  ].join('\n'))
  writeFileSync(`${src}/wrapper.sh`, [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '"$NODE_EXE" mid.cjs "$PROBE_DIR/leaf.pid" "$PROBE_DIR/mid.pid" "$PROBE_DIR/ready"',
  ].join('\n'))
  writeFileSync(`${src}/harness.sh`, [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'E2E_TAG=e2e-cleanup-spec',
    'source "$ROOT/scripts/e2e-common.sh"',
    'SCRATCH="$HARNESS_SCRATCH"',
    'SERVER_PID=""',
    'TMP_DIR=""',
    'PORT=0',
    'DSH_CMD="bash wrapper.sh"',
    'e2e_install_cleanup_traps',
    'e2e_start_dsh_web "$HARNESS_SCRATCH/web.log"',
    'for _ in $(seq 1 100); do',
    '  [ -f "$PROBE_DIR/ready" ] && break',
    '  kill -0 "$SERVER_PID" 2>/dev/null || { echo "wrapper exited before ready" >&2; exit 3; }',
    '  sleep 0.1',
    'done',
    '[ -f "$PROBE_DIR/ready" ] || { echo "process tree did not become ready" >&2; exit 4; }',
    'if e2e_is_windows_msys; then',
    '  printf "%s\\n" "$(e2e_winpid "$SERVER_PID")" > "$PROBE_DIR/root.pid"',
    'else',
    '  printf "%s\\n" "$SERVER_PID" > "$PROBE_DIR/root.pid"',
    'fi',
    'if [ "${HARNESS_MODE:-exit}" = "wait" ]; then',
    '  wait "$SERVER_PID"',
    'else',
    '  exit "${HARNESS_EXIT:-0}"',
    'fi',
  ].join('\n'))

  const fixture: Fixture = {
    base,
    scratch,
    probe,
    src,
    harness: `${src}/harness.sh`,
    leafPid: `${probe}/leaf.pid`,
    midPid: `${probe}/mid.pid`,
    rootPid: `${probe}/root.pid`,
    ready: `${probe}/ready`,
  }
  fixtures.push(fixture)
  return fixture
}

function envFor(fixture: Fixture, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ROOT: root,
    HARNESS_SCRATCH: fixture.scratch,
    PROBE_DIR: fixture.probe,
    NODE_EXE: toPosix(process.execPath),
    ...extra,
  }
}

function pidFrom(file: string): number {
  return Number(readFileSync(file, 'utf8').trim())
}

function readProcessIds(fixture: Fixture): { root: number, mid: number, leaf: number } {
  return {
    root: pidFrom(fixture.rootPid),
    mid: pidFrom(fixture.midPid),
    leaf: pidFrom(fixture.leafPid),
  }
}

describe('e2e process-tree cleanup', () => {
  it('e2e-context.sh reuses the shared launcher and cleanup traps', () => {
    const context = script('e2e-context.sh')
    expect(context).toContain('e2e_start_dsh_web "$web_log"')
    expect(context).not.toMatch(/\$DSH_CMD\s+web\b/)
    for (const file of ['e2e-mount.sh', 'e2e-aggregate-mount.sh', 'e2e-context.sh']) {
      expect(script(file), file).toContain('e2e_install_cleanup_traps')
    }
  })

  it.skipIf(!hasBash).each(['e2e-mount.sh', 'e2e-aggregate-mount.sh', 'e2e-context.sh'])('%s parses cleanly', (file) => {
    const result = spawnSync('bash', [
      '-n',
      join(root, 'scripts', file),
    ], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })
})

describe.skipIf(!hasBash)('e2e cleanup terminates the whole process tree', () => {
  it.each([0, 7])('ends the wrapper descendants and removes scratch when the lane exits %i', async (code) => {
    const fixture = makeFixture()
    const result = spawnSync('bash', [fixture.harness], {
      cwd: fixture.src,
      encoding: 'utf8',
      timeout: 20_000,
      env: envFor(fixture, {
        HARNESS_EXIT: String(code),
      }),
      windowsHide: true,
    })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(code)
    const pids = readProcessIds(fixture)
    expect(pids.root).toBeGreaterThan(0)
    expect(new Set([pids.root, pids.mid, pids.leaf]).size).toBe(3)
    await waitFor(() => [pids.root, pids.mid, pids.leaf].every(pid => !isAlive(pid)), 'the wrapper tree to be gone')
    expect(existsSync(fixture.scratch)).toBe(false)
  })

  it.skipIf(isWindows)('runs the same cleanup when interrupted by SIGINT', async () => {
    const fixture = makeFixture()
    const child = spawn('bash', [fixture.harness], {
      cwd: fixture.src,
      env: envFor(fixture, { HARNESS_MODE: 'wait' }),
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    child.stderr?.on('data', (chunk) => { stderr += String(chunk) })
    const exited = new Promise<number | null>((resolve) => {
      child.once('exit', code => resolve(code))
    })
    try {
      await waitFor(() => existsSync(fixture.rootPid) && existsSync(fixture.leafPid) && existsSync(fixture.midPid), 'the wrapper tree')
      const pids = readProcessIds(fixture)
      child.kill('SIGINT')
      expect(await exited).toBe(130)
      expect(stderr).toBe('')
      await waitFor(() => [pids.root, pids.mid, pids.leaf].every(pid => !isAlive(pid)), 'the wrapper tree to be gone')
      expect(existsSync(fixture.scratch)).toBe(false)
    }
    finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL')
    }
  })
})

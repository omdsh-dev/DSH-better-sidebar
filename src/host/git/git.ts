import type { GitCommitInfo, GitRepository, GitRepositoryHead } from '../../shared/git-types.ts'
import type { NativeGitLineCounts, NativeGitStatus } from '../native.ts'
import { spawn } from 'node:child_process'
/**
 * Git operations for the sidebar source-control panel. Everything goes
 * through the system `git` binary spawned per request (no library, no state),
 * with porcelain-parseable output formats (`-z` NUL framing, unit separators)
 * so parsing never depends on locale or color config. All commands run with
 * `-C <cwd>` on the session's working directory and `--no-pager` /
 * `-c color.ui=false` / `-c core.quotePath=false` so output stays
 * machine-readable and paths stay literal (git's default C-quotes a non-ASCII
 * path, which every diff surface would render as the file name).
 *
 * Commits use the user's git global identity untouched (never sets
 * user.name/user.email).
 */
import { readdir, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { getNativeAddon } from '../native.ts'
import { resolveMsysDrivePath } from '../session-path.ts'

export type { GitCommitInfo, GitRepository, GitRepositoryHead }

/** A parsed porcelain status entry (v1 XY convention). */
export interface GitStatusEntry {
  path: string
  /** Two-letter index/worktree status (X Y), e.g. 'M ', ' M', 'A ', '??'. */
  xy: string
  /**
   * How many lines the INDEX side gained and lost (`git diff --cached`, index
   *  against HEAD). Absent when git has no numstat row for the path on that
   *  side — an untracked file has none — so "no counts" is never rendered as a
   *  fabricated `0`.
   */
  staged?: GitLineCounts
  /**
   * How many lines the WORKTREE side gained and lost (`git diff`, worktree
   *  against the index). Absent for the same reason as {@link staged}.
   *
   *  The two sides are kept APART, never added up: a path can hold a change on
   *  each side ('MM'), and the change panel renders such a path once per band
   *  with that band's own reading. Summing the two readings would double-count
   *  every line both diffs see — e.g. stage a line and keep editing the same
   *  region, and `1 + 1` lines would be reported as a 2-line change on BOTH
   *  the staged row and the unstaged one.
   */
  unstaged?: GitLineCounts
}

/**
 * One path's line-count summary from `git diff --numstat`. A binary change is
 *  its own variant because git reports `-`/`-` for it: there ARE no counts, and
 *  saying `+0 −0` would invent a number.
 */
export type GitLineCounts = { additions: number, deletions: number } | { binary: true }

/** The source-control panel snapshot. */
export interface GitStatusResult {
  isRepo: boolean
  /** Absent when HEAD is detached; unborn branches keep their real name. */
  branch?: string
  /** Native tracking ref (e.g. origin/main); never inferred from a remote. */
  upstream?: string
  /** Present only when Git can compare HEAD with the tracking ref. */
  ahead?: number
  behind?: number
  detached?: boolean
  operation?: 'merge' | 'rebase'
  entries: GitStatusEntry[]
  /**
   * True when the working tree had more rows than `GIT_STATUS_LIMIT`; the
   *  panel shows a truncation notice instead of freezing on a huge untracked
   *  set (issue #369).
   */
  truncated?: boolean
  /** Selected repository root, or the discovered roots when the cwd is a container. */
  root?: string
  repositories?: string[]
}

/** One linked checkout returned by `git worktree list --porcelain`. */
export interface GitWorktree {
  /** Absolute checkout root. */
  path: string
  /** Branch name without `refs/heads/`, or `HEAD` when detached. */
  branch: string
  /** Whether this checkout contains the session cwd. */
  current: boolean
  /** Number of staged + unstaged status rows (a file changed on both sides counts once). */
  changes: number
}

/** One `git log` row. */
export interface GitLogEntry {
  /** Short hash (7+ chars, display). */
  hash: string
  /** Full 40-char hash (advanced operations: revert / cherry-pick). */
  hashFull: string
  /** Full parent hashes in Git's order; root commits have none. */
  parents: string[]
  subject: string
  author: string
  /** ISO 8601 author date (`%ai`), e.g. `2024-01-01 10:00:00 +0800`. */
  date: string
  /** Ref decorations (`%D` with --decorate=short), e.g. `HEAD -> main, origin/main`; '' when none. */
  refs: string
}

/**
 * Parse the NUL-framed record behind {@link commitInfo}: `%H\0%P\0%an\0%ai\0%s\0%D\0%B`.
 * The message is the LAST field and holds newlines, but never a NUL, so the
 * tail joins back losslessly (a message that somehow carried one still round
 * trips instead of being truncated at it).
 */
export function parseCommitInfo(raw: string): GitCommitInfo {
  const fields = raw.replace(/\r?\n$/, '').split('\u0000')
  const [hashFull = '', parents = '', author = '', date = '', subject = '', decoration = ''] = fields
  return {
    hash: hashFull.slice(0, 7),
    hashFull,
    parents: parents === ''
      ? []
      : parents.split(' '),
    subject,
    author,
    date,
    refs: decorationNames(decoration),
    message: fields.slice(6).join('\u0000'),
  }
}

/**
 * Turn `%D`'s single string into the graph's ref list: `HEAD -> main` is TWO
 * names (the commit IS head, and it is main), while `origin/HEAD -> origin/main`
 * contributes both of its own spellings. Every other entry is already one name.
 */
export function decorationNames(decoration: string): string[] {
  const names: string[] = []
  for (const entry of decoration.split(', ')) {
    const name = entry.trim()
    if (name === '')
      continue
    const arrow = name.indexOf(' -> ')
    if (arrow === -1) {
      names.push(name)
      continue
    }
    names.push(name.slice(0, arrow), name.slice(arrow + 4))
  }
  return names
}

/** One git failure (stderr text as the message). */
export class GitCommandError extends Error {
  constructor(
    message: string,
    readonly code = 'git-error',
    readonly command: string,
  ) {
    super(message)
  }
}

/** Parse porcelain v1 -z output into entries (rename/copy pairs collapse to one row). */
export function parsePorcelainZ(output: string): GitStatusEntry[] {
  const tokens = output.split('\0')
  const entries: GitStatusEntry[] = []
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]!
    index += 1
    if (token === '')
      continue
    const xy = token.slice(0, 2)
    const rest = token.slice(3)
    entries.push({ path: rest, xy })
    // Rename/copy entries carry the ORIGIN path as the next NUL field; the
    // new path (the file as it exists now) is the display path.
    if ((xy[0] === 'R' || xy[0] === 'C') && tokens[index] !== undefined && tokens[index] !== '') {
      index += 1
    }
  }
  return entries
}

/**
 * Native branch metadata and rows from `git status --porcelain=v2 --branch -z`.
 * Fixed metadata fields are split off; path spaces/newlines remain literal.
 */
/**
 * One field of a `status --porcelain=v2 -z` read: a `# …` metadata line, or
 *  one file record (a rename/copy record carries its origin as the NEXT field).
 */
type PorcelainV2Token
  = | { kind: 'meta', line: string }
    | { kind: 'record', xy: string, path: string, origin?: string }

/**
 * Walk a `status --porcelain=v2 -z` read into its tokens. The fixed-width
 * records are counted, never split by name — a path may contain spaces, so the
 * path is everything after the Nth field. A torn tail (the row cap kills the
 * child mid-record) yields no token; the walk never throws on it.
 */
function porcelainV2Tokens(output: string): PorcelainV2Token[] {
  const tokens: PorcelainV2Token[] = []
  const fields = output.split('\0')
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index]!
    if (field === '')
      continue
    if (field.startsWith('# ')) {
      tokens.push({ kind: 'meta', line: field })
      continue
    }
    if (field.startsWith('? ')) {
      tokens.push({
        kind: 'record',
        xy: '??',
        path: field.slice(2),
      })
      continue
    }
    if (!field.startsWith('1 ') && !field.startsWith('2 ') && !field.startsWith('u '))
      continue
    // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>              → 8 fixed fields
    // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>   → 9, origin next
    // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>    → 10
    const fixed = field.startsWith('u ')
      ? 10
      : field.startsWith('2 ')
        ? 9
        : 8
    const path = field.split(' ').slice(fixed).join(' ')
    if (path === '')
      continue
    // v2 uses '.' for the clean side; existing callers consume v1 spaces.
    const token: PorcelainV2Token = {
      kind: 'record',
      xy: field.slice(2, 4).replaceAll('.', ' '),
      path,
    }
    if (field.startsWith('2 ')) {
      const origin = fields[index + 1]
      index += 1
      if (origin !== undefined && origin !== '')
        token.origin = origin
    }
    tokens.push(token)
  }
  return tokens
}

/**
 * Parse a `status --porcelain=v2 --branch -z` read. The metadata lines carry
 * the branch identity, its tracking ref and the ahead/behind counts; the file
 * records reuse the v1 XY convention (v2's `.` clean side folded to a space).
 */
export function parseStatusPorcelainV2Z(output: string): GitStatusResult {
  const result: GitStatusResult = { isRepo: true, entries: [] }
  for (const token of porcelainV2Tokens(output)) {
    if (token.kind === 'record') {
      result.entries.push({ xy: token.xy, path: token.path })
      continue
    }
    const line = token.line
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length)
      result.detached = head === '(detached)'
      if (!result.detached)
        result.branch = head
    }
    else if (line.startsWith('# branch.upstream ')) {
      result.upstream = line.slice('# branch.upstream '.length)
    }
    else if (line.startsWith('# branch.ab ')) {
      const counts = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line)
      if (counts !== null) {
        result.ahead = Number(counts[1])
        result.behind = Number(counts[2])
      }
    }
  }
  return result
}

/**
 * Resolve one `--numstat` path field to the path the file has NOW: the plain
 * (`old => new`) and brace (`src/{a => b}/x.ts`) rename notations both fold
 * into the new name, and anything else passes through verbatim.
 *
 * Only the LINE-framed output needs this: in `-z` framing git writes the two
 * names as separate NUL fields, so a path is never folded into rename notation
 * there — a file literally named `a => b.txt` keeps its own name.
 */
function resolveNumstatPath(path: string): string {
  const arrow = path.indexOf(' => ')
  if (arrow === -1)
    return path
  const open = path.indexOf('{')
  if (open !== -1 && open < arrow) {
    const close = path.indexOf('}', arrow + 4)
    if (close !== -1)
      return `${path.slice(0, open)}${path.slice(arrow + 4, close)}${path.slice(close + 1)}`
  }
  return path.slice(arrow + 4)
}

/**
 * Parse one `git diff --numstat` answer into a path → line-counts map. Both
 * framings are accepted: the production `-z` one (records NUL-framed, so paths
 * with newlines or quotes stay lossless) and the plain line-framed one.
 *
 * Three record shapes exist:
 *  - `2\t0\tpath` — an ordinary change,
 *  - `-\t-\tpath` — a binary change: no counts exist, so it maps to the binary
 *    variant rather than to `0 0`,
 *  - renames — the path field is the pair `old => new` (or the brace form
 *    `src/{a => b}/x.ts`) in line framing, and two NUL-framed fields (origin
 *    first) in `-z` framing.
 *
 * A rename is attributed to the NEW path: that is the file as it exists now,
 * and the exact path `git status --porcelain` reports for the same change, so
 * the counts land on the row the panel renders.
 */
export function parseNumstat(output: string): Map<string, GitLineCounts> {
  const counts = new Map<string, GitLineCounts>()
  const framed = output.includes('\0')
  const records = output.split(framed ? '\0' : '\n')
  let index = 0
  while (index < records.length) {
    const record = records[index]!
    index += 1
    if (record === '')
      continue
    const addedEnd = record.indexOf('\t')
    const deletedEnd = addedEnd === -1
      ? -1
      : record.indexOf('\t', addedEnd + 1)
    // Not a numstat record (a stray line, or a truncated answer).
    if (deletedEnd === -1)
      continue
    const added = record.slice(0, addedEnd)
    const deleted = record.slice(addedEnd + 1, deletedEnd)
    let path = record.slice(deletedEnd + 1)
    if (framed && path === '') {
      // A rename: the origin and the new name are the next two NUL fields.
      const renamed = records[index + 1]
      index += 2
      if (renamed === undefined)
        continue
      path = renamed
    }
    else if (!framed) {
      path = resolveNumstatPath(path)
    }
    if (path === '')
      continue
    if (added === '-' || deleted === '-') {
      counts.set(path, { binary: true })
      continue
    }
    const additions = Number(added)
    const deletions = Number(deleted)
    if (!Number.isFinite(additions) || !Number.isFinite(deletions))
      continue
    counts.set(path, { additions, deletions })
  }
  return counts
}

/**
 * One raw porcelain worktree record. Prunable checkouts are retained by
 * Git's administrative metadata after their directory disappears and must not
 * become selectable command targets. Locked checkouts remain usable.
 */
export interface GitWorktreeRecord {
  path: string
  branch: string
  locked: boolean
  prunable: boolean
}

/**
 * Parse `git worktree list --porcelain` records. Production requests use
 * `-z` so even newlines and non-ASCII bytes in checkout paths stay lossless;
 * newline framing remains accepted for small fixtures and older Git output.
 */
export function parseWorktreeList(output: string): GitWorktreeRecord[] {
  const rows: GitWorktreeRecord[] = []
  let path: string | undefined
  let branch = 'HEAD'
  let locked = false
  let prunable = false
  const flush = (): void => {
    if (path !== undefined)
      rows.push({ path, branch, locked, prunable })
    path = undefined
    branch = 'HEAD'
    locked = false
    prunable = false
  }
  const sep = output.includes('\0')
    ? '\0'
    : '\n'
  const framed = output.endsWith(sep)
    ? output
    : `${output}${sep}`
  for (const line of framed.split(sep)) {
    if (line === '') {
      flush()
    }
    else if (line.startsWith('worktree ')) {
      path = line.slice('worktree '.length)
    }
    else if (line.startsWith('branch refs/heads/')) {
      branch = line.slice('branch refs/heads/'.length)
    }
    else if (line === 'locked' || line.startsWith('locked ')) {
      locked = true
    }
    else if (line === 'prunable' || line.startsWith('prunable ')) {
      prunable = true
    }
  }
  return rows
}

/** Parse `git log --pretty=format:%h%x1f%s%x1f%an%x1f%ai%x1f%H%x1f%D%x1f%P` rows. */
export function parseLogLines(output: string): GitLogEntry[] {
  const rows: GitLogEntry[] = []
  for (const line of output.split('\n')) {
    if (line === '')
      continue
    const [hash, subject, author, date, hashFull, refs, parents] = line.split('\x1F')
    if (hash === undefined || subject === undefined)
      continue
    rows.push({
      hash,
      subject,
      author: author ?? '',
      date: date ?? '',
      hashFull: hashFull ?? hash,
      refs: refs ?? '',
      parents: parents?.split(' ').filter(Boolean) ?? [],
    })
  }
  return rows
}

/**
 * git's CVE-2022-24765 guard (git ≥ 2.35.2) refuses to read a repository whose
 * owner differs from the running user — the shape behind issue #690 is a
 * root-run DSH over a site directory owned by `www`, where changing the owner
 * is not an option. The refusal is per command and self-describing: git names
 * the directory it refused, which is exactly what `safe.directory` takes.
 * Answering it with `-c safe.directory=<dir>` therefore stays narrow — no
 * config file is written, `*` is never used, and the next command faces the
 * guard again.
 */
const DUBIOUS_OWNERSHIP = /dubious ownership/i
/**
 * The directory named by the refusal (`fatal: detected dubious ownership in
 *  repository at '/srv/site'`).
 */
const REFUSED_REPOSITORY = /detected dubious ownership in repository at '([^']*)'/

/**
 * The repository path a dubious-ownership refusal names, or undefined when
 *  the message carries no path (an older or reworded git) — the caller then
 *  falls back to the cwd it already ran in.
 */
export function refusedRepository(message: string): string | undefined {
  const path = REFUSED_REPOSITORY.exec(message)?.[1]
  return path === undefined || path === ''
    ? undefined
    : path
}

/**
 * Child environment for every git call. `GIT_OPTIONAL_LOCKS=0` keeps the
 *  read-only panel from taking write locks; `LC_ALL=C` keeps stdout AND stderr
 *  stable, which is what makes the refused path above parseable.
 */
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } as const

/**
 * Hard ceiling on one git command's stdout. A runaway command — a whole-repo
 * `diff` with no pathspec (the shape a repository with an unignored nested
 * `node_modules` produced: 59 631 entries / 9.24 MB), a `show` of a generated
 * file — must not be accumulated into an unbounded JS string. Exceeding it
 * kills the child and rejects with the ordinary {@link GitCommandError} shape;
 * callers that treat a git failure as "no answer" (the numstat sides, blame)
 * keep their existing fallback.
 */
const GIT_OUTPUT_MAX_BYTES = 8 * 1024 * 1024

/** Per-command knobs of {@link runGit}. */
export interface RunGitOptions {
  /** Stdout ceiling in bytes; exceeding it kills the child and rejects. */
  maxBytes?: number
  /**
   * Number of NUL-framed fields after which the child is killed and the output
   * produced SO FAR resolves — the caller's row cap made real during
   * production instead of after parsing. One field is one row, but a
   * rename/copy record costs TWO (its new name and its origin), so a caller
   * that must never cut a row off early passes twice its row cap; a torn tail
   * is fine, {@link parsePorcelainZ} already tolerates one.
   */
  maxNulFields?: number
}

/**
 * `\\wsl.localhost\<distro>\<path>` — the cwd of a WSL workspace session as
 * the Windows host sees it. The legacy `\\wsl$\<distro>\…` share and the
 * forward-slash spelling (`//wsl.localhost/…`, which a POSIX-ish caller
 * hands over) both name the same tree, so all three are accepted.
 *
 * Captures, in order: the share exactly as spelled (`wsl.localhost` or `wsl$`
 * — {@link wslRootSpelling} has to give a path back on the SAME share), the
 * distribution, and the distribution-side path.
 */
const WSL_UNC_ROOT = /^[/\\]{2}(wsl(?:\.localhost|\$))[/\\]([^/\\]+)(?:[/\\](.*))?$/i

/** Where one git command must run when the cwd lives in a distribution. */
export interface WslLaunch {
  /** The distribution to enter — the share's first segment. */
  distro: string
  /** The cwd as the distribution sees it, `/`-separated. */
  path: string
}

/**
 * The distribution-side launch a UNC workspace cwd calls for, or undefined
 * when the cwd is an ordinary Windows path.
 *
 * The git binary named on the Windows PATH is a Windows build, and running it
 * against a `\\wsl.localhost` tree goes through the 9P file server one `stat`
 * per worktree file: measured on a 3 102-file repository, `status` alone did
 * not finish in 180 s, while the SAME argv inside the distribution answered in
 * 0.47 s. Every command that walks the worktree (`status`, `diff --numstat`)
 * therefore timed out, the panel retried, and the retries piled up as orphaned
 * `git.exe` processes. Entering the distribution to run its own git removes
 * the file server from the path entirely.
 */
export function wslLaunch(cwd: string): WslLaunch | undefined {
  const match = WSL_UNC_ROOT.exec(cwd)
  if (match === null)
    return undefined
  const distro = match[2]
  if (distro === undefined || distro === '')
    return undefined
  const rest = (match[3] ?? '').replace(/[/\\]+$/, '')
  return {
    distro,
    path: rest === ''
      ? '/'
      : `/${rest.replace(/[\\/]+/g, '/')}`,
  }
}

/**
 * The UNC spelling of a repository root git reported from INSIDE a
 * distribution, or `reported` untouched when `cwd` is not a WSL workspace.
 *
 * `rev-parse --show-toplevel` runs in the distribution (see
 * {@link wslLaunch}) and therefore answers with a POSIX path — `/home/me/repo`
 * for a `\\wsl.localhost\Ubuntu\home\me\repo` cwd. That string is not a path
 * this host can hand back to git: {@link wslLaunch} recognises only the UNC
 * spelling, so every later command on the reported root silently fell through
 * to the Windows git and died with `cannot change to '/home/me/repo'` — the
 * whole Git panel read as "failed to load" (issue #1189). Re-spelling the root
 * through the cwd it was discovered from keeps every command inside the
 * distribution.
 */
export function wslRootSpelling(cwd: string, reported: string): string {
  const match = WSL_UNC_ROOT.exec(cwd)
  if (match === null)
    return reported
  const share = match[1]
  const distro = match[2]
  if (share === undefined || distro === undefined || distro === '')
    return reported
  // Already a host-side path (a caller resolved a linked checkout, or git
  // answered with the UNC spelling itself): prefixing again would double it.
  if (WSL_UNC_ROOT.test(reported))
    return reported
  const rest = reported.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  return rest === ''
    ? `\\\\${share}\\${distro}`
    : `\\\\${share}\\${distro}\\${rest.replace(/\//g, '\\')}`
}

/**
 * Decode a path field from Git. Relative fields retain their command-specific base.
 * Pass the launch cwd when the runner can execute inside WSL.
 */
export function gitPathToHost(reported: string, launchCwd?: string): string {
  if (!reported.startsWith('/') || reported.startsWith('//'))
    return reported
  const projected = launchCwd === undefined
    ? reported
    : wslRootSpelling(launchCwd, reported)
  if (projected !== reported)
    return projected
  const native = resolveMsysDrivePath(reported)
  // Match the drive-path spelling Git for Windows and repo discovery use.
  return native === reported
    ? reported
    : native.replaceAll('\\', '/')
}

/** Count the NUL bytes of one stdout chunk (the `-z` field separator). */
function countNulFields(chunk: Buffer): number {
  let count = 0
  for (let at = chunk.indexOf(0); at !== -1; at = chunk.indexOf(0, at + 1)) count += 1
  return count
}

/**
 * One spawn. `safe` directories ride in as per-invocation `safe.directory`
 *  overrides (empty on the first attempt, so a healthy repository sees the
 *  exact same argv it always did).
 */
function spawnGit(
  cwd: string,
  args: string[],
  timeoutMs: number,
  safe: readonly string[],
  options: RunGitOptions = {},
): Promise<string> {
  const full = [
    '-C',
    cwd,
    '--no-pager',
    '-c',
    'color.ui=false',
    // `core.quotePath=false`: emit paths verbatim instead of C-quoting them
    // (git's default turns a CJK/space path into an octal-escaped, quoted
    // string, and every diff surface renders that string as the file name).
    // The `-z`-framed porcelain callers are unaffected: git never quotes
    // NUL-framed output.
    '-c',
    'core.quotePath=false',
    ...safe.flatMap(dir => ['-c', `safe.directory=${dir}`]),
    ...args,
  ]
  const maxBytes = options.maxBytes ?? GIT_OUTPUT_MAX_BYTES
  const maxNulFields = options.maxNulFields
  const launch = wslLaunch(cwd)
  return new Promise<string>((resolvePromise, reject) => {
    const child = launch === undefined
      ? spawn('git', full, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: {
            ...process.env,
            ...GIT_ENV,
          },
        })
      : spawn('wsl.exe', [
          '-d',
          launch.distro,
          '--cd',
          launch.path,
          '-e',
          'git',
          ...full.slice(2),
        ], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          // `wsl.exe` does not forward the caller's environment: only the names
          // listed in WSLENV cross the boundary, and `LC_ALL`/`GIT_OPTIONAL_LOCKS`
          // are load-bearing here (a C locale keeps a refused path parseable, and
          // the read-only panel must not take write locks).
          env: {
            ...process.env,
            ...GIT_ENV,
            WSLENV: 'LC_ALL:GIT_OPTIONAL_LOCKS',
          },
        })
    let stdout = ''
    let outBytes = 0
    let outFields = 0
    let stderr = ''
    let errBytes = 0
    // Set when the caller's row cap stopped production: the partial answer is
    // then the answer, and the killed child's non-zero exit must not be
    // reported as a git failure of its own.
    let fieldCapped = false
    // Set when a byte cap refused the call: every later chunk is dropped, not
    // accumulated. Without the latch the killed child's pipe remainder (on
    // Windows the cmd shim's orphaned grandchild survives kill() and keeps
    // streaming) keeps growing the retained strings — first-hand: a
    // junction-forest workspace drove 'git status -uall' past the V8 string
    // limit and crashed the whole host with RangeError after the cap had
    // already rejected.
    let byteCapped = false
    // Kill the whole pipe, not just the wrapper: destroying the streams
    // EPIPE-terminates the orphaned grandchild that plain kill() leaves
    // feeding a dead accumulator on Windows.
    const killTree = (): void => {
      try { child.stdout.destroy() }
      catch { /* already closed */ }
      try { child.stderr.destroy() }
      catch { /* already closed */ }
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => {
      killTree()
      reject(new GitCommandError(`git ${args[0] ?? ''} timed out after ${timeoutMs}ms`, 'git-error', args.join(' ')))
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => {
      // The caller's row cap already decided the answer: ignore everything
      // that arrives afterwards. Without this guard the retained output kept
      // growing by whatever the killed child had already buffered into the
      // pipe, so "capped" was only a claim about the kill and not a bound on
      // what the caller receives (CI: a 125 KB answer plus a fast child made
      // the capped call return all 2,500 rows).
      if (fieldCapped || byteCapped)
        return
      stdout += chunk.toString('utf8')
      outBytes += chunk.length
      if (outBytes > maxBytes) {
        byteCapped = true
        killTree()
        reject(new GitCommandError(
          `git ${args[0] ?? ''} output exceeded ${maxBytes} bytes`,
          'git-error',
          args.join(' '),
        ))
        return
      }
      if (maxNulFields !== undefined) {
        outFields += countNulFields(chunk)
        if (outFields >= maxNulFields) {
          fieldCapped = true
          killTree()
        }
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (byteCapped)
        return
      stderr += chunk.toString('utf8')
      errBytes += chunk.length
      // stderr shares the byte budget: a command whose DIAGNOSTICS stream
      // past the cap is as able to kill the host via string length as one
      // whose answer does.
      if (errBytes > maxBytes) {
        byteCapped = true
        killTree()
        reject(new GitCommandError(
          `git ${args[0] ?? ''} stderr exceeded ${maxBytes} bytes`,
          'git-error',
          args.join(' '),
        ))
      }
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new GitCommandError(`cannot run git: ${error.message}`, 'git-error', args.join(' ')))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (fieldCapped || code === 0) {
        resolvePromise(stdout)
      }
      else {
        reject(new GitCommandError(stderr.trim() || `git exited with ${String(code)}`, 'git-error', args.join(' ')))
      }
    })
  })
}

/**
 * Run one git command; resolves with stdout, rejects with GitCommandError.
 *
 * A dubious-ownership refusal is retried ONCE with the refused repository
 * (plus the cwd, which is the answer when the message named no path) trusted
 * for that invocation only. Anything else — including a second refusal — is
 * reported as-is, so a repository git cannot be talked into reading still
 * surfaces its real error instead of a misleading "not a git repository".
 */
export function runGit(cwd: string, args: string[], timeoutMs = 30_000, options: RunGitOptions = {}): Promise<string> {
  return spawnGit(cwd, args, timeoutMs, [], options).catch((error: unknown) => {
    if (!(error instanceof GitCommandError) || !DUBIOUS_OWNERSHIP.test(error.message))
      throw error
    const refused = refusedRepository(error.message)
    const trust = refused === undefined || refused === cwd
      ? [cwd]
      : [refused, cwd]
    return spawnGit(cwd, args, timeoutMs, trust, options)
  })
}

/**
 * 路径是用户给的字面文件名：不加这个全局选项，git 会把 `a[1].txt` 里的
 *  `[1]` 当 pathspec 通配符，连 `a1.txt` 一起丢弃/暂存（改动不可恢复）。
 *  选项必须前置在子命令前才是 git 全局选项。
 */
function literalPathspec(path: string | readonly string[] | undefined): string[] {
  return path === undefined
    ? []
    : ['--literal-pathspecs']
}

/** One parsed `git blame --porcelain` row (the editor's hover blame). */
export interface GitBlameLine {
  /** 1-based line number in the file as it exists in the worktree. */
  line: number
  /**
   * The blamed commit (40 hex chars; all zeros for a line that is not
   *  committed yet — a worktree edit git cannot attribute to a commit).
   */
  hash: string
  author: string
  /**
   * Author time as ISO 8601 carrying the AUTHOR's UTC offset, so the value
   *  is stable regardless of the host machine's timezone.
   */
  date: string
  /** The commit's subject line (git's own placeholder for uncommitted rows). */
  summary: string
}

/** Format epoch seconds plus a `+HHMM`/`-HHMM` timezone as ISO 8601. */
function isoWithOffset(seconds: number, timezone: string): string {
  const zone = /^([+-])(\d{2})(\d{2})$/.exec(timezone)
  const offsetMinutes = zone === null
    ? 0
    : (zone[1] === '-'
        ? -1
        : 1) * (Number(zone[2]) * 60 + Number(zone[3]))
  const shifted = new Date((seconds + offsetMinutes * 60) * 1000)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
    + `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
  return zone === null
    ? `${stamp}Z`
    : `${stamp}${zone[1]}${zone[2]}:${zone[3]}`
}

/**
 * Parse `git blame --porcelain -L <a>,<b>` output into one row per blamed
 * line. Porcelain repeats only the `<hash> <orig> <final>` header for the
 * SECOND and later lines of the same commit (the author / committer / summary
 * block is emitted once per commit per run), so metadata is carried forward
 * per hash; every record ends with its `\t`-prefixed content line, which is
 * where the walk resumes. Unknown lines are skipped, never fatal.
 */
export function parseBlamePorcelain(output: string): GitBlameLine[] {
  const rows: GitBlameLine[] = []
  const seen = new Map<string, { author: string, date: string, summary: string }>()
  const lines = output.split('\n')
  let index = 0
  while (index < lines.length) {
    const header = /^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$/.exec(lines[index]!)
    if (header === null) {
      index += 1
      continue
    }
    const hash = header[1]!
    const line = Number(header[2])
    index += 1
    let author: string | undefined
    let date: string | undefined
    let summary: string | undefined
    while (index < lines.length && !lines[index]!.startsWith('\t')) {
      const text = lines[index]!
      index += 1
      if (text.startsWith('author ')) {
        author = text.slice('author '.length)
      }
      else if (text.startsWith('author-time ')) {
        const seconds = Number(text.slice('author-time '.length))
        const zone = /^author-tz (.+)$/.exec(lines[index] ?? '')
        if (Number.isFinite(seconds))
          date = isoWithOffset(seconds, zone?.[1] ?? '')
      }
      else if (text.startsWith('summary ')) {
        summary = text.slice('summary '.length)
      }
    }
    // The record's content line; the next header follows it.
    if (index < lines.length && lines[index]!.startsWith('\t'))
      index += 1
    const known = seen.get(hash)
    if (known === undefined) {
      const record = { author: author ?? '', date: date ?? '', summary: summary ?? '' }
      seen.set(hash, record)
      rows.push({ hash, line, ...record })
    }
    else {
      rows.push({ hash, line, ...known })
    }
  }
  return rows
}

/**
 * Blame one line range of a file (`git blame --porcelain -L <a>,<b>`).
 * Every failure mode — not a repository, an untracked file (`git blame`
 * exits non-zero: no such path in HEAD), a bad revision, a stalled mount
 * hitting the command timeout — resolves to an EMPTY result: the editor's
 * hover tooltip shows nothing and a missing answer can never break the
 * editing surface.
 */
export async function blame(
  cwd: string,
  path: string,
  startLine: number,
  endLine: number,
  selected?: string,
): Promise<GitBlameLine[]> {
  try {
    const root = await repoRoot(cwd, selected)
    const output = await runGit(root, [
      ...literalPathspec(path),
      'blame',
      '--porcelain',
      '-L',
      `${String(startLine)},${String(endLine)}`,
      '--',
      path,
    ])
    return parseBlamePorcelain(output)
  }
  catch {
    return []
  }
}

/**
 * Cap on child directories probed by the workspace-container fallback scan.
 *  A home-directory cwd can hold hundreds of visible folders (Library, iCloud
 *  mounts…); probing them all serially is what froze the panel in #369.
 */
const DISCOVERY_LIMIT = 200
/**
 * How many BFS levels the nested-repo discovery descends below cwd; repo
 *  roots up to depth DISCOVERY_MAX_DEPTH - 1 are detected (level d holds
 *  depth-(d-1) dirs, whose entries are read for `.git`). 4 is the minimum
 *  useful value. Cost stays bounded by the depth ≤ 3 directory count; the
 *  depth-4 frontier is collected but never expanded.
 */
const DISCOVERY_MAX_DEPTH = 4
/**
 * Per-probe and direct-discovery budget. `rev-parse` is millisecond-scale on
 *  a healthy checkout; a probe that needs longer is a stalled mount and is
 *  better abandoned than waited on.
 */
const DISCOVERY_TIMEOUT_MS = 5_000
/**
 * Discovery results are cheap to recompute but expensive to storm: the panel
 *  polls every 2s and each poll fans out into several git.* calls that all
 *  resolve the same roots. A short TTL keeps fan-out at one scan per cwd.
 */
const DISCOVERY_CACHE_TTL_MS = 60_000

const repoRootsCache = new Map<string, { roots: string[], expires: number }>()
const repoRootsInFlight = new Map<string, Promise<string[]>>()

/**
 * Whether the directory is inside a git work tree (exit-0 `git rev-parse`).
 *  Probe timeout is short: a cwd on a stalled mount must not hold the panel
 *  hostage for the full command budget (issue #369).
 */
export async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    const out = await runGit(cwd, ['rev-parse', '--is-inside-work-tree'], DISCOVERY_TIMEOUT_MS)
    return out.trim() === 'true'
  }
  catch {
    return false
  }
}

/** Initialize the current workspace after an explicit user action. */
export async function init(cwd: string): Promise<void> {
  if (!await isGitRepo(cwd))
    await runGit(cwd, ['init'])
  // A discovery begun before init may still publish its empty result.
  await repoRootsInFlight.get(cwd)?.catch(() => undefined)
  repoRootsCache.delete(cwd)
}

/** The repository top level containing `cwd` (`git rev-parse --show-toplevel`). */
async function directRepoRoot(cwd: string): Promise<string> {
  const out = await runGit(cwd, ['rev-parse', '--show-toplevel'], DISCOVERY_TIMEOUT_MS)
  return gitPathToHost(out.trim(), cwd)
}

/**
 * Discover the current repository plus child repositories nested up to
 *  DISCOVERY_MAX_DEPTH - 1 levels below cwd. Results are cached per cwd and
 *  concurrent callers share one in-flight scan, so opening the panel (three
 *  parallel git.* requests) costs a single discovery pass.
 */
export function repoRoots(cwd: string): Promise<string[]> {
  const cached = repoRootsCache.get(cwd)
  if (cached !== undefined && cached.expires > Date.now())
    return Promise.resolve(cached.roots)
  const pending = repoRootsInFlight.get(cwd)
  if (pending !== undefined)
    return pending
  const promise = discoverRepoRoots(cwd).then(
    (roots) => {
      repoRootsCache.set(cwd, { roots, expires: Date.now() + DISCOVERY_CACHE_TTL_MS })
      repoRootsInFlight.delete(cwd)
      return roots
    },
    (error: unknown) => {
      repoRootsInFlight.delete(cwd)
      throw error
    },
  )
  repoRootsInFlight.set(cwd, promise)
  return promise
}

/**
 * Breadth-first scan below `cwd`: one `readdir` per visited directory, no
 *  per-child git process (dirent `.git` presence — directory, worktree file
 *  or symlink form — decides). Keeps the serial `rev-parse`-per-child storm
 *  that froze the panel in #369 structurally impossible. The scan descends
 *  into repositories it finds, so repos embedded inside other repos (vendored
 *  checkouts that are not submodules) are discovered too.
 */
async function discoverRepoRoots(cwd: string): Promise<string[]> {
  if (wslLaunch(cwd) === undefined) {
    const addon = getNativeAddon()
    if (addon !== undefined) {
      try {
        const nativeRoots: unknown = await addon.discoverRepoRootsNative(cwd, DISCOVERY_MAX_DEPTH, DISCOVERY_LIMIT)
        if (isNativeStringArray(nativeRoots))
          return nativeRoots
      }
      catch {
        // Any native failure falls through to the Node walk below.
      }
    }
  }
  const roots: string[] = []
  try {
    roots.push(await directRepoRoot(cwd))
  }
  catch {
    // Current directory is not a Git repository root.
  }

  let level = [cwd]
  for (let depth = 1; depth <= DISCOVERY_MAX_DEPTH && level.length > 0; depth++) {
    const next: string[] = []
    for (const dir of level.slice(0, DISCOVERY_LIMIT)) {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      let hasGit = false
      const subdirs: string[] = []
      for (const entry of entries) {
        if (entry.name === '.git') {
          // Worktrees and submodules carry `.git` as a file (or symlink), not a directory.
          if (entry.isDirectory() || entry.isFile() || entry.isSymbolicLink())
            hasGit = true
        }
        else if (entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
          subdirs.push(entry.name)
        }
      }
      if (hasGit && dir !== cwd) {
        // Two normalizations, both about spelling the SAME checkout one way:
        // realpath resolves symlinks (macOS tmpdirs live under `/var`, a
        // symlink to `/private/var`) and Windows folds the separators to the
        // forward slashes `rev-parse --show-toplevel` reports — otherwise the
        // scanned root and the git-reported root look like two repositories.
        // Unresolvable names keep the joined path.
        const resolved = await realpath(dir).catch(() => dir)
        const root = process.platform === 'win32'
          ? resolved.replaceAll('\\', '/')
          : resolved
        if (!roots.some(existing => pathIdentity(existing) === pathIdentity(root)))
          roots.push(root)
      }
      for (const name of subdirs.sort((left, right) => left.localeCompare(right))) next.push(join(dir, name))
    }
    level = next
  }
  return roots
}

/** Resolve the selected repository, defaulting to the first discovered root. */
export async function repoRoot(cwd: string, selected?: string): Promise<string> {
  const roots = await repoRoots(cwd)
  if (roots.length === 0)
    throw new GitCommandError('not a git repository', 'not-repo', 'rev-parse')
  // Git for Windows may return forward-slash roots while callers pass
  // backslashes (or vice-versa); compare via the platform-aware identity.
  if (selected !== undefined) {
    const identity = pathIdentity(selected)
    const match = roots.find(root => pathIdentity(root) === identity)
    if (match !== undefined)
      return match
  }
  return roots[0]!
}

/** Symbolic HEAD's real branch, including an unborn branch; rejects when detached. */
export async function currentBranch(cwd: string): Promise<string> {
  const out = await runGit(cwd, [
    'symbolic-ref',
    '--quiet',
    '--short',
    'HEAD',
  ])
  return out.trim()
}

/**
 * Operation markers live in THIS checkout's Git directory (not the common
 * directory shared by linked worktrees). `git am` also uses rebase-apply, but
 * only a rebase creates its `rebasing` marker.
 */
async function currentOperation(cwd: string): Promise<GitStatusResult['operation']> {
  const gitDir = gitPathToHost((await runGit(cwd, ['rev-parse', '--absolute-git-dir'])).trim(), cwd)
  const names = await readdir(gitDir)
  if (names.includes('rebase-merge')
    || (names.includes('rebase-apply') && (await readdir(join(gitDir, 'rebase-apply')).catch((): string[] => [])).includes('rebasing'))) {
    return 'rebase'
  }
  return names.includes('MERGE_HEAD')
    ? 'merge'
    : undefined
}

/**
 * Upper bound on status rows shipped to the client. Beyond this the result
 *  is truncated (with `truncated: true`) so a pathological untracked set —
 *  e.g. the working tree discovered under a home-directory cwd — cannot
 *  freeze the browser main thread on JSON parse or list render (#369).
 */
const GIT_STATUS_LIMIT = 2_000

/**
 * NUL-field budget of the status read (the row cap enforced while git is
 * producing, not after parsing a megabyte of untracked paths). Porcelain
 * frames one field per row and TWO per rename/copy record, so the budget is
 * twice the row cap: at least `GIT_STATUS_LIMIT + 1` ROWS always fit, which is
 * what keeps the truncation flag honest for a rename-heavy tree, while a
 * 59k-entry untracked walk is still stopped after ~200 KB instead of 9 MB.
 */
const GIT_STATUS_MAX_FIELDS = (GIT_STATUS_LIMIT + 1) * 2

/**
 * Byte budget one numstat pathspec may carry (well under every platform's
 *  command-line cap, so a repository with thousands of tracked modifications
 *  falls back to the whole-repo diff instead of failing to spawn).
 */
const NUMSTAT_PATHSPEC_MAX_BYTES = 8_000

/**
 * The paths the two `--numstat` diffs of {@link status} actually have to look
 * at, read from the SAME `status --porcelain=v2 -z` output:
 *
 *  - every reported path EXCEPT untracked ones (`??`): a file absent from the
 *    index exists on neither diff side, so git can never print a numstat row
 *    for it — and in the pathological case (an unignored nested
 *    `node_modules`) those are 59k of the 59k paths, i.e. all of the argv;
 *  - the ORIGIN path of every rename/copy record (the next NUL field): a
 *    pathspec that keeps only the new name hides the pair from git's rename
 *    detection, and the counts silently degrade from `0 0` to a full-file add.
 *
 * `[]` means "no tracked change at all": both diffs are guaranteed empty and
 * the caller skips the two processes entirely. `undefined` means the set is
 * too large to spell out on a command line (Windows caps one at ~32k chars) —
 * the caller falls back to the unpathspec'd whole-repo diff, which is the old
 * behaviour, not a wrong answer.
 */
function numstatPathsof(porcelainZ: string): string[] | undefined {
  const paths: string[] = []
  let bytes = 0
  const add = (path: string): boolean => {
    if (path === '')
      return true
    bytes += Buffer.byteLength(path) + 1
    if (bytes > NUMSTAT_PATHSPEC_MAX_BYTES)
      return false
    paths.push(path)
    return true
  }
  for (const token of porcelainV2Tokens(porcelainZ)) {
    if (token.kind !== 'record' || token.xy === '??')
      continue
    if (!add(token.path))
      return undefined
    if (token.origin !== undefined && !add(token.origin))
      return undefined
  }
  return paths
}

/**
 * Working-tree status (untracked included). The read is
 * `status --porcelain=v2 --branch -z --untracked-files=all`: one command
 * answers the rows AND the branch identity (name, tracking ref, ahead/behind,
 * detached HEAD), while preserving repository discovery and explicit
 * repository selection for workspace roots. `--untracked-files=all` lists the
 * contents of new directories as individual entries.
 *
 * The per-path line counts (#131) ride this SAME read: one batch of three git
 * processes answers status and both numstat sides together, never one process
 * per file, and callers keep their existing refresh cadence. A numstat failure
 * costs only the counts (the rows fall back to their count-less rendering) —
 * the status answer itself must never fail because of it.
 *
 * The porcelain read now comes FIRST, because its paths become the pathspec of
 * both numstat diffs: the counts only ever ride rows the status read itself
 * reports, and limiting the diffs to those paths is what keeps an unignored
 * nested `node_modules` (59 631 entries / 9.24 MB of numstat) out of the two
 * whole-repo walks. 两条 numstat 也要字面 pathspec，理由见 literalPathspec()。
 *
 * Each side's reading lands on its own field of the entry
 * ({@link GitStatusEntry} documents why the two are never summed).
 */
function isNativeStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function isOptionalType(value: unknown, type: 'string' | 'number' | 'boolean'): boolean {
  if (value === undefined || value === null)
    return true
  if (type === 'string')
    return typeof value === 'string'
  if (type === 'number')
    return typeof value === 'number'
  return typeof value === 'boolean'
}

function isValidNativeLineCounts(value: unknown): boolean {
  if (value === undefined || value === null)
    return true
  if (typeof value !== 'object')
    return false
  const counts = value as Partial<NativeGitLineCounts>
  return typeof counts.binary === 'boolean'
    && typeof counts.additions === 'number'
    && typeof counts.deletions === 'number'
}

function isNativeGitStatus(value: unknown): value is NativeGitStatus {
  if (value === null || typeof value !== 'object')
    return false
  const status = value as Partial<NativeGitStatus>
  if (typeof status.truncated !== 'boolean' || !Array.isArray(status.entries))
    return false
  if (!isOptionalType(status.branch, 'string')
    || !isOptionalType(status.upstream, 'string')
    || !isOptionalType(status.ahead, 'number')
    || !isOptionalType(status.behind, 'number')
    || !isOptionalType(status.detached, 'boolean')
    || !isOptionalType(status.operation, 'string')) {
    return false
  }
  return status.entries.every((entry) => {
    if (entry === null || typeof entry !== 'object')
      return false
    const row = entry as Partial<NativeGitStatus['entries'][number]>
    return typeof row.path === 'string'
      && typeof row.xy === 'string'
      && isValidNativeLineCounts(row.staged)
      && isValidNativeLineCounts(row.unstaged)
  })
}

function unpackNativeLineCounts(counts: NativeGitLineCounts | undefined | null): GitLineCounts | undefined {
  if (counts === undefined || counts === null)
    return undefined
  return counts.binary
? { binary: true }
: { additions: counts.additions, deletions: counts.deletions }
}

export async function status(cwd: string, selected?: string): Promise<GitStatusResult> {
  const repositories = await repoRoots(cwd)
  if (repositories.length === 0)
    return { isRepo: false, entries: [], repositories: [] }
  const root = await repoRoot(cwd, selected)
  if (wslLaunch(root) === undefined) {
    const addon = getNativeAddon()
    if (addon !== undefined) {
      try {
        const nativeStatus: unknown = await addon.gitStatusNative(root, GIT_STATUS_LIMIT)
        if (isNativeGitStatus(nativeStatus)) {
          const operation = nativeStatus.operation === 'merge' || nativeStatus.operation === 'rebase'
            ? nativeStatus.operation
            : undefined
          const result: GitStatusResult = {
            isRepo: true,
            ...(typeof nativeStatus.branch === 'string'
? { branch: nativeStatus.branch }
: {}),
            ...(typeof nativeStatus.upstream === 'string'
? { upstream: nativeStatus.upstream }
: {}),
            ...(typeof nativeStatus.ahead === 'number'
? { ahead: nativeStatus.ahead }
: {}),
            ...(typeof nativeStatus.behind === 'number'
? { behind: nativeStatus.behind }
: {}),
            ...(typeof nativeStatus.detached === 'boolean'
? { detached: nativeStatus.detached }
: {}),
            operation,
            entries: nativeStatus.entries.map((entry): GitStatusEntry => {
              const staged = unpackNativeLineCounts(entry.staged)
              const unstaged = unpackNativeLineCounts(entry.unstaged)
              if (staged === undefined && unstaged === undefined) {
                return { path: entry.path, xy: entry.xy }
              }
              return {
                path: entry.path,
                xy: entry.xy,
                ...(staged !== undefined
? { staged }
: {}),
                ...(unstaged !== undefined
? { unstaged }
: {}),
              }
            }),
            truncated: nativeStatus.truncated,
            root,
            repositories,
          }
          return result
        }
      }
      catch {
        // Any native failure falls through to the Node status pipeline below.
      }
    }
  }
  const [operation, raw] = await Promise.all([
    currentOperation(root).catch(() => undefined),
    runGit(
      root,
      [
        'status',
        '--porcelain=v2',
        '--branch',
        '--ahead-behind',
        '-z',
        '--untracked-files=all',
      ],
      undefined,
      // The row cap is enforced while git is still producing, not after parsing
      // a megabyte of untracked paths: see {@link GIT_STATUS_MAX_FIELDS}.
      { maxNulFields: GIT_STATUS_MAX_FIELDS },
    ),
  ])
  const snapshot = parseStatusPorcelainV2Z(raw)
  const parsed = snapshot.entries
  const pathspec = numstatPathsof(raw)
  let unstagedNumstat = ''
  let stagedNumstat = ''
  // `undefined` = too many paths to spell out on one command line (fall back
  // to the whole-repo diff); `[]` = no tracked change at all, so both diffs are
  // known empty and neither process is spawned.
  if (pathspec === undefined || pathspec.length > 0) {
    const literal = literalPathspec(pathspec)
    const paths = pathspec === undefined
      ? []
      : ['--', ...pathspec]
    const [unstaged, staged] = await Promise.all([
      runGit(root, [
        ...literal,
        'diff',
        '--numstat',
        '-z',
        ...paths,
      ]).catch(() => ''),
      runGit(root, [
        ...literal,
        'diff',
        '--cached',
        '--numstat',
        '-z',
        ...paths,
      ]).catch(() => ''),
    ])
    unstagedNumstat = unstaged
    stagedNumstat = staged
  }
  const stagedCounts = parseNumstat(stagedNumstat)
  const unstagedCounts = parseNumstat(unstagedNumstat)
  const truncated = parsed.length > GIT_STATUS_LIMIT
  const bounded = truncated
    ? parsed.slice(0, GIT_STATUS_LIMIT)
    : parsed
  return {
    ...snapshot,
    operation,
    // Paths git has no numstat row for on either side (untracked files) keep
    // their entry untouched: the absence IS the information.
    entries: bounded.map((entry): GitStatusEntry => {
      const staged = stagedCounts.get(entry.path)
      const unstaged = unstagedCounts.get(entry.path)
      if (staged === undefined && unstaged === undefined)
        return entry
      return {
        ...entry,
        ...(staged !== undefined
          ? { staged }
          : {}),
        ...(unstaged !== undefined
          ? { unstaged }
          : {}),
      }
    }),
    truncated,
    root,
    repositories,
  }
}

/** How many repository summaries may run their Git probes at once. */
const REPOSITORY_SUMMARY_CONCURRENCY = 6

/**
 * The repository's checkout kind and its parent path, if any, mirroring
 *  VS Code's Git extension (`commonPath` -> worktree, `superProjectPath` ->
 *  submodule, otherwise a plain repository).
 */
async function repositoryLocation(root: string): Promise<{ kind: GitRepository['kind'], parentPath?: string }> {
  const raw = await runGit(root, [
    'rev-parse',
    '--git-dir',
    '--git-common-dir',
    '--show-superproject-working-tree',
  ], DISCOVERY_TIMEOUT_MS)
  // Normalize Git's own path output (MSYS drive paths / WSL trees) the
  // same way discovery does, so identity and parent matching stay in one
  // spelling on Windows and nested submodules keep their parent link.
  const [gitDir = '', commonDir = '', superProject = ''] = raw.split(/\r?\n/).map(line => gitPathToHost(line.trim(), root))
  if (gitDir !== '' && commonDir !== '' && pathIdentity(resolve(root, gitDir)) !== pathIdentity(resolve(root, commonDir))) {
    return {
      kind: 'worktree',
      parentPath: dirname(resolve(root, commonDir)),
    }
  }
  if (superProject !== '')
    return { kind: 'submodule', parentPath: superProject }
  return { kind: 'repository' }
}

/**
 * One repository's row facts: HEAD type/name, tracking state, remotes and
 *  its parent repository when that parent is also open in this workspace.
 */
async function repositorySummary(
  root: string,
  rootsByIdentity: ReadonlyMap<string, string>,
): Promise<GitRepository> {
  const [location, rawStatus, rawRemotes] = await Promise.all([
    repositoryLocation(root),
    runGit(root, [
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=no',
    ], DISCOVERY_TIMEOUT_MS),
    runGit(root, ['remote'], DISCOVERY_TIMEOUT_MS).catch(() => ''),
  ])
  const parsed = parseStatusPorcelainV2Z(rawStatus)
  let oid = ''
  for (const token of porcelainV2Tokens(rawStatus)) {
    if (token.kind === 'meta' && token.line.startsWith('# branch.oid ')) {
      oid = token.line.slice('# branch.oid '.length).trim()
      break
    }
  }
  let head: GitRepositoryHead | undefined
  if (parsed.branch !== undefined) {
    head = {
      type: 'branch',
      name: parsed.branch,
      hash: oid === '(initial)'
        ? ''
        : oid,
    }
  }
  else if (parsed.detached === true && oid !== '') {
    // VS Code labels a detached HEAD with an exact tag when one points at the
    // commit, otherwise with the 8-character commit hash.
    const tag = (await runGit(root, ['tag', '--points-at', 'HEAD'], DISCOVERY_TIMEOUT_MS).catch(() => ''))
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(line => line !== '')
    head = tag !== undefined
      ? { type: 'tag', name: tag, hash: oid }
      : {
          type: 'commit',
          name: oid.slice(0, 8),
          hash: oid,
        }
  }
  const parentRoot = location.parentPath === undefined
    ? undefined
    : rootsByIdentity.get(pathIdentity(location.parentPath))
  const name = basename(root.replace(/[\\/]+$/, '')) || root
  return {
    root,
    name,
    kind: location.kind,
    ...(parentRoot !== undefined && pathIdentity(parentRoot) !== pathIdentity(root)
      ? { parentRoot }
      : {}),
    ...(head !== undefined
      ? { head }
      : {}),
    ...(parsed.upstream !== undefined
      ? { upstream: parsed.upstream }
      : {}),
    ...(parsed.ahead !== undefined
      ? { ahead: parsed.ahead }
      : {}),
    ...(parsed.behind !== undefined
      ? { behind: parsed.behind }
      : {}),
    hasRemotes: rawRemotes.split(/\r?\n/).some(line => line.trim() !== ''),
  }
}

/**
 * Every discovered repository with the facts the Source Control Repositories
 * tree renders. Discovery order is preserved; a repository that vanished
 * between discovery and its probe is skipped instead of failing the tree.
 */
export async function repositories(cwd: string): Promise<GitRepository[]> {
  const roots = await repoRoots(cwd)
  if (roots.length === 0)
    return []
  const rootsByIdentity = new Map(roots.map(root => [
    pathIdentity(root),
    root,
  ]))
  const results: (GitRepository | undefined)[] = new Array(roots.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next
      next += 1
      if (index >= roots.length)
        return
      results[index] = await repositorySummary(roots[index]!, rootsByIdentity).catch(() => undefined)
    }
  }
  await Promise.all(Array.from(
    {
      length: Math.min(REPOSITORY_SUMMARY_CONCURRENCY, roots.length),
    },
    () => worker(),
  ))
  return results.filter((entry): entry is GitRepository => entry !== undefined)
}

/** Platform-aware identity used only for comparing absolute checkout roots. */
function pathIdentity(path: string): string {
  const absolute = resolve(path).replace(/[\\/]+$/, '')
  return process.platform === 'win32'
    ? absolute.toLowerCase()
    : absolute
}

/**
 * Whether the current Git binary supports NUL-framed `worktree list` output.
 * Git < 2.36 rejects `-z`; cache the capability after the first attempt so
 * the SCM panel's polling does not repeatedly spawn a command known to fail.
 */
let worktreeListSupportsZ: boolean | undefined

/**
 * Raw usable checkout records, shared by inventory and target validation.
 * Prunable records point at missing paths and are deliberately excluded from
 * both the selector and the command-target allowlist.
 */
async function listedWorktrees(cwd: string): Promise<GitWorktreeRecord[]> {
  let raw: string
  if (worktreeListSupportsZ === false) {
    raw = await runGit(cwd, ['worktree', 'list', '--porcelain'])
  }
  else {
    try {
      raw = await runGit(cwd, [
        'worktree',
        'list',
        '--porcelain',
        '-z',
      ])
      worktreeListSupportsZ = true
    }
    catch {
      worktreeListSupportsZ = false
      raw = await runGit(cwd, ['worktree', 'list', '--porcelain'])
    }
  }
  return parseWorktreeList(raw)
    .filter(entry => !entry.prunable)
    // Every path in this listing was printed by the git that ran in `cwd`, so a
    // linked checkout of a WSL workspace arrives POSIX-spelled exactly like the
    // main root does. Re-spell them HERE, the one place both the inventory and
    // the selector read from: a POSIX entry would neither match the current
    // root nor survive as a command target (issue #1189).
    .map(entry => ({
      ...entry,
      path: gitPathToHost(entry.path, cwd),
    }))
}

/**
 * How many entries `git status` reports for one checkout, as ONE cheap command.
 *
 * The inventory below used to call the full `status()`, which spawns four
 * processes — including the `--untracked-files=all` walk and two whole-repo
 * `--numstat` diffs — just to read `.entries.length`, per linked checkout, on a
 * 30 s poll. This asks the same question with a single process and without the
 * untracked walk. The number differs in exactly one way, deliberately: an
 * untracked DIRECTORY counts as one entry instead of as every file inside it,
 * which is what "this checkout has changes" should read as anyway (and the old
 * number was silently capped at `GIT_STATUS_LIMIT` regardless).
 */
async function countChanges(cwd: string): Promise<number> {
  const raw = await runGit(cwd, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=normal',
  ])
  return parsePorcelainZ(raw).length
}

/**
 * All linked checkouts of the repository containing `cwd`, enriched with a
 * live change count. The current checkout is first so a single-worktree repo
 * preserves the old UI ordering.
 */
export async function worktrees(cwd: string): Promise<GitWorktree[]> {
  if (!await isGitRepo(cwd))
    return []
  const currentRoot = await repoRoot(cwd)
  const listed = await listedWorktrees(cwd)
  const rows = await Promise.all(listed.map(async (entry): Promise<GitWorktree> => ({
    path: entry.path,
    branch: entry.branch,
    current: pathIdentity(entry.path) === pathIdentity(currentRoot),
    // One stale/permission-raced linked checkout must not hide the valid
    // current repository from the panel. Targeted operations still fail loud.
    changes: await countChanges(entry.path).catch(() => 0),
  })))
  return rows.sort((left, right) => Number(right.current) - Number(left.current))
}

/**
 * Resolve an optional client-selected linked checkout. A caller may never use
 * this seam to point Git operations at an unrelated repository: the target
 * must occur in the authoritative session repository's worktree list.
 */
export async function resolveWorktree(cwd: string, requested?: string): Promise<string> {
  if (requested === undefined || requested === '')
    return cwd
  const identity = pathIdentity(requested)
  const match = (await listedWorktrees(cwd)).find(entry => pathIdentity(entry.path) === identity)
  if (match === undefined) {
    throw new GitCommandError(`unknown linked worktree: ${requested}`, 'git-worktree', 'worktree list')
  }
  return match.path
}

/** Diff text of the worktree (unstaged) or the index (staged). */
export async function diff(cwd: string, path: string | undefined, staged: boolean, selected?: string): Promise<string> {
  const root = await repoRoot(cwd, selected)
  const args = [
    ...literalPathspec(path),
    'diff',
    '--no-ext-diff',
    '--no-color',
    '-U3',
  ]
  if (staged)
    args.push('--cached')
  if (path !== undefined)
    args.push('--', path)
  return runGit(root, args)
}

/**
 * Diff text of the worktree against HEAD — staged and unstaged changes in
 * ONE patch, which is what "uncommitted changes" means for the editor's
 * change gutter (the two-sided `diff()` above would each miss half of a file
 * that is partly staged). A repository whose HEAD is not born yet cannot
 * answer `diff HEAD`, so that one failure falls back to `diff --cached`
 * (index against the empty tree — the unborn-HEAD shape of the same
 * question). Untracked files never appear in either: the caller marks them
 * from the status store instead.
 */
export async function diffHead(cwd: string, path: string | undefined, selected?: string): Promise<string> {
  const root = await repoRoot(cwd, selected)
  const literal = literalPathspec(path)
  const tail = path !== undefined
    ? ['--', path]
    : []
  try {
    return await runGit(root, [
      ...literal,
      'diff',
      '--no-ext-diff',
      '--no-color',
      '-U3',
      'HEAD',
      ...tail,
    ])
  }
  catch {
    return runGit(root, [
      ...literal,
      'diff',
      '--no-ext-diff',
      '--no-color',
      '-U3',
      '--cached',
      ...tail,
    ])
  }
}

/** Stage paths (all when path is undefined). */
export async function stage(cwd: string, path: string | undefined, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), [
    ...literalPathspec(path),
    'add',
    '-A',
    ...(path !== undefined
      ? ['--', path]
      : []),
  ])
}

/** Unstage paths (all when path is undefined). */
export async function unstage(cwd: string, path: string | undefined, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), [
    ...literalPathspec(path),
    'reset',
    '-q',
    ...(path !== undefined
      ? ['--', path]
      : []),
  ])
}

/** Commit the staged changes with a message (global identity untouched). */
export async function commit(cwd: string, message: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), ['commit', '-m', message])
}

/** Branch names (current first). */
export async function branches(cwd: string, selected?: string): Promise<{ current: string, names: string[] }> {
  const root = await repoRoot(cwd, selected)
  const [current, raw] = await Promise.all([
    currentBranch(root).catch(() => ''),
    runGit(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']),
  ])
  const names = raw.split('\n').filter(line => line !== '')
  return {
    current,
    names: current !== '' && !names.includes(current)
      ? [current, ...names]
      : names,
  }
}

/**
 * Switch to an existing branch.
 *  `--end-of-options` precedes the operand: without it a caller-supplied
 *  branch beginning with `-` is parsed as an OPTION, so `-f` force-discarded
 *  the worktree changes and `--work-tree=…` redirected the checkout. Same
 *  guard as show / commitDiff / revert / cherryPick (4100e16).
 *
 *  The subcommand is `switch`, never `checkout`: checkout does not implement
 *  `--end-of-options` on older git (2.43.0 verified — both operands were
 *  rejected as pathspecs, so EVERY branch switch failed, #1362). switch
 *  implements the sentinel and has no path mode, so the guard stays real.
 */
export async function checkout(cwd: string, branch: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), ['switch', '--end-of-options', branch])
}

/**
 * All refs plus HEAD in child-before-parent order for graph lanes, pageable
 * via skip/count. `--all` also permits an empty history on an unborn HEAD.
 */
export async function log(cwd: string, count = 30, skip = 0, selected?: string): Promise<GitLogEntry[]> {
  const raw = await runGit(await repoRoot(cwd, selected), [
    'log',
    '--all',
    '--topo-order',
    '-n',
    String(count),
    '--skip',
    String(skip),
    '--decorate=short',
    '--pretty=format:%h%x1f%s%x1f%an%x1f%ai%x1f%H%x1f%D%x1f%P',
  ])
  return parseLogLines(raw)
}

/**
 * Content of a file at a revision (`git show <rev>:<path>`), or null when the
 * revision has no such path (a new/untracked file has no HEAD side).
 *
 * `--end-of-options` precedes the operand: without it a caller-supplied `rev`
 * beginning with `-` is parsed as an OPTION rather than a revision, so
 * `rev: "--output=NUL"` silently wrote to a file and returned empty instead of
 * failing (the Changes tab's diff/blame panes then rendered blank). The
 * sentinel ends option parsing, so the operand can never be a flag while every
 * legitimate revision form still works (`HEAD`, `:0`, `<hash>^`, `HEAD~2`,
 * `origin/main`, any branch name).
 */
export async function show(cwd: string, rev: string, path: string, selected?: string): Promise<string | null> {
  try {
    return await runGit(await repoRoot(cwd, selected), ['show', '--end-of-options', `${rev}:${path}`])
  }
  catch {
    return null
  }
}

/**
 * Full patch text of one commit (`git show` with the commit header suppressed).
 *  Merge commits show their diff against the first parent (`-m --first-parent`
 *  is a no-op for regular commits), so a history click always has content.
 *  `--end-of-options` keeps a caller-supplied hash from parsing as an option.
 */
export async function commitDiff(cwd: string, hash: string, selected?: string): Promise<string> {
  return runGit(await repoRoot(cwd, selected), [
    'show',
    '--no-ext-diff',
    '--no-color',
    '--format=',
    '-m',
    '--first-parent',
    '--end-of-options',
    hash,
  ])
}

/**
 * Metadata of ONE commit (`git show -s`, message included).
 *
 * The graph page carries this for the commits it loaded, but a history row
 * does not, so the details card asks for it when the previewed commit is not
 * the graph's selection. `--end-of-options` keeps a caller-supplied hash from
 * parsing as an option, exactly like show/commitDiff.
 */
export async function commitInfo(cwd: string, hash: string, selected?: string): Promise<GitCommitInfo> {
  const raw = await runGit(await repoRoot(cwd, selected), [
    'show',
    '-s',
    '--no-color',
    '--decorate=short',
    '--format=%H%x00%P%x00%an%x00%ai%x00%s%x00%D%x00%B',
    '--end-of-options',
    hash,
  ])
  return parseCommitInfo(raw)
}

/** Discard the worktree changes of one path (`git checkout -- <path>`; the index is untouched). */
export async function discard(cwd: string, path: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), [
    ...literalPathspec(path),
    'checkout',
    '--',
    path,
  ])
}

/**
 * Revert one commit onto the current branch with an auto-generated message.
 *  `--end-of-options` keeps a caller-supplied hash from parsing as an option.
 */
export async function revert(cwd: string, hash: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), [
    'revert',
    '--no-edit',
    '--end-of-options',
    hash,
  ])
}

/**
 * Cherry-pick one commit onto the current branch.
 *  `--end-of-options` keeps a caller-supplied hash from parsing as an option.
 */
export async function cherryPick(cwd: string, hash: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), ['cherry-pick', '--end-of-options', hash])
}

/**
 * Push the current branch to its upstream (`git push`). A branch without a
 *  tracking remote fails loudly with git's own message — the panel shows it and
 *  the user fixes the tracking in a terminal. No operands, so there is nothing
 *  for a caller-supplied value to smuggle in as an option.
 */
export async function push(cwd: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), ['push'])
}

/**
 * Publish the current branch to the first configured remote (preferring
 *  `origin`) and set its upstream. HEAD is the refspec, so no caller-supplied
 *  branch name can be parsed as a push option.
 */
export async function publish(cwd: string, selected?: string): Promise<void> {
  const root = await repoRoot(cwd, selected)
  const names = (await runGit(root, ['remote'])).split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
  const remote = names.includes('origin')
    ? 'origin'
    : names[0]
  if (remote === undefined)
    throw new GitCommandError('no remote configured', 'git-error', 'remote')
  await runGit(root, [
    'push',
    '--set-upstream',
    remote,
    'HEAD',
  ])
}

/**
 * Pull upstream changes into the current branch (`git pull --ff-only`).
 *  Fast-forward-only keeps a headless panel out of merge/conflict editors: a
 *  diverged branch fails with git's own message instead of opening an
 *  interactive merge, so the user resolves it in a terminal.
 */
export async function pull(cwd: string, selected?: string): Promise<void> {
  await runGit(await repoRoot(cwd, selected), ['pull', '--ff-only'])
}

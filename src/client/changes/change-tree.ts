/**
 * The changes list's hierarchy.
 *
 * A `git status` answer is a flat list of repo-relative paths, and the Git
 * lens used to render exactly that: one row per file, with the file name and
 * its directory squeezed onto the same line. Nested work (a refactor touching
 * `src/client/changes/*`) then read as a wall of near-identical rows. This
 * module folds the list into the directory tree the lens renders — VS Code's
 * SCM tree, including its single-child directory compression — so the shape
 * of the change is legible at a glance.
 *
 * Pure — no React, no DOM. `buildChangeTree` runs once per group per fold;
 * the renderer only walks the result.
 */
import type { GitLineCounts, GitStatusEntry } from '../shell/api.ts'
import type { GitFileStatus } from '../ui/index.ts'
import { statusOfXY } from '../ui/index.ts'

/**
 * Which band's reading a tree carries: the index side or the worktree side.
 *  Named after `GitStatusEntry`'s own fields so `entry[side]` is the reading.
 */
export type ChangeSide = 'staged' | 'unstaged'

/** One changed file (a leaf), carrying its porcelain status. */
export interface ChangeFile {
  kind: 'file'
  /** The file's own name (the last path segment). */
  name: string
  /** The repo-relative path exactly as git reported it (the row's identity). */
  path: string
  status: GitFileStatus
  /**
   * THIS GROUP's line counts for the path (#131) — the index side inside the
   *  staged group, the worktree side inside the unstaged one, so a path changed
   *  on both sides lands in both groups with a reading of its own each. Absent
   *  when git has no numstat row for the path on this side — untracked files
   *  never have one.
   */
  counts?: GitLineCounts
}

/** One directory row: its children plus the number of changed files beneath. */
export interface ChangeDir {
  kind: 'dir'
  /**
   * The sort label: one segment, or the compressed chain ('src/client').
   *  The ROW renders `path`; this stays the ordering key.
   */
  name: string
  /** The deepest directory this row stands for. */
  path: string
  children: ChangeNode[]
  /** Changed files anywhere under this row (the row's count pill). */
  changes: number
}

export type ChangeNode = ChangeDir | ChangeFile

/** A directory being assembled (children keyed by their own segment). */
interface DirDraft {
  name: string
  path: string
  dirs: Map<string, DirDraft>
  files: ChangeFile[]
}

/**
 * Directories before files, then by name — case-insensitively, and with runs
 * of digits compared by value: `v2.tex` before `v10.tex`, a
 * 20-digit number keeping every digit (BigInt), and equal values falling back to
 * their leading-zero count (fewer first: `v1` before `v01`) so the change list
 * matches the file tree's number-aware order.
 *
 * Only digit runs are handled that way. Letters, punctuation, accents and
 * non-Latin names still go through the pinned collation below, untouched, so
 * their relative order is exactly what it was before.
 *
 * The collation is PINNED (`'en'`, `sensitivity: 'base'`) rather than left to
 * the runtime's default locale: `localeCompare(other)` alone follows whatever
 * locale the browser/Node happens to run under, so the same change list could
 * order differently on two machines. Base sensitivity makes case and accent
 * variants compare equal, and the code-point tiebreak below then decides —
 * a total order that does not move when the input order changes.
 */
function compareNames(left: string, right: string): number {
  const collate = (a: string, b: string): number => a.localeCompare(b, 'en', { sensitivity: 'base' })
  const isDigit = (code: number) => code >= 48 && code <= 57
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    let ie = i
    let je = j
    if (isDigit(left.charCodeAt(i)) && isDigit(right.charCodeAt(j))) {
      while (ie < left.length && isDigit(left.charCodeAt(ie))) ie++
      while (je < right.length && isDigit(right.charCodeAt(je))) je++
      const sa = left.slice(i, ie)
      const sb = right.slice(j, je)
      const va = BigInt(sa)
      const vb = BigInt(sb)
      if (va !== vb) {
        return va < vb
          ? -1
          : 1
      }
      let za = 0
      let zb = 0
      while (sa.charCodeAt(za) === 48) za++
      while (sb.charCodeAt(zb) === 48) zb++
      if (za !== zb) {
        return za < zb
          ? -1
          : 1
      }
    }
    else {
      if (isDigit(left.charCodeAt(i)) !== isDigit(right.charCodeAt(j))) {
        // 一边是数字、另一边不是（`1.ts` 对 `_x.ts`）：官方没有"段"的概念，整段交回官方的比较
        // （先 'en' 基准排序，平手再按码位），这样这类名字的顺序与改动前逐字一致。
        const ra = left.slice(i)
        const rb = right.slice(j)
        const cross = collate(ra, rb)
        if (cross !== 0)
          return cross
        if (ra === rb)
          return 0
        return ra < rb
          ? -1
          : 1
      }
      // 两边这一段都不是数字：按段比一次（这一段里没有数字）。
      while (ie < left.length && !isDigit(left.charCodeAt(ie))) ie++
      while (je < right.length && !isDigit(right.charCodeAt(je))) je++
      const collated = collate(left.slice(i, ie), right.slice(j, je))
      if (collated !== 0)
        return collated
    }
    // 保险：两边这一段都没往前走就整串比一次（走不到，防止任何意外死循环）
    if (ie === i && je === j)
      return collate(left, right)
    i = ie
    j = je
  }
  if (i < left.length)
    return 1
  if (j < right.length)
    return -1
  const collated = collate(left, right)
  if (collated !== 0)
    return collated
  if (left === right)
    return 0
  return left < right
    ? -1
    : 1
}

function compareNodes(left: ChangeNode, right: ChangeNode): number {
  if (left.kind !== right.kind) {
    return left.kind === 'dir'
      ? -1
      : 1
  }
  return compareNames(left.name, right.name)
}

/** The number of changed files under a finished child list. */
function countFiles(nodes: readonly ChangeNode[]): number {
  let count = 0
  for (const node of nodes) {
    count += node.kind === 'dir'
      ? node.changes
      : 1
  }
  return count
}

/** Materialize one draft directory, compressing its single-child chain. */
function finishDir(draft: DirDraft): ChangeDir {
  let name = draft.name
  let current = draft
  // A directory with no file of its own and exactly one subdirectory is not
  // worth a row: the whole chain reads as one label (`a/b/c`). Compression
  // stops the moment the path branches or a file sits at this level, so a row
  // always stands for a place where something actually changed.
  while (current.files.length === 0 && current.dirs.size === 1) {
    const only = [
      ...current.dirs.values(),
    ][0]!
    name = `${name}/${only.name}`
    current = only
  }
  const children = finishChildren(current)
  return {
    kind: 'dir',
    name,
    path: current.path,
    children,
    changes: countFiles(children),
  }
}

/** Finish a draft's children (directories first, then its own files). */
function finishChildren(draft: DirDraft): ChangeNode[] {
  const nodes: ChangeNode[] = []
  for (const child of draft.dirs.values()) nodes.push(finishDir(child))
  nodes.push(...draft.files)
  nodes.sort(compareNodes)
  return nodes
}

/**
 * Fold one group's changed files (unstaged or staged) into a directory tree.
 * Rows without a porcelain status (clean, ignored) are skipped, a repeated
 * path counts once, and an empty input yields an empty list.
 * @param entries - the group's `git status` entries.
 * @param side - which band's reading to put on the leaves. The entries carry
 *   both sides (a path can be in both groups), so the tree must be told which
 *   one its rows stand for. `undefined` leaves the leaves count-less, which is
 *   what the MERGE band wants: a conflict is not a line-count story, and
 *   neither side's number may be presented as "the" number for it.
 * @returns the tree's roots, ready to render in order.
 */
export function buildChangeTree(entries: readonly GitStatusEntry[], side?: ChangeSide): ChangeNode[] {
  const root: DirDraft = {
    name: '',
    path: '',
    dirs: new Map(),
    files: [],
  }
  const seen = new Set<string>()
  for (const entry of entries) {
    const status = statusOfXY(entry.xy)
    if (status === undefined)
      continue
    const segments = entry.path.replace(/\\/g, '/').split('/').filter(segment => segment !== '' && segment !== '.')
    if (segments.length === 0)
      continue
    const normalized = segments.join('/')
    if (seen.has(normalized))
      continue
    seen.add(normalized)
    let at = root
    for (let index = 0; index < segments.length - 1; index += 1) {
      const name = segments[index]!
      let next = at.dirs.get(name)
      if (next === undefined) {
        next = {
          name,
          path: segments.slice(0, index + 1).join('/'),
          dirs: new Map(),
          files: [],
        }
        at.dirs.set(name, next)
      }
      at = next
    }
    // The FILE keeps git's own spelling (the lane previews, copies and menus
    // all resolve this path); only the directory rows use the split form.
    const counts = side === undefined
      ? undefined
      : entry[side]
    at.files.push({
      kind: 'file',
      name: segments[segments.length - 1]!,
      path: entry.path,
      status,
      ...(counts !== undefined
        ? { counts }
        : {}),
    })
  }
  return finishChildren(root)
}

/** One group's summed line counts, plus how many rows contributed them. */
export interface ChangeLineTotals {
  additions: number
  deletions: number
  /**
   * Rows that actually PRINT numbers. 0 means the group has nothing to sum
   *  (only untracked files, binary blobs — or only 0/0 entries such as a pure
   *  rename), so the header must show no total at all.
   */
  files: number
}

/**
 * Sum one group tree's line counts (#131): the group header's total is exactly
 * the sum of the numbers its own file rows print. Binary rows, rows without
 * counts (untracked files) and rows whose two numbers are both zero (a pure
 * rename, a mode-only change — their rows print nothing) contribute nothing,
 * never a fabricated 0 — and folding a directory is a view state, so every
 * member counts either way.
 */
export function sumLineCounts(nodes: readonly ChangeNode[]): ChangeLineTotals {
  const totals: ChangeLineTotals = { additions: 0, deletions: 0, files: 0 }
  for (const node of nodes) {
    if (node.kind === 'dir') {
      const inner = sumLineCounts(node.children)
      totals.additions += inner.additions
      totals.deletions += inner.deletions
      totals.files += inner.files
      continue
    }
    if (node.counts === undefined || !('additions' in node.counts))
      continue
    // A 0/0 reading is a row with nothing to print (`+0 −0` would be an
    // invented number), so it must not make the header print an empty cluster
    // either — a group holding nothing but renames then stays bare.
    if (node.counts.additions === 0 && node.counts.deletions === 0)
      continue
    totals.additions += node.counts.additions
    totals.deletions += node.counts.deletions
    totals.files += 1
  }
  return totals
}

import type { Context } from '../../shared/context-types.ts'
import type { GitGraphOptions } from '../../shared/git-types.ts'
import type { ArchiveTasks } from '../archive/archive-route.ts'
import type { ResolvedSidebarConfig } from '../config.ts'
import type { SidebarFsEntry } from '../fs/fs-tree.ts'
import type { GitHistoryOptions } from '../git/git-graph.ts'
import type { LlmServiceFace } from '../git/git-suggest.ts'
import type { MediaCaches } from '../media/media-cache.ts'
import type { SessionLogEvent } from '../session-model-selection.ts'
import type { SidebarSettingsFace } from '../settings-face.ts'
import type { SidebarSubagentLiveRoutes } from './subagent-live-route.ts'
import type { SidebarTeamsRoutes } from './team-routes.ts'
import type { SidebarWorkflowRoutes } from './workflow-routes.ts'
/**
 * JSON-RPC method dispatch table for `/sidebar/api/*` (`session.*`, `fs.*`,
 * `git.*`, `selection.*`, `changes.*`, `subagents.*`, `workflows.*`,
 * `teams.*`, `settings.*`, `open.*`, `archive.*`).
 */
import { realpath } from 'node:fs/promises'
import { isAbsolute, sep } from 'node:path'
import { SettingsConflictError } from '@deepseek-ai/dsh-settings'
import { FS_TREES_MAX_PATHS } from '../../shared/fs-batch.ts'
import { activeWorktreeRootOf } from '../fs/active-worktree.ts'
import { compileExcludePatterns } from '../fs/exclude-patterns.ts'
import { ContentSearchUnavailableError, searchFileContents } from '../fs/fs-content-search.ts'
import {
  createWorkspaceFile,
  mkdirWorkspaceEntry,
  removeWorkspaceEntry,
  renameWorkspaceEntry,
} from '../fs/fs-operations.ts'
import { readPage, readText } from '../fs/fs-read.ts'
import { searchFiles } from '../fs/fs-search.ts'
import { createProbeGate, listDirectory, messageOf, parentOf, rootLabel } from '../fs/fs-tree.ts'
import { launchExternal } from '../fs/open-external.ts'
import { resolveTarget } from '../fs/path-security.ts'
import { createChangesOpsApi } from '../git/changes-ops.ts'
import {
  buildCommitPrompt,
  collectModelRoutes,
  modelEntryOf,
  normalizeLanguage,
  providerEntryOf,
  truncateDiff,
} from '../git/commit-message.ts'
import { gitGraph, gitHistory } from '../git/git-graph.ts'
import {
  conversationModelRoute,
  defaultModelRoute,

  MODEL_CATALOG_MODEL_LIMIT,
  MODEL_CATALOG_PROVIDER_LIMIT,
  pinnedCommitRouteOf,
  requireLineNumber,
  resolveGitPath,
  resolveStatusPath,
  selectedRepoOf,
  streamCommitMessage,
} from '../git/git-suggest.ts'
import * as git from '../git/git.ts'
import { buildMediaApi } from '../media/media-routes.ts'
import { sessionCwdOf } from '../session-cwd.ts'
import { parentModelSelection } from '../session-model-selection.ts'
import { requireString, SidebarError } from '../wire.ts'
import { createSelectionRewriteHandler } from './selection-rewrite.ts'
import { createSelectionTranslationHandler } from './selection-translation.ts'
import { buildSubagentLiveApi } from './subagent-live-route.ts'
import { buildTeamsApi } from './team-routes.ts'
import { buildWorkflowsApi } from './workflow-routes.ts'

/** One level of an `fs.trees` batch: either a listing or that level's failure. */
export interface SidebarFsLevel {
  path: string
  entries: SidebarFsEntry[]
  truncated: boolean
  /** Present only when THIS level failed (the batch itself still succeeded). */
  error?: string
}

/** One API method dispatch table entry. */
export type ApiMethod = (payload: unknown, signal?: AbortSignal) => Promise<unknown> | unknown

export function buildApi(
  ctx: Context,
  resolved: ResolvedSidebarConfig,
  getSettings: () => SidebarSettingsFace | undefined,
  archiveTasks: ArchiveTasks,
  mediaCaches: MediaCaches,
): Record<string, ApiMethod> {
  /**
   * Same-key sharing for the shared cwd path. Every file/Git route below
   * resolves the session cwd through here, and a session switch fires them at
   * once. Cold resolution is now a header-only read (see `storedHeaderCwdOf`),
   * but the whole resolution still folds the active-worktree scan, so sharing
   * one leader keeps a burst from repeating that too. Concurrent asks for the
   * same session + client hint share ONE resolution; the hint is part of the
   * key because it is a fallback the result depends on. No TTL: the stored
   * header is memoized, and a live session's committed directory is re-read on
   * every ask after this short-lived entry is dropped.
   */
  const cwdInFlight = new Map<string, Promise<{ sessionId: string, cwd: string }>>()
  const cwdOf = async (payload: unknown): Promise<{ sessionId: string, cwd: string }> => {
    const sessionId = requireString(payload, 'sessionId')
    const record = payload as { cwd?: unknown } | null
    const clientCwd = typeof record?.cwd === 'string' && record.cwd !== ''
      ? record.cwd
      : undefined
    const key = `${sessionId}\u0000${clientCwd ?? ''}`
    const pending = cwdInFlight.get(key)
    if (pending !== undefined)
      return pending
    const resolved = (async (): Promise<{ sessionId: string, cwd: string }> => ({
      sessionId,
      cwd: await activeWorktreeRootOf(ctx, sessionId, await sessionCwdOf(ctx, sessionId, clientCwd)),
    }))()
    cwdInFlight.set(key, resolved)
    try {
      return await resolved
    }
    finally {
      cwdInFlight.delete(key)
    }
  }
  /**
   * Resolve the optional Git-panel checkout selector against the selected
   * session repository. Unlike `cwd`, `worktree` is never trusted directly.
   */
  const gitCwdOf = async (payload: unknown): Promise<{ sessionId: string, cwd: string }> => {
    const base = await cwdOf(payload)
    const record = payload as { worktree?: unknown } | null
    const requested = typeof record?.worktree === 'string' && record.worktree !== ''
      ? record.worktree
      : undefined
    if (requested === undefined)
      return base
    // A container workspace is not itself a repository. Validate the checkout
    // against the selected child (or the default discovered repository), just
    // as the inventory does, before accepting the requested worktree path.
    const root = await git.repoRoot(base.cwd, selectedRepoOf(payload))
    return { sessionId: base.sessionId, cwd: await git.resolveWorktree(root, requested) }
  }
  // Subagent live previews: one batch request instead of N per-child
  // `subagents.history` calls. The route degrades to a 503 when the host
  // subagent runtime is absent (the page has no topology to show anyway).
  const subagentLiveApi: SidebarSubagentLiveRoutes = buildSubagentLiveApi(ctx)
  const changesOps = createChangesOpsApi(ctx)
  /**
   * Resolve the LLM route a direct selection transform (translate/rewrite)
   *  should use: the conversation's pinned route, then its model route, then
   *  the harness default.
   */
  const resolveSelectionRoute = (sessionId: string) => {
    const events = ctx.sessions.get(sessionId)?.snapshotEvents()
    const selected = events === undefined
      ? undefined
      : parentModelSelection(events as unknown as readonly SessionLogEvent[])
    return selected ?? conversationModelRoute(ctx, sessionId) ?? defaultModelRoute(ctx)
  }
  // Workflow runs: no service registry exists in DSH (runs are
  // holder-owned), so the route folds the `tool-workflow/*` session events
  // the tool's recorder appends — the same four types the official panel
  // folds in the browser. A deployment that never runs workflows simply
  // returns an empty list (absence is normal, never an error).
  const workflowsApi: SidebarWorkflowRoutes = buildWorkflowsApi(ctx)
  // Agent Teams (experimental layer): the routes degrade structurally —
  // service absent → `{available:false}` and the client hides the block;
  // the tree root leading no team → `{team:null}`. Mutations ride the
  // service's own CAS result union (conflicts stay distinct).
  const teamsApi: SidebarTeamsRoutes = buildTeamsApi(ctx)
  // Session media catalogue: the fold and its per-mount cache.
  const mediaApi = buildMediaApi(ctx, mediaCaches)
  return {
    ...mediaApi,
    'session.phase': async (payload) => {
      const sessionId = requireString(payload, 'sessionId')
      const session = ctx.sessions.get(sessionId)
      if (session === undefined)
        return { blank: false }
      // 与宿主会话列表投影同一规则：日志里没有 user/assistant message 即 blank ——
      // blank 会话里宿主不渲染会话头，插件挂在 header.utilities 的入口随之不可达，
      // 客户端据该字段把入口补到右上角（issue #698 / #623）。
      const blank = !session
        .snapshotEvents()
        .some(event => event.type === 'user/message' || event.type === 'assistant/message')
      return { blank }
    },
    'session.cwd': async (payload) => {
      const { sessionId, cwd } = await cwdOf(payload)
      return {
        sessionId,
        cwd,
        root: rootLabel(cwd),
        parent: parentOf(cwd) ?? null,
      }
    },
    // The canonical (realpath) spelling of one workspace path.
    //
    // The Desktop verifier behind "open in app" / "reveal in file manager"
    // requires `path.resolve()` of the string it is handed to equal the
    // filesystem backend's realpath, so any junction or symlink segment in the
    // path is refused outright. The browser half cannot compute a realpath
    // (the client bundle has no node:fs), so callers ask here before handing a
    // path to the Host's desktop hand-off. A target that cannot be
    // canonicalized falls back to the resolved request; the caller keeps its own
    // failure path for it.
    'fs.realpath': async (payload) => {
      const { cwd } = await cwdOf(payload)
      const requested = resolveTarget(cwd, requireString(payload, 'path'))
      try {
        return { path: await realpath(requested) }
      }
      catch {
        return { path: requested }
      }
    },
    'fs.tree': async (payload) => {
      const { cwd } = await cwdOf(payload)
      const record = payload as { path?: unknown, exclude?: unknown }
      const target = record.path === undefined
        ? cwd
        : resolveTarget(cwd, requireString(payload, 'path'))
      // The client's explorerExclude pref rides the request (compiled here so
      // the listing and the singleton fold probe share one matcher).
      const exclude = compileExcludePatterns(record.exclude, cwd)
      // One request-wide probe gate, exactly like the batch route below: a
      // single-level listing bounds its own probe pools anyway (the shared
      // budget equals them on purpose — see PROBE_BUDGET), but building one
      // here keeps the two listing routes the same shape, so neither can ever
      // fan out per row without a budget.
      return listDirectory(target, resolved.listLimit, exclude, createProbeGate())
    },
    // Batch listing: one request for every level the tree has expanded, so a
    // mount/refresh costs one round trip instead of N. Each path rides the
    // SAME resolution + cache as `fs.tree` (so a level listed here is warm for
    // the single-path route and vice versa), and one failing level is reported
    // in place — the other levels still render.
    'fs.trees': async (payload) => {
      const { cwd } = await cwdOf(payload)
      const record = payload as { paths?: unknown, exclude?: unknown } | null
      const paths = Array.isArray(record?.paths)
        ? record.paths.filter((value): value is string => typeof value === 'string' && value !== '')
        : []
      if (paths.length === 0)
        throw new SidebarError('bad-request', 'paths must be a non-empty array')
      if (paths.length > FS_TREES_MAX_PATHS) {
        throw new SidebarError('bad-request', `too many paths (max ${FS_TREES_MAX_PATHS})`)
      }
      // The file tree's REAL entry (a mount/expand costs one POST): the
      // explorerExclude pref has to be compiled here too, or the exclude list
      // would simply not reach the only surface the explorer reads.
      const exclude = compileExcludePatterns(record?.exclude, cwd)
      // ONE probe budget for the whole request: every level keeps its own
      // per-level probe bound, but a batch of up to FS_TREES_MAX_PATHS levels
      // shares one gate, so the bounds do not multiply (64 × 32 opendirs on a
      // cold mount of a wide tree). Cache hits never touch the gate.
      const gate = createProbeGate()
      const levels = await Promise.all(paths.map(async (raw): Promise<SidebarFsLevel> => {
        // A session-relative path is accepted here (the tree already carries
        // cwd-relative paths); `fs.tree` itself keeps requiring absolute
        // input. A `~` target is home-relative (#713) and must reach the
        // shared resolver UNJOINED — pasting it after the cwd would hide the
        // marker from the home expansion.
        const homeRelative = raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')
        const requested = isAbsolute(raw) || homeRelative
          ? raw
          : `${cwd}${sep}${raw}`
        try {
          return await listDirectory(resolveTarget(cwd, requested), resolved.listLimit, exclude, gate)
        }
        catch (error) {
          // Per-level failure: the batch itself stays a success (one unreadable
          // directory must not blank the whole tree).
          return {
            path: requested,
            entries: [],
            truncated: false,
            error: messageOf(error),
          }
        }
      }))
      return { levels }
    },
    'fs.search': async (payload) => {
      // The editor side panel's global search. Name queries stay rooted at
      // the session cwd (not caller-targetable — the walk is unbounded by
      // design), budgeted inside searchFiles. A query carrying a path
      // separator can never match a NAME, so searchFiles routes it
      // differently: an absolute query stats its target (the same
      // any-host-path reach fs.read has had since the workspace fence came
      // off) and a relative fragment matches by path.
      const { cwd } = await cwdOf(payload)
      const record = payload as { exclude?: unknown }
      const query = requireString(payload, 'query')
      return searchFiles(cwd, query, {
        exclude: compileExcludePatterns(record.exclude, cwd),
      })
    },
    // File-content search (issue #1498) is its own read-only route: it keeps
    // the filename-search contract untouched while adding a ripgrep JSON scan
    // rooted at the session cwd. The abort signal kills the child when the
    // panel hides, changes the query or unmounts; explorerExclude patterns are
    // compiled here exactly like fs.search so both modes agree.
    'fs.searchContent': async (payload, signal) => {
      const { cwd } = await cwdOf(payload)
      const record = payload as { exclude?: unknown }
      const query = requireString(payload, 'query')
      try {
        return await searchFileContents(cwd, query, {
          exclude: compileExcludePatterns(record.exclude, cwd),
          ...(signal === undefined
            ? {}
            : { signal }),
        })
      }
      catch (error) {
        if (error instanceof ContentSearchUnavailableError)
          throw new SidebarError('unavailable', error.message, 503)
        throw error
      }
    },
    'fs.read': async (payload) => {
      const { cwd } = await cwdOf(payload)
      // File links are session-relative. Git callers must provide an absolute
      // path or explicitly select a repository; missing files never change base.
      const selected = selectedRepoOf(payload)
      const base = selected === undefined
        ? cwd
        : await git.repoRoot(cwd, selected)
      const path = resolveTarget(base, requireString(payload, 'path'))
      return await readText(path)
    },
    // One byte window of a large text file, for the read-only paged preview.
    // The window is line-aligned by the host, so the client can treat each
    // response as whole lines (and, for a `.jsonl`, whole records) without
    // having to re-split anything.
    'fs.readPage': async (payload) => {
      const { cwd } = await cwdOf(payload)
      const selected = selectedRepoOf(payload)
      const base = selected === undefined
        ? cwd
        : await git.repoRoot(cwd, selected)
      const path = resolveTarget(base, requireString(payload, 'path'))
      const record = payload as { offset?: unknown } | null
      const offset = typeof record?.offset === 'number' && Number.isFinite(record.offset) && record.offset >= 0
        ? Math.floor(record.offset)
        : 0
      return await readPage(path, offset)
    },
    // The tree row's rename: single-segment name, destination-existence and
    // workspace-root refusals, link-aware (renames the row, not its target).
    // fs-operations.ts owns the containment and shape rules.
    'fs.rename': async (payload) => {
      const { cwd } = await cwdOf(payload)
      return renameWorkspaceEntry({
        cwd,
        path: requireString(payload, 'path'),
        name: requireString(payload, 'name'),
      })
    },
    // The tree's "new folder": one directory inside an existing row, with
    // the same single-segment/existence rules as rename.
    'fs.mkdir': async (payload) => {
      const { cwd } = await cwdOf(payload)
      return mkdirWorkspaceEntry({
        cwd,
        path: requireString(payload, 'path'),
        name: requireString(payload, 'name'),
      })
    },
    // The tree's "new file": one EMPTY file inside an existing row. Same
    // single-segment/existence rules as mkdir, plus the Windows-illegal and
    // reserved-device-name refusals a file name has to survive (fs-operations.ts
    // owns both), and a destination that is never truncated.
    'fs.createFile': async (payload) => {
      const { cwd } = await cwdOf(payload)
      return createWorkspaceFile({
        cwd,
        path: requireString(payload, 'path'),
        name: requireString(payload, 'name'),
      })
    },
    // The tree row's delete (permanent — the host has no trash): recursive
    // for directories, unlinks a symlink row without touching its target.
    'fs.remove': async (payload) => {
      const { cwd } = await cwdOf(payload)
      return removeWorkspaceEntry({
        cwd,
        path: requireString(payload, 'path'),
      })
    },
    'git.worktrees': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const selected = selectedRepoOf(payload)
      // A workspace container (no repo at cwd) has child repos; the worktree
      // list belongs to the SELECTED child, not the container. Thread the
      // validated repoRoot so linked checkouts of a chosen child appear.
      const base = selected !== undefined
        ? await git.repoRoot(cwd, selected).catch(() => cwd)
        : cwd
      return git.worktrees(base)
    },
    'git.init': async (payload) => {
      const { cwd } = await cwdOf(payload)
      await git.init(cwd)
      return { ok: true }
    },
    'git.status': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      return git.status(cwd, selectedRepoOf(payload))
    },
    'git.diff': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const record = payload as { path?: unknown, staged?: unknown }
      const repoRoot = selectedRepoOf(payload)
      const path = record.path === undefined
        ? undefined
        : await resolveStatusPath(cwd, requireString(payload, 'path'), repoRoot)
      return { diff: await git.diff(cwd, path, record.staged === true, repoRoot) }
    },
    // The editor's change gutter asks for the WHOLE uncommitted change of one
    // file (worktree against HEAD, staged and unstaged together) — the two
    // existing `git.diff` sides would each report only half of a partly
    // staged file, and the gutter's line numbers are the worktree's.
    'git.diff-head': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const repoRoot = selectedRepoOf(payload)
      const path = resolveTarget(cwd, await resolveGitPath(cwd, requireString(payload, 'path'), repoRoot))
      return { diff: await git.diffHead(cwd, path, repoRoot) }
    },
    'git.stage': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const record = payload as { path?: unknown }
      const path = record.path === undefined
        ? undefined
        : requireString(payload, 'path')
      await git.stage(cwd, path, selectedRepoOf(payload))
      return { ok: true }
    },
    'git.unstage': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const record = payload as { path?: unknown }
      const path = record.path === undefined
        ? undefined
        : requireString(payload, 'path')
      await git.unstage(cwd, path, selectedRepoOf(payload))
      return { ok: true }
    },
    'git.commit': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const message = requireString(payload, 'message')
      await git.commit(cwd, message, selectedRepoOf(payload))
      return { ok: true }
    },
    // Ship a commit without leaving the panel. Both target the selected
    // checkout through gitCwdOf/selectedRepoOf like every other git route, and
    // both report git's own stderr: a missing upstream (push) or a diverged
    // branch (pull is --ff-only) is the user's to resolve in a terminal.
    'git.push': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      await git.push(cwd, selectedRepoOf(payload))
      return { ok: true }
    },
    'git.pull': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      await git.pull(cwd, selectedRepoOf(payload))
      return { ok: true }
    },
    'git.branch': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      return git.branches(cwd, selectedRepoOf(payload))
    },
    'git.repositories': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      return git.repositories(cwd)
    },
    'git.publish': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      await git.publish(cwd, selectedRepoOf(payload))
      return { ok: true }
    },
    'git.checkout': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      await git.checkout(cwd, requireString(payload, 'branch'), selectedRepoOf(payload))
      return { ok: true }
    },
    'git.graph': async (payload, signal) => {
      const { cwd } = await gitCwdOf(payload)
      try {
        return await gitGraph(cwd, payload as GitGraphOptions, selectedRepoOf(payload), signal)
      }
      catch (error) {
        // The shared Git mapper collapses legacy command codes. Preserve the
        // graph cursor's refresh signal rather than reporting a generic error.
        if (error instanceof git.GitCommandError && (error.code === 'graph-stale' || error.code === 'graph-limit' || error.code === 'bad-request')) {
          throw new SidebarError(error.code, error.message, error.code === 'graph-stale'
            ? 409
            : 400)
        }
        throw error
      }
    },
    'git.history': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      try { return await gitHistory(cwd, payload as GitHistoryOptions, selectedRepoOf(payload)) }
      catch (error) {
        if (error instanceof git.GitCommandError && (error.code === 'graph-stale' || error.code === 'graph-limit' || error.code === 'bad-request')) {
          throw new SidebarError(error.code, error.message, error.code === 'graph-stale'
            ? 409
            : 400)
        }
        throw error
      }
    },
    'git.log': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const record = payload as { count?: unknown, skip?: unknown }
      const count = typeof record.count === 'number' && Number.isInteger(record.count) && record.count > 0
        ? record.count
        : undefined
      const skip = typeof record.skip === 'number' && Number.isInteger(record.skip) && record.skip >= 0
        ? record.skip
        : undefined
      return git.log(cwd, count, skip, selectedRepoOf(payload))
    },
    'git.commit-diff': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      return { diff: await git.commitDiff(cwd, requireString(payload, 'hash'), selectedRepoOf(payload)) }
    },
    // The details card's metadata for a commit the graph page did not load
    // (a history row): the same shape a graph entry has, message included.
    'git.commit-info': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      return git.commitInfo(cwd, requireString(payload, 'hash'), selectedRepoOf(payload))
    },
    'git.discard': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const repoRoot = selectedRepoOf(payload)
      await git.discard(cwd, await resolveStatusPath(cwd, requireString(payload, 'path'), repoRoot), repoRoot)
      return { ok: true }
    },
    'git.revert': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      await git.revert(cwd, requireString(payload, 'hash'), selectedRepoOf(payload))
      return { ok: true }
    },
    'git.cherry-pick': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      await git.cherryPick(cwd, requireString(payload, 'hash'), selectedRepoOf(payload))
      return { ok: true }
    },
    'git.show': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const repoRoot = selectedRepoOf(payload)
      // `git show <rev>:<path>` addresses the path inside the revision TREE:
      // repository-relative, exactly the unified diff's own path form (after
      // the a// b/ prefix). The absolute filesystem paths resolveGitPath
      // produces would break the rev:path syntax and fail every read, so the
      // path passes through as-is — it can only address blobs of this repo's
      // own revisions, the same surface git.diff/git.log already expose.
      const path = requireString(payload, 'path')
      const rev = requireString(payload, 'rev')
      return { content: await git.show(cwd, rev, path, repoRoot) }
    },
    // The editor's hover blame: ONE line range per request (the tooltip never
    // prefetches a file) and an empty list for every failure — see git.blame.
    'git.blame': async (payload) => {
      const { cwd } = await gitCwdOf(payload)
      const repoRoot = selectedRepoOf(payload)
      const path = resolveTarget(cwd, await resolveGitPath(cwd, requireString(payload, 'path'), repoRoot))
      const startLine = requireLineNumber(payload, 'startLine')
      const endLine = requireLineNumber(payload, 'endLine')
      if (endLine < startLine)
        throw new SidebarError('bad-request', '"endLine" must not precede "startLine"')
      return { lines: await git.blame(cwd, path, startLine, endLine, repoRoot) }
    },
    'selection.translate': async (payload, signal) => {
      const llm = ctx.get('llm') as LlmServiceFace | undefined
      if (llm === undefined)
        throw new SidebarError('selection-error', 'the harness LLM service is unavailable', 503)
      return createSelectionTranslationHandler({ llm, resolveModel: resolveSelectionRoute })(payload, signal)
    },
    // The editor's inline edit: one direct transform of the selected text,
    // displayed as a diff and applied only on accept. No agent/draft/write.
    'selection.rewrite': async (payload, signal) => {
      const llm = ctx.get('llm') as LlmServiceFace | undefined
      if (llm === undefined)
        throw new SidebarError('selection-error', 'the harness LLM service is unavailable', 503)
      return createSelectionRewriteHandler({ llm, resolveModel: resolveSelectionRoute })(payload, signal)
    },
    // Commit-message suggestion: build a prompt from the pending changes and
    // stream it through the harness LLM service (`ctx.llm`) — no agent is
    // spawned, no session event is written, and the sidebar never sees a
    // credential. The route is the one the user PINNED in the Git card's
    // settings when set, else the route the conversation itself runs on.
    // Staged changes win because they are exactly what `git commit` records;
    // with nothing staged the unstaged diff is used, and a lone untracked set
    // still yields a file-list-based message.
    'git.suggest-message': async (payload) => {
      const { cwd, sessionId } = await gitCwdOf(payload)
      const repoRoot = selectedRepoOf(payload)
      const language = normalizeLanguage((payload as { language?: unknown }).language)
      // Pinned first, then the conversation's own route, then the harness
      // default: a session that has not sent its first message has no
      // `request/header` yet, but the default selection is still usable.
      const route = pinnedCommitRouteOf(getSettings)
        ?? conversationModelRoute(ctx, sessionId)
        ?? defaultModelRoute(ctx)
      if (route === undefined) {
        throw new SidebarError('git-suggest-error', 'cannot resolve a model route for this conversation', 503)
      }
      const status = await git.status(cwd, repoRoot)
      const staged = status.entries.filter(entry => entry.xy[0] !== ' ' && entry.xy[0] !== '?')
      const untracked = status.entries.filter(entry => entry.xy === '??')
      const unstaged = status.entries.filter(entry => entry.xy !== '??' && entry.xy[1] !== ' ' && entry.xy[1] !== '?')
      if (staged.length === 0 && unstaged.length === 0 && untracked.length === 0) {
        throw new SidebarError('git-suggest-empty', 'no pending changes', 400)
      }
      const focus = staged.length > 0
        ? { diff: await git.diff(cwd, undefined, true, repoRoot), files: staged }
        : unstaged.length > 0
          ? { diff: await git.diff(cwd, undefined, false, repoRoot), files: unstaged }
          : { diff: '', files: untracked }
      const prompt = buildCommitPrompt(language, focus.files.map(entry => entry.path), truncateDiff(focus.diff))
      const message = await streamCommitMessage(ctx, route, sessionId, prompt.system, prompt.user)
      return { message, provider: route.provider, model: route.model }
    },
    // The route the NEXT suggestion would use (pinned → the conversation's own
    // → the harness default), which the generate button shows in its tooltip.
    // Deliberately separate from `git.models`: this is one settings read plus
    // one header scan, with no adapter catalog discovery.
    'git.commit-model': (payload) => {
      const record = (payload ?? {}) as { sessionId?: unknown }
      const pinned = pinnedCommitRouteOf(getSettings)
      const sessionId = typeof record.sessionId === 'string'
        ? record.sessionId
        : ''
      const route = pinned
        ?? (sessionId === ''
          ? undefined
          : conversationModelRoute(ctx, sessionId))
        ?? defaultModelRoute(ctx)
      return {
        ...(route === undefined
          ? {}
          : { route }),
        /**
         * Whether the route above is a PINNED one (the panel may want to
         *  label it differently from the conversation's own model).
         */
        pinned: pinned !== undefined,
      }
    },
    // The model catalog behind the Git card's pinned-route dropdown: every
    // registered provider with the models its adapter advertises. Discovery is
    // advisory and best-effort — a provider whose adapter cannot be asked
    // (or that advertises nothing) is reported with an empty model list
    // instead of failing the whole catalog.
    'git.models': async (payload) => {
      const record = (payload ?? {}) as { sessionId?: unknown }
      const llm = ctx.get('llm') as {
        listProviders: () => unknown
        listModels: (provider: string) => Promise<unknown>
      } | undefined
      const providers = llm === undefined
        ? []
        : await Promise.resolve(llm.listProviders())
            .then(listed => (Array.isArray(listed)
              ? listed.slice(0, MODEL_CATALOG_PROVIDER_LIMIT)
              : []))
            .then(entries => Promise.all(entries.map(async (entry: unknown) => {
              const parsed = providerEntryOf(entry)
              if (parsed === undefined)
                return { provider: '', name: '', models: [] }
              const models = await Promise.resolve(llm.listModels(parsed.provider))
                .then(list => (Array.isArray(list)
                  ? list.slice(0, MODEL_CATALOG_MODEL_LIMIT)
                  : []))
                .catch(() => [])
              return {
                provider: parsed.provider,
                name: parsed.label,
                models: models.flatMap((model: unknown) => {
                  const item = modelEntryOf(model)
                  return item === undefined
                    ? []
                    : [
                        { id: item.id, name: item.name },
                      ]
                }),
              }
            })))
            .catch(() => [])
      // The conversation-derived history: routes this session actually used
      // (newest first). It is the catalog's stand-in before the harness
      // advertises anything, and it is how a model the user picked in the
      // chat becomes pinnable here.
      const events = typeof record.sessionId === 'string'
        ? ctx.sessions.get(record.sessionId)?.snapshotEvents() ?? []
        : []
      return {
        // Whether the harness exposes an LLM surface at all: an empty
        // catalog is then "no adapters registered", not "the route failed".
        llm: llm !== undefined,
        providers: providers.filter(provider => provider.provider !== ''),
        recent: collectModelRoutes(events as readonly { type?: unknown, data?: unknown }[]),
        default: defaultModelRoute(ctx),
      }
    },
    // The session's file-tool events for the changes tab's session lens
    // (and its badge): the CLIENT runtime's sessions face has no event-log
    // access, so the events cross the wire here — live session log first,
    // the persisted logical log for not-yet-hydrated sessions. Only the event
    // types the lens folds are sent (a plain `tool/call` + `tool/result` pair,
    // or a PTC `tool/ptc-dispatch-start` / `tool/ptc-dispatch` pair), narrowed
    // to `seq > afterSeq` so polling is a small delta. A primed client asks the
    // host to WAIT for the next tool event instead of re-reading an unchanged
    // window (see `src/host/git/changes-ops.ts`).
    'changes.ops': changesOps,
    // Subagent live previews: one batch request per refresh; the route folds
    // the newest text/tool activity of every running child in the tree.
    'subagents.live': payload => subagentLiveApi.live(payload),
    // Workflow runs of the whole tree (folded from `tool-workflow/*`
    // session events; empty list when the tree never ran one).
    'workflows.list': payload => workflowsApi.list(payload),
    // Agent Teams (experimental): the task board's create/CAS-update
    // mutations. Reads ride the Lead Session's `agentTeam` projection, so
    // there is no `teams.view` route (see src/host/routes/team-routes.ts).
    'teams.taskCreate': payload => teamsApi.taskCreate(payload),
    'teams.taskUpdate': payload => teamsApi.taskUpdate(payload),
    // The side card preferences. The settings service is optional in the
    // composition; while absent the routes report undefined and the client
    // keeps the schema defaults. Writes are revision-guarded: a stale editor
    // is refused with settings-conflict so a concurrent change is never
    // silently overwritten (mirror of the settings seam's own guard).
    'settings.get': () => {
      const settings = getSettings()
      return settings === undefined
        ? { value: undefined, revision: undefined, externalDisable: false }
        : {
            ...settings.get(),
            externalDisable: settings.externalDisable(),
          }
    },
    'settings.update': async (payload) => {
      const settings = getSettings()
      if (settings === undefined) {
        throw new SidebarError('settings-rejected', 'the settings service is not mounted in this deployment', 503)
      }
      const record = payload as { patch?: unknown, expectedRevision?: unknown } | null
      const patch = record?.patch
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new SidebarError('bad-request', 'patch must be a plain object')
      }
      const expectedRevision = typeof record?.expectedRevision === 'number'
        ? record.expectedRevision
        : undefined
      try {
        return await settings.update(patch as Record<string, unknown>, expectedRevision)
      }
      catch (error) {
        if (error instanceof SettingsConflictError) {
          throw new SidebarError('settings-conflict', error.message, 409)
        }
        throw new SidebarError('settings-rejected', error instanceof Error
          ? error.message
          : String(error), 400)
      }
    },
    // External open for the file tree's "open with" menu: reveal a path in
    // the OS file manager, or hand a custom-scheme URL (vscode://,
    // cursor://, zed://, custom editors) to its registered handler. The
    // client is a browser renderer where raw scheme navigation is
    // unreliable, so the launch always goes through the host — the same
    // fence as every other route, argv-only (no shell interpolation).
    'open.external': (payload) => {
      const record = payload as { action?: unknown } | null
      const action = record?.action
      if (action === 'reveal')
        return launchExternal('reveal', requireString(payload, 'path'))
      if (action === 'url')
        return launchExternal('url', requireString(payload, 'url'))
      throw new SidebarError('bad-request', 'action must be "reveal" or "url"')
    },
    // Archive builds: resolve the selection lexically and hand the packing to
    // the background task table, which runs the system's zip/tar into a temp file.
    // The tree watches it through `archive.status` and downloads the finished
    // bytes from GET /sidebar/archive?id=.
    //
    // The selection arrives as absolute paths and is passed to the tool as
    // paths relative to the selections' common ancestor — the tool decides the
    // in-archive layout from the real directory structure, so there is no walk
    // and no name disambiguation here any more.
    'archive.build': async (payload) => {
      const { sessionId, cwd } = await cwdOf(payload)
      const record = payload as { paths?: unknown, name?: unknown } | null
      const paths = Array.isArray(record?.paths)
        ? record.paths.filter((value): value is string => typeof value === 'string' && value !== '')
        : []
      if (paths.length === 0)
        throw new SidebarError('bad-request', 'paths must be a non-empty array')
      const name = typeof record?.name === 'string'
        ? record.name
        : ''
      const selected: string[] = []
      for (const raw of paths) selected.push(resolveTarget(cwd, raw))
      return await archiveTasks.start({ sessionId, name, paths: selected })
    },
    'archive.status': payload =>
      archiveTasks.status(requireString(payload, 'id'), requireString(payload, 'sessionId')),
  }
}

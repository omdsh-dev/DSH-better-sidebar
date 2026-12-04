/**
 * The workspace root a session-scoped file ADDRESS is built and read with.
 *
 * DSH's address contract fixes that base to the session's STORED header cwd:
 * the host chat builds every file link with
 * `fileAddressFor(sessionId, ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd, path)`
 * (DSH `ui-chat`), and the host's own file resolver reads the relative path
 * back against `sessions.get(sessionId).header.cwd` (DSH `api-workspace-files`)
 * — the same value, so the host round-trips perfectly.
 *
 * The plugin does not: since #802 its filesystem routes follow the ACTIVE git
 * worktree, so an address's relative path re-resolved by a worktree-rooted
 * reader lands somewhere else entirely — doubled when the worktree sits inside
 * the stored cwd (`<repo>/frontend/.worktrees/wt/a.md` arrives as
 * `frontend/.worktrees/wt/a.md` and becomes
 * `<wt>/frontend/.worktrees/wt/a.md`, ENOENT — #947), or silently on the
 * same-named file of another checkout (#950).
 *
 * The rule that removes the whole family: an address's base is THIS value,
 * never the active worktree root, and an address's path is resolved to an
 * absolute one at the boundary where the address is read, so no
 * worktree-rooted code downstream ever sees a relative path it could re-base.
 * Live relative paths the user or the plugin intends (file tree, typed
 * paths, links inside a document) keep using the active root, which is what
 * `useSessionRoot` is for.
 *
 * @param ctx - client context carrying the session list.
 * @param sessionId - the session the address belongs to; `undefined` answers
 *   `undefined` so callers can fall back to their own cwd.
 * @returns the stored header cwd, or `undefined` when it is unknown (a
 *   stripped-down host or a bare test context).
 */
import type { Context } from '../context-types.ts'
import { resolveSidebarPath } from './paths.ts'

export function addressBaseOf(ctx: Context, sessionId: string | undefined): string | undefined {
  if (sessionId === undefined) return undefined
  try {
    return ctx.sessions?.list?.getSnapshot?.()?.byId?.[sessionId]?.cwd
  } catch {
    // A context without the session list (or with a broken one) keeps the
    // caller's own cwd; the address is no worse than before this helper.
    return undefined
  }
}

/**
 * Fold a Windows drive path that carries a stray root separator.
 *
 * Windows file names cannot contain `:`, so a drive letter directly under a
 * root separator (`/E:/repo/a.ts`, `\E:\repo\a.ts`) can never be a literal
 * path: it is a model/chat-spelled drive path that picked up a stray leading
 * separator. Fold it back to the fully qualified spelling before resolving.
 * POSIX bases keep `/C:/...` untouched — there it is a legal root directory.
 *
 * @param path - a path that may carry a stray root separator before a drive.
 * @returns the path with that stray separator removed.
 */
export function stripSlashedDrive(path: string): string {
  return path.replace(/^[\\/]([A-Za-z]:[\\/])/, '$1')
}

/**
 * Resolve an address's path against its base, spelled the way the base is.
 *
 * The address grammar is `/`-separated on every platform, so joining one onto
 * a Windows base with `resolveSidebarPath` alone leaves a MIXED spelling:
 * `C:\repo` + `src/a.ts` → `C:\repo\src/a.ts`, while the file tree, the git
 * panel and every `join`-based producer spell the same file
 * `C:\repo\src\a.ts`. Two spellings of one file is two tab identities (the
 * editor's `dedupeKey`/id is path-derived) and two answers to "is it the same
 * path", so the address boundary folds the separators to the base's style.
 * POSIX keeps the path verbatim: there `\` is a legal file-name character, not
 * a separator (the same reason `resolveSidebarPath` never folds on POSIX).
 *
 * A UNC prefix is NOT a separator run to fold: `\\server\share` is one path
 * root, and folding its two leading separators into one turns an absolute
 * network path into a drive-root-relative one. On Windows the host then runs
 * `path.resolve()` on it, anchoring `\wsl.localhost\...` on the host process
 * drive (`C:\wsl.localhost\...`, ENOENT) — every file opened from a
 * `\\wsl.localhost\<distro>\...` workspace failed that way. Keep exactly the
 * two leading separators and fold only the rest.
 *
 * @param base - the workspace root whose separator style decides the answer.
 * @param path - an address path (relative to `base`) or an absolute path.
 * @returns the resolved path in `base`'s separator style.
 */
export function resolveAddressPath(base: string | undefined, path: string): string {
  const normalized = base !== undefined && base.includes('\\') ? stripSlashedDrive(path) : path
  const resolved = resolveSidebarPath(base, normalized)
  if (base === undefined || !base.includes('\\')) return resolved
  const folded = resolved.replace(/[/\\]+/g, '\\')
  return /^[\\/]{2}/.test(resolved) ? `\\\\${folded.replace(/^\\+/, '')}` : folded
}

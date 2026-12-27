/**
 * The DSH resource-address grammar for files (`dsh-resource://file/…`).
 *
 * DSH's right Sidebar opens content by ADDRESS, and a file's address IS the
 * tab's content identity: the same address is the same tab. Two scopes exist:
 *
 * - `dsh-resource://file/session/<sessionId>/<path>[?host=<hostId>]` names a
 *   file by its path in that Session; `?host=<hostId>` selects a non-local
 *   execution host and is omitted for the local filesystem;
 * - `dsh-resource://file/absolute/<path>` names a file by its absolute path
 *   with the leading `/` dropped (`absolute/home/me/x.txt`; Windows
 *   `absolute/C:/x/y.txt`; a UNC path keeps an empty first segment,
 *   `absolute//server/share/x.txt`). It carries no session. `fileAddressFor`
 *   no longer produces this scope on DSH 0.1.5-alpha.2, but it must keep
 *   parsing: legacy and third-party addresses still spell it.
 *
 * Every id and path segment is component-encoded, so a name carrying `#`, `?`
 * or a space survives the round trip; `:` stays literal so a drive letter
 * reads as written.
 *
 * The plugin parses these addresses itself instead of importing
 * `@deepseek-ai/dsh-util-workspace-path`: the client bundle's purity gate
 * forbids value-importing an unlisted `@deepseek-ai/*` package. This module
 * mirrors that package's implementation — `packages/util/workspace-path/src/file-address.ts`
 * and `fileAddressFor` in `packages/util/workspace-path/src/index.ts` in
 * DSH 0.4.0-rc.1 (github.com/deepseek-ai/deepseek-harness, tag
 * `dsh-v0.4.0-rc.1`) — and is pinned by tests/files/resource-address.spec.ts.
 */

/** The scheme and type every file address opens with. */
export const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'

/**
 * A file resource address, in one of two scopes.
 */
export type FileAddress
  = | {
    readonly scope: 'session'
    /** The Session whose Host workspace resolves the path. */
    readonly sessionId: string
    /** Absolute or workspace-relative `/`-separated path; empty for the workspace root itself. */
    readonly path: string
    /** Non-local execution host identifier; absent for the local filesystem. */
    readonly hostId?: string
  }
  | {
    readonly scope: 'absolute'
    /** Absolute `/`-separated path: `/a/b` on POSIX, `C:/a/b` for a Windows drive, `//server/share/a` for a UNC path. */
    readonly path: string
  }

/** Component-encode one id or path segment, keeping `:` literal for drive letters. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

/** Encode a `/`-separated path segment by segment. */
function encodePath(path: string): string {
  return path.split('/').map(encodeSegment).join('/')
}

/** Whether a decoded first path segment is a Windows drive (`C:`). */
function isDriveSegment(segment: string | undefined): boolean {
  return segment !== undefined && /^[A-Z]:$/i.test(segment)
}

/**
 * Build the address of a file read through one Session.
 * @param sessionId - the Session whose Host authorization applies to the path.
 * @param path - absolute or workspace-relative path; backslashes are normalized
 *   to `/`, and leading `./` prefixes are dropped (a leading `/` is KEPT: an
 *   absolute path stays absolute inside the session scope).
 * @param hostId - non-local execution host identifier; omit for the local filesystem.
 * @returns the `dsh-resource://file/session/<sessionId>/<path>[?host=<hostId>]` address.
 */
export function sessionFileAddress(sessionId: string, path: string, hostId?: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  const query = hostId !== undefined && hostId.length > 0
? `?host=${encodeURIComponent(hostId)}`
: ''
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${encodePath(normalized)}${query}`
}

/**
 * Build the address of a file by its absolute path.
 * @param path - absolute path; backslashes are normalized to `/` and the leading `/`
 *   is dropped, except that a UNC path keeps one empty first segment.
 * @returns the `dsh-resource://file/absolute/<path>` address.
 */
export function absoluteFileAddress(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const unc = normalized.startsWith('//')
  const absolute = normalized.replace(/^\/+/, '')
  return `${FILE_ADDRESS_PREFIX}absolute/${unc ? '/' : ''}${encodePath(absolute)}`
}

/** Read and decode the `host` query parameter when present before any `#` fragment. */
function parseHostQuery(address: string, suffixStart: number): string | undefined {
  if (suffixStart === -1 || address[suffixStart] !== '?')
    return undefined
  const hash = address.indexOf('#', suffixStart + 1)
  const query = address.slice(suffixStart + 1, hash === -1
? undefined
: hash)
  for (const part of query.split('&')) {
    if (!part.startsWith('host='))
      continue
    const decoded = decodeURIComponent(part.slice(5))
    return decoded.length > 0
? decoded
: undefined
  }
  return undefined
}

/**
 * Read a file address back into its parts without resolving `.` or `..`.
 * Encoded path segments are decoded; a `session` address also decodes a `host`
 * query parameter when present. Other query parameters and fragment suffixes
 * are ignored.
 * @param address - a candidate address.
 * @returns the parts, or `undefined` when the string is not a
 *   `dsh-resource://file/` URI in a known scope with a path, or a segment or
 *   `host` parameter is not validly encoded.
 */
export function parseFileAddress(address: string): FileAddress | undefined {
  try {
    if (!address.startsWith(FILE_ADDRESS_PREFIX))
      return undefined
    const end = address.search(/[?#]/)
    const [scope, ...rest] = address.slice(FILE_ADDRESS_PREFIX.length, end === -1
      ? undefined
      : end).split('/')
    if (scope === 'session') {
      const [id, ...segments] = rest
      if (id === undefined || id === '' || segments.length === 0)
        return undefined
      const hostId = parseHostQuery(address, end)
      return {
        scope,
        sessionId: decodeURIComponent(id),
        path: segments.map(decodeURIComponent).join('/'),
        ...hostId === undefined
? {}
: { hostId },
      }
    }
    if (scope === 'absolute') {
      // An empty first segment with more behind it is a UNC path's `//`; alone it is no path.
      const unc = rest[0] === '' && rest.length > 1
      const segments = (unc
        ? rest.slice(1)
        : rest).map(decodeURIComponent)
      if (segments.length === 0 || segments[0] === '')
        return undefined
      if (unc)
        return { scope, path: `//${segments.join('/')}` }
      return {
        scope,
        path: isDriveSegment(segments[0])
          ? segments.join('/')
          : `/${segments.join('/')}`,
      }
    }
    return undefined
  }
  catch {
    // `decodeURIComponent` throws URIError on a malformed escape.
    return undefined
  }
}

/** Whether a path uses a Windows drive or UNC prefix. */
function isWindowsStylePath(value: string): boolean {
  return /^[A-Z]:[/\\]/i.test(value) || value.startsWith('\\\\')
}

/**
 * Resolve a Workspace-relative path into the Host-facing spelling used by path operations.
 * @param cwd - Session Workspace root, when known.
 * @param path - absolute or Workspace-relative path; leading `./` segments are dropped when joining.
 * @returns an absolute path when a Workspace root is available, otherwise the original path.
 */
function resolveWorkspacePath(cwd: string | undefined, path: string): string {
  if (path.startsWith('/') || isWindowsStylePath(path))
    return path
  if (cwd === undefined || cwd === '')
    return path
  const separator = isWindowsStylePath(cwd) && cwd.includes('\\')
? '\\'
: '/'
  const base = cwd.replace(/[/\\]+$/, '')
  const relative = path.replace(/^(?:\.?[/\\])+/, '')
  return `${base}${separator}${relative}`
}

/**
 * The address for a path as a caller holds it: ALWAYS session-scoped. The
 * address carries the absolute path whenever one is known, so it names the
 * same file after the Session's directory moves: an absolute path is kept, and
 * a relative path is joined to `cwd`. (Mirror of `fileAddressFor` in DSH
 * 0.4.0-rc.1, which no longer produces the `absolute` scope, though such
 * addresses still parse.)
 * @param sessionId - the session the path is read in.
 * @param cwd - that session's workspace root, when known.
 * @param path - absolute or workspace-relative path, either separator spelling.
 * @param hostId - non-local execution host identifier; omit for the local filesystem.
 * @returns the `dsh-resource://file/…` address.
 */
export function fileAddressFor(sessionId: string, cwd: string | undefined, path: string, hostId?: string): string {
  return sessionFileAddress(sessionId, resolveWorkspacePath(cwd, path), hostId)
}

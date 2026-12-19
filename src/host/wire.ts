import type { ClueErrorCategory } from '../clues/error.ts'
/**
 * Wire helpers for the /sidebar JSON API: bounded body reading, response
 * writing, and the shared error envelope. Every API method returns
 * `{ok: true, value}` on success and `{ok: false, error: {code, message}}`
 * (HTTP 4xx/5xx matching the code) on failure.
 */
import type { SidebarHttpRequest, SidebarHttpResponse } from '../shared/context-types.ts'
// This is the shared clue-error module, externalized from the host bundle onto
// the public `./clues` artifact (see tsdown.config.ts): the host and external
// source plugins must share ONE ClueError class, or `instanceof` loses the
// category.
import { ClueError } from '../clues/error.ts'
import { MAX_EDITABLE_BYTES } from '../shared/editor-limits.ts'
// Value import for the error-class branch in writeError. git.ts imports only
// node builtins, so this introduces no cycle; wire.ts is host-half only and is
// never reachable from the browser bundle.
import { GitCommandError } from './git/git.ts'

/** Machine-readable error codes of the sidebar API. */
export type SidebarErrorCode
  = | 'bad-request'
    | 'not-found'
    | 'forbidden'
    | 'method-error'
    | 'too-large'
    | 'unavailable'
    | 'fs-error'
    | 'fs-directory'
    | 'fs-conflict'
    | 'git-error'
    | 'graph-stale'
    | 'graph-limit'
    | 'git-suggest-empty'
    | 'git-suggest-error'
    | 'job-error'
    | 'team-error'
    | 'team-conflict'
    | 'selection-error'
    | 'subagents-unavailable'
    | 'settings-rejected'
    | 'settings-conflict'
    | 'internal'

/** One API failure with its wire code and HTTP status. */
export class SidebarError extends Error {
  constructor(
    readonly code: SidebarErrorCode,
    message: string,
    readonly status = 400,
    /** Optional structured context carried alongside the code. */
    readonly meta?: Record<string, string>,
    /**
     * The original failure, when this error wraps one. Clue callers read the
     * same errno from it (a `permission-denied` must not degrade to `failed`
     * just because a shared helper wrapped the OS error).
     */
    cause?: unknown,
  ) {
    super(message, cause === undefined
      ? undefined
      : { cause })
  }
}

/** Body size bound of one ordinary JSON request (defense against unbounded reads). */
const MAX_BODY_BYTES = 1 << 20

/**
 * JSON body bound of `clues.saveEdit`.
 *
 * The clue edit document travels as JSON (`{ format, data, baseRevision }`)
 * while the editable text itself is allowed up to {@link MAX_EDITABLE_BYTES}
 * (the S6 source editor's limit, the same one `clues.loadEdit` enforces). A
 * 1 MiB JSON envelope would therefore make files between 1 and 5 MiB
 * loadable but unsaveable. JSON string escaping can expand one byte up to six
 * (`\u0000`-style control escapes), so the transport bound covers that worst
 * case plus 64 KiB of envelope overhead (format/revision/escaping of the
 * surrounding JSON, not a second document). This is a sanity guard, NOT a
 * product limit: the source enforces the editable size on the ENCODED document
 * before it writes anything.
 */
export const MAX_CLUE_SAVE_BODY_BYTES = MAX_EDITABLE_BYTES * 6 + (64 << 10)

/**
 * Read and parse the JSON request body (bounded; malformed → bad-request).
 *
 * @param req - the request face (async-iterable body).
 * @param limit - maximum accepted body size in bytes; the dispatcher raises it
 *   only for `clues.saveEdit` (see {@link MAX_CLUE_SAVE_BODY_BYTES}).
 * @param onBytes - optional per-chunk observer of the cumulative size. Callers
 *   that must account for a LARGE body before the whole read finishes (the
 *   Side Chat image admission gate) use it; a throw from the callback aborts
 *   the read and propagates like any other route failure.
 */
export async function readJsonBody(
  req: SidebarHttpRequest,
  limit = MAX_BODY_BYTES,
  onBytes?: (total: number) => void,
): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    // The structural request yields string | Uint8Array; Buffer.from accepts
    // both (and the real runtime chunks are node Buffers anyway).
    const buffer = Buffer.from(chunk)
    total += buffer.length
    if (total > limit) {
      throw new SidebarError('too-large', 'request body too large', 413)
    }
    onBytes?.(total)
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '')
    return {}
  try {
    return JSON.parse(text) as unknown
  }
  catch {
    throw new SidebarError('bad-request', 'request body is not valid JSON')
  }
}

/**
 * Read a raw text request body (the editor save route).
 *
 * JSON framing was what capped a save at {@link MAX_BODY_BYTES}: the whole
 * document had to be string-escaped into one JSON payload, so a file the
 * editor could legitimately open could not be written back. The save route
 * therefore takes the document as the raw body.
 *
 * `limit` is a server-side sanity guard rather than a product limit — the UI
 * cannot produce more than the editable size — because the encoding transform
 * the caller runs afterwards needs the document as one string.
 *
 * @param req - the request face (async-iterable body).
 * @param limit - maximum accepted body size in bytes.
 * @returns the body decoded as UTF-8.
 * @throws {SidebarError} too-large beyond the limit, bad-request on invalid UTF-8.
 */
export async function readTextBody(req: SidebarHttpRequest, limit: number): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk)
    total += buffer.length
    if (total > limit) {
      throw new SidebarError('too-large', `request body exceeds the ${limit} byte limit`, 413)
    }
    chunks.push(buffer)
  }
  // `fatal` so a body that is not valid UTF-8 is refused instead of silently
  // becoming replacement characters in the saved file.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  }
  catch {
    throw new SidebarError('bad-request', 'request body is not valid UTF-8')
  }
}

/** Write a JSON response with the given status. */export function writeJson(res: SidebarHttpResponse, status: number, body: unknown): void {
  // The response may already be committed by one of the raw byte routes (a
  // file stream that failed mid-flight): `writeHead` would then throw
  // ERR_HTTP_HEADERS_SENT, and the route's catch block would turn a merely
  // truncated download into a crashed request. There is nothing left to say to
  // the client once the status line is out — tear the socket down instead.
  if (res.headersSent === true) {
    res.destroy?.()
    return
  }
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(payload)
}

/** Write the success envelope. */
export function writeOk(res: SidebarHttpResponse, value: unknown): void {
  writeJson(res, 200, { ok: true, value })
}

/**
 * HTTP status of one clue failure category. The clue surface keeps its own
 * machine-readable categories on the wire (the client branches on them), so
 * this is only the transport-level status; no original stdout/token ever
 * reaches it (the service's normalization guarantees that).
 */
export function clueStatusOf(category: ClueErrorCategory): number {
  switch (category) {
    case 'not-found':
    case 'source-missing': return 404
    case 'auth-required':
    case 'permission-denied': return 403
    case 'rate-limited': return 429
    case 'conflict': return 409
    case 'cancelled': return 499
    case 'timeout': return 504
    case 'dependency-missing':
    case 'dependency-incompatible': return 503
    case 'unsupported':
    case 'invalid-request': return 400
    case 'failed': return 500
  }
}

/** Write the failure envelope for any thrown value (unknown → internal 500). */
export function writeError(res: SidebarHttpResponse, error: unknown): void {
  if (error instanceof SidebarError) {
    writeJson(res, error.status, {
      ok: false,
      error: { code: error.code, message: error.message },
    })
    return
  }
  // Clue categories are their own wire codes: the client needs `conflict`,
  // `cancelled`, `source-missing` etc. to render the right sentence.
  if (error instanceof ClueError) {
    writeJson(res, clueStatusOf(error.category), {
      ok: false,
      error: { code: error.category, message: error.message },
    })
    return
  }
  // A git failure is a state/input problem the user caused (unknown ref, path
  // outside the repository, not a repository), not a plugin fault. Reporting it
  // as 500 "internal" reads as a crash and hides the localized not-a-repository
  // copy the client already knows how to render; `not-repo` carries its own
  // code (409) so that path is reachable at all.
  if (error instanceof GitCommandError) {
    const notRepo = error.code === 'not-repo'
    writeJson(res, notRepo ? 409 : 400, {
      ok: false,
      error: {
        code: notRepo ? 'not-repo' : 'git-error',
        message: error.message,
      },
    })
    return
  }
  const message = error instanceof Error
    ? error.message
    : String(error)
  writeJson(res, 500, {
    ok: false,
    error: { code: 'internal', message },
  })
}

/** Narrow an unknown payload value to a string, else throw bad-request. */
export function requireString(payload: unknown, key: string): string {
  const record = payload as Record<string, unknown> | null
  const value = record?.[key]
  if (typeof value !== 'string' || value === '') {
    throw new SidebarError('bad-request', `missing or invalid "${key}"`)
  }
  return value
}

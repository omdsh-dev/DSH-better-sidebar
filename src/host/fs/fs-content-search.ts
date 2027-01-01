/**
 * Host-side file-content search behind the Files panel's content mode
 * (issue #1498). It is deliberately separate from `fs.search`: name search
 * keeps its three-modality contract and plain-walk fallback, while content
 * search is a literal ripgrep scan whose only fallback is an explicit
 * "unavailable" failure (a missing engine must not look like "no matches").
 *
 * The search root is the session's resolved workspace (`cwdOf`), passed as
 * ripgrep's working directory; results are normalized to root-relative
 * '/'-separated paths. `explorerExclude` patterns are applied BEFORE the
 * result budgets inside the stream collector, so an excluded file neither
 * appears nor consumes one of the caller's rows. Skipped noise directories
 * (`SKIP_DIR_NAMES`), hidden files and `.gitignore` semantics live in
 * `rgContentArgv`; the child never follows symlinks and never writes.
 */
import type { ExcludeTest } from './exclude-patterns.ts'
import type { ContentSearchOptions, ContentSearchResult } from './search-engines.ts'
import { engineExcludeProbe } from './fs-search.ts'
import { debugLog } from './search-debug.ts'
import { runContentEngine, usableEngines } from './search-engines.ts'

/** Options of one `fs.searchContent` request (budgets are test seams). */
export interface FsContentSearchOptions {
  /** Matching-line cap (default 200 in search-engines.ts). */
  maxMatches?: number
  /** Matching-file cap (default 100). */
  maxFiles?: number
  /** Preview length cap in characters (default 240). */
  maxLineLength?: number
  /** Compiled explorerExclude probe (the host route compiles the wire list). */
  exclude?: ExcludeTest
  /** Cancellation: aborting kills the ripgrep child. */
  signal?: AbortSignal
}

/** Thrown when no verified ripgrep binary is usable for content search. */
export class ContentSearchUnavailableError extends Error {
  constructor(message = 'file content search requires a working ripgrep binary') {
    super(message)
    this.name = 'ContentSearchUnavailableError'
  }
}

/**
 * Search the workspace rooted at `root` for lines containing `query`
 * (case-insensitive literal text). A blank/whitespace query matches nothing
 * without touching the engine; a missing/failed ripgrep surfaces as an error
 * instead of an empty result.
 */
export async function searchFileContents(
  root: string,
  query: string,
  opts: FsContentSearchOptions = {},
): Promise<ContentSearchResult> {
  const needle = query.trim()
  if (needle === '')
    return { files: [], truncated: false }
  const started = performance.now()
  const probes = await usableEngines()
  const probe = probes.find(candidate => candidate.engine === 'rg')
  if (probe === undefined)
    throw new ContentSearchUnavailableError()
  const exclude = opts.exclude === undefined
    ? undefined
    : engineExcludeProbe(root, opts.exclude)
  const options: ContentSearchOptions = {
    ...(opts.maxMatches === undefined
      ? {}
      : { maxMatches: opts.maxMatches }),
    ...(opts.maxFiles === undefined
      ? {}
      : { maxFiles: opts.maxFiles }),
    ...(opts.maxLineLength === undefined
      ? {}
      : { maxLineLength: opts.maxLineLength }),
    ...(exclude === undefined
      ? {}
      : { excludePath: exclude }),
    ...(opts.signal === undefined
      ? {}
      : { signal: opts.signal }),
  }
  try {
    const result = await runContentEngine(probe, root, needle, options)
    debugLog(`[dsh-search] engine=rg-content bin=${probe.binary} query="${needle}" files=${result.files.length} truncated=${result.truncated} ${(performance.now() - started).toFixed(0)}ms`)
    return result
  }
  catch (error) {
    const reason = error instanceof Error
      ? error.message
      : String(error)
    debugLog(`[dsh-search] engine=rg-content bin=${probe.binary} query="${needle}" failed: ${reason} ${(performance.now() - started).toFixed(0)}ms`)
    throw error
  }
}

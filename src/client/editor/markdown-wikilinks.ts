/**
 * Obsidian-style wikilinks in the markdown preview (issue #1508).
 *
 * Two syntaxes are handled, ONLY for the preview source (the editor draft and
 * saved bytes are never touched):
 *  - `![[diagram.png]]` / `![[diagram.png|alias]]` — a local image embed. The
 *    target is resolved through the existing workspace file search
 *    (`api.fsSearch`, the same budgeted name/path lookup as the explorer
 *    search) and emitted as an ordinary markdown image, so the enclosing
 *    surface's `pathImages` vocabulary (markdown-images.ts) serves it through
 *    the exact same browser / desktop media pipeline as `![...](...)`;
 *  - `[[Note]]` / `[[Note|alias]]` / `[[Note#Heading]]` — a markdown note link.
 *    `Note` resolves to a unique `Note.md` (or `Note.markdown`) in the
 *    workspace; the result becomes an ordinary `[label](path)` link and goes
 *    through the existing MarkdownDelegateProvider → local-link rewrite →
 *    sidebar file-open path (heading fragments included when the target has
 *    one).
 *
 * Resolution is a NAME lookup for bare names and a direct path stat for paths
 * carrying a separator (workspace-root-relative first, document-directory
 * relative when dot-anchored or as a fallback). The host search is bounded by
 * its own budget and noise-directory skips, and is only called for the unique
 * references of a markdown preview while that preview is visible. No full
 * file tree is walked client-side.
 *
 * Safety rules:
 *  - fenced code blocks and inline code spans are masked first;
 *  - a wikilink immediately preceded by an odd run of backslashes is left
 *    verbatim;
 *  - missing files, multiple same-basename matches, a truncated search or a
 *    failed search never throw and leave the original token literal;
 *  - remote/scheme URLs, queries and non-image embeds (`![[Note]]` is
 *    transclusion, not a supported image) stay literal;
 *  - only bare-image extensions png/jpg/jpeg/gif/svg/webp are embeds.
 */
import type { SessionScope } from '../shell/api.ts'
import { baseName, isAbsolutePath, resolveSidebarPath } from '../explorer/paths.ts'
import { api } from '../shell/api.ts'
import { maskCodeRegions } from './markdown-code.ts'
import { normalizeLocalPath } from './markdown-images.ts'

/** Which wikilink spelling a reference uses. */
export type WikilinkKind = 'embed' | 'link'

/**
 * One distinct resolution question in a markdown preview. `key` is the map key
 * the rewriter looks up; `target` is the image path for an embed or the note
 * path (with its markdown extension) for a link.
 */
export interface WikilinkRequest {
  readonly key: string
  readonly kind: WikilinkKind
  readonly target: string
}

/** Resolution key → local absolute path. Missing keys stay literal. */
export type WikilinkResolutions = ReadonlyMap<string, string>

/** The `fs.search` answer subset the resolver consumes. */
export interface WikilinkSearchResult {
  readonly matches: readonly string[]
  readonly dirs: readonly string[]
  readonly truncated: boolean
}

/** Injectable search face (`api.fsSearch` in production, a fake in specs). */
export type WikilinkSearch = (
  scope: SessionScope,
  query: string,
  signal?: AbortSignal,
) => Promise<WikilinkSearchResult>

/** Inputs for resolving one preview's wikilink requests. */
export interface ResolveWikilinksOptions {
  readonly scope: SessionScope
  /** The rendered markdown document's path (the relative-path base). */
  readonly docPath: string
  /** Defaults to `api.fsSearch`. */
  readonly search?: WikilinkSearch
  readonly signal?: AbortSignal
}

/** A wikilink token after masking/stripping: both spellings share this shape. */
interface ParsedWikilink {
  readonly key: string
  readonly kind: WikilinkKind
  readonly target: string
  readonly label: string
  readonly heading: string
}

/** The shared empty answer: a preview with no resolved wikilinks. */
export const EMPTY_RESOLUTIONS: WikilinkResolutions = new Map()

/** A complete wikilink on one line; the optional `!` marks an embed. */
const WIKILINK_RE = /(!?)\[\[([^[\]\r\n]+)\]\]/g
/** The image extensions Obsidian embeds as pictures in the scope of this issue. */
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|svg|webp)$/i
/** The markdown extensions the host's own file-link parser claims. */
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i
/** A URL scheme (`https:`, `data:`, `mailto:`); a drive letter is a path. */
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
const DRIVE_RE = /^[A-Z]:[\\/]/i
/** At most this many host searches in flight for one preview. */
const SEARCH_CONCURRENCY = 4

/** Whether a string contains a C0 control character or DEL. */
function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1F || code === 0x7F)
      return true
  }
  return false
}

/** Whether the token starting at `index` is escaped by an odd backslash run. */
function isEscaped(text: string, index: number): boolean {
  let slashes = 0
  for (let at = index - 1; at >= 0 && text.charCodeAt(at) === 92; at -= 1)
    slashes += 1
  return slashes % 2 === 1
}

/** True for a target the preview must never resolve (URL, query, control). */
function isUnsupportedTarget(target: string): boolean {
  return target === ''
    || target.startsWith('//')
    || target.startsWith('#')
    || target.includes('?')
    || hasControlChar(target)
    || (SCHEME_RE.test(target) && !DRIVE_RE.test(target))
    || target.includes('<')
    || target.includes('>')
}

/**
 * Parse one wikilink inner text (`!`/brackets already stripped) into its
 * resolution key and rendered label. Returns null for everything this feature
 * does not render (non-image embeds, remote targets, notes without a path).
 */
function parseWikilink(kind: WikilinkKind, inner: string): ParsedWikilink | null {
  const pipe = inner.indexOf('|')
  let left = inner
  let alias = ''
  if (pipe !== -1) {
    left = inner.slice(0, pipe)
    alias = inner.slice(pipe + 1)
  }
  left = left.trim()
  alias = alias.trim()
  if (alias.includes('<') || alias.includes('>'))
    return null
  if (kind === 'embed') {
    if (!IMAGE_EXT_RE.test(left) || left.includes('#') || isUnsupportedTarget(left))
      return null
    let label = baseName(left)
    if (alias !== '')
      label = alias
    return {
      key: `embed:${left}`,
      kind,
      target: left,
      label,
      heading: '',
    }
  }
  const hash = left.indexOf('#')
  let rawTarget = left
  let heading = ''
  if (hash !== -1) {
    rawTarget = left.slice(0, hash)
    heading = left.slice(hash + 1)
  }
  rawTarget = rawTarget.trim()
  heading = heading.trim()
  if (rawTarget === '' || isUnsupportedTarget(rawTarget) || hasControlChar(heading)
    || heading.includes('<') || heading.includes('>')) {
    return null
  }
  let target = rawTarget
  if (!MARKDOWN_EXT_RE.test(rawTarget))
    target = `${rawTarget}.md`
  let label = rawTarget
  if (alias !== '')
    label = alias
  else if (heading !== '')
    label = `${rawTarget} > ${heading}`
  return {
    key: `link:${target}`,
    kind,
    target,
    label,
    heading,
  }
}

/**
 * The distinct wikilinks of one markdown source that need a host lookup.
 * Code regions and escaped tokens are skipped, and references sharing a key
 * (same target, different aliases) are asked for once.
 */
export function collectWikilinkRequests(text: string): WikilinkRequest[] {
  if (text === '' || !text.includes('[['))
    return []
  const { masked } = maskCodeRegions(text)
  const requests = new Map<string, WikilinkRequest>()
  WIKILINK_RE.lastIndex = 0
  for (const match of masked.matchAll(WIKILINK_RE)) {
    const offset = match.index ?? 0
    if (isEscaped(masked, offset))
      continue
    let kind: WikilinkKind = 'link'
    if (match[1] === '!')
      kind = 'embed'
    const parsed = parseWikilink(kind, match[2] ?? '')
    if (parsed === null || requests.has(parsed.key))
      continue
    requests.set(parsed.key, {
      key: parsed.key,
      kind: parsed.kind,
      target: parsed.target,
    })
  }
  return Array.from(requests.values())
}

/** A path as a markdown angle destination: percent-encoded, `/` kept readable. */
function markdownDestination(path: string, heading: string): string {
  const encoded = encodeURIComponent(path).replace(/%2F/gi, '/')
  let fragment = ''
  if (heading !== '')
    fragment = `#${encodeURIComponent(heading)}`
  return `<${encoded}${fragment}>`
}

/** Escape the one markdown-significant character a label may carry. */
function markdownLabel(label: string): string {
  return label.replace(/\\/g, '\\\\')
}

/**
 * Rewrite resolved wikilinks in one markdown source into ordinary markdown
 * links/images. Pure and idempotent for the generated syntax (it contains no
 * `[[`), and a no-op without a resolution map, so the render path can always
 * use it even while the async lookup is pending or failed.
 */
export function rewriteMarkdownWikilinks(
  text: string,
  resolutions: WikilinkResolutions | undefined,
): string {
  if (text === '' || !text.includes('[[') || resolutions === undefined || resolutions.size === 0)
    return text
  const { masked, restore } = maskCodeRegions(text)
  WIKILINK_RE.lastIndex = 0
  const rewritten = masked.replace(
    WIKILINK_RE,
    (match: string, bang: string, inner: string, offset: number): string => {
      if (isEscaped(masked, offset))
        return match
      let kind: WikilinkKind = 'link'
      if (bang === '!')
        kind = 'embed'
      const parsed = parseWikilink(kind, inner)
      if (parsed === null)
        return match
      const resolved = resolutions.get(parsed.key)
      if (resolved === undefined)
        return match
      const destination = markdownDestination(resolved, parsed.heading)
      const label = markdownLabel(parsed.label)
      if (parsed.kind === 'embed')
        return `![${label}](${destination})`
      return `[${label}](${destination})`
    },
  )
  return restore(rewritten)
}

/** The default search face: the plugin's existing budgeted host file search. */
const defaultSearch: WikilinkSearch = (scope, query, signal) =>
  api.fsSearch(scope, query, undefined, signal)

/** The directory part of a path, with its trailing separator ('' when none). */
function directoryOf(path: string): string {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (at === -1)
    return ''
  return path.slice(0, at + 1)
}

/** Join a directory and a relative spelling with '/', normalized by the caller. */
function joinPath(directory: string, relative: string): string {
  if (directory === '')
    return relative
  return `${directory.replace(/[\\/]+$/, '')}/${relative}`
}

/** The absolute path of the rendered document, when its base is known. */
function absoluteDocPath(docPath: string, cwd: string | undefined): string | undefined {
  if (docPath === '')
    return undefined
  if (docPath === '~' || docPath.startsWith('~/') || docPath.startsWith('~\\'))
    return undefined
  if (isAbsolutePath(docPath))
    return normalizeLocalPath(docPath)
  if (cwd === undefined || cwd === '')
    return undefined
  return normalizeLocalPath(joinPath(cwd, docPath))
}

/** The accepted hit of a direct-path stat (exact, unambiguous, not a dir). */
function directHit(result: WikilinkSearchResult): string | undefined {
  if (result.truncated || result.matches.length !== 1)
    return undefined
  const match = result.matches[0]!
  if (result.dirs.includes(match))
    return undefined
  return normalizeLocalPath(match)
}

/**
 * Resolve one request to a local absolute path.
 * Bare names use the workspace NAME search and require exactly one basename
 * match. Paths with a separator stat the workspace-root candidate first, or
 * the document-directory candidate first for `./`/`../` spellings, falling
 * back to the other base.
 */
async function resolveRequest(
  request: WikilinkRequest,
  options: ResolveWikilinksOptions,
  search: WikilinkSearch,
): Promise<string | undefined> {
  const { scope, docPath, signal } = options
  const target = request.target.trim()
  if (isUnsupportedTarget(target) || signal?.aborted)
    return undefined
  const cwd = scope.cwd
  if (isAbsolutePath(target)) {
    const result = await search(scope, target, signal)
    return directHit(result)
  }
  if (!target.includes('/') && !target.includes('\\')) {
    if (cwd === undefined || cwd === '')
      return undefined
    const result = await search(scope, target, signal)
    if (result.truncated)
      return undefined
    const dirs = new Set(result.dirs)
    const wanted = baseName(target).toLowerCase()
    const matches = [
      ...new Set(result.matches.filter(match => !dirs.has(match)
        && baseName(match).toLowerCase() === wanted)),
    ]
    if (matches.length !== 1)
      return undefined
    return normalizeLocalPath(resolveSidebarPath(cwd, matches[0]!))
  }
  // A path with separators: a path lookup (the host stats the absolute target).
  const absoluteDoc = absoluteDocPath(docPath, cwd)
  let docDir: string | undefined
  if (absoluteDoc !== undefined)
    docDir = directoryOf(absoluteDoc)
  const docRelative = /^\.{1,2}[\\/]/.test(target)
  const candidates: string[] = []
  const add = (candidate: string | undefined): void => {
    if (candidate === undefined)
      return
    const normalized = normalizeLocalPath(candidate)
    if (!candidates.includes(normalized))
      candidates.push(normalized)
  }
  let rootCandidate: string | undefined
  if (cwd !== undefined && cwd !== '')
    rootCandidate = joinPath(cwd, target)
  let docCandidate: string | undefined
  if (docDir !== undefined)
    docCandidate = joinPath(docDir, target)
  if (docRelative) {
    add(docCandidate)
    add(rootCandidate)
  }
  else {
    add(rootCandidate)
    add(docCandidate)
  }
  for (const candidate of candidates) {
    if (signal?.aborted)
      return undefined
    const result = await search(scope, candidate, signal)
    const hit = directHit(result)
    if (hit !== undefined)
      return hit
  }
  return undefined
}

/**
 * Resolve every distinct wikilink request of one preview through the bounded
 * host search. Failures and aborts simply leave entries out of the map — the
 * rewriter then keeps those tokens literal.
 */
export async function resolveWikilinkRequests(
  requests: readonly WikilinkRequest[],
  options: ResolveWikilinksOptions,
): Promise<WikilinkResolutions> {
  const resolved = new Map<string, string>()
  if (requests.length === 0 || options.signal?.aborted)
    return resolved
  const search = options.search ?? defaultSearch
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      if (options.signal?.aborted)
        return
      const index = next
      next += 1
      if (index >= requests.length)
        return
      const request = requests[index]!
      try {
        const target = await resolveRequest(request, options, search)
        if (target !== undefined && !options.signal?.aborted)
          resolved.set(request.key, target)
      }
      catch {
        // A failed host search only means this token stays literal.
      }
    }
  }
  const workers: Promise<void>[] = []
  const count = Math.min(SEARCH_CONCURRENCY, requests.length)
  for (let workerIndex = 0; workerIndex < count; workerIndex += 1)
    workers.push(worker())
  await Promise.all(workers)
  return resolved
}

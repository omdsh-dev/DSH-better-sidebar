/**
 * React binding for one markdown preview's wikilink resolution (issue #1508).
 *
 * The preview renders immediately with whatever resolutions are already known
 * (usually none → the authored `[[...]]` text), then swaps in the resolved
 * images/links once the host's budgeted `api.fsSearch` answers. Work is scoped
 * to a visible preview: hidden tabs and edit/live modes issue no searches, and
 * unmount/abort cancels in-flight requests. Resolutions are keyed by the
 * session + workspace + document context, so a file switch never reuses another
 * document's paths while toggling preview/edit keeps the previous answer warm.
 */
import type { SessionScope } from '../shell/api.ts'
import type { WikilinkRequest, WikilinkResolutions } from './markdown-wikilinks.ts'
import { useEffect, useMemo, useState } from 'react'
import {
  collectWikilinkRequests,
  EMPTY_RESOLUTIONS,
  resolveWikilinkRequests,
} from './markdown-wikilinks.ts'

/** Inputs for the preview's wikilink hook. */
export interface MarkdownWikilinkOptions {
  /** True only while the markdown preview is mounted and actually visible. */
  readonly enabled: boolean
  readonly text: string
  readonly scope: SessionScope
  readonly docPath: string
}

interface ResolutionState {
  readonly context: string
  readonly resolutions: WikilinkResolutions
}

/** Shared empty request list: edit-mode keystrokes must not churn the effect. */
const EMPTY_REQUESTS: readonly WikilinkRequest[] = []

/**
 * Resolve the current preview's wikilinks asynchronously.
 * @param options - visibility gate, source text, workspace scope and doc path.
 * @returns the resolvable reference map for this exact context (empty until
 * the host answers).
 */
export function useMarkdownWikilinks(options: MarkdownWikilinkOptions): WikilinkResolutions {
  const { enabled, text, docPath } = options
  const { sessionId, cwd, repoRoot } = options.scope
  const scope = useMemo<SessionScope>(() => {
    const next: SessionScope = { sessionId }
    if (cwd !== undefined)
      next.cwd = cwd
    if (repoRoot !== undefined)
      next.repoRoot = repoRoot
    return next
  }, [sessionId, cwd, repoRoot])
  const requests = useMemo(() => {
    if (!enabled)
      return EMPTY_REQUESTS
    return collectWikilinkRequests(text)
  }, [enabled, text])
  const context = `${sessionId}\u0000${cwd ?? ''}\u0000${docPath}`
  const [state, setState] = useState<ResolutionState>({
    context,
    resolutions: EMPTY_RESOLUTIONS,
  })
  useEffect(() => {
    if (!enabled || requests.length === 0)
      return undefined
    let cancelled = false
    const controller = new AbortController()
    void resolveWikilinkRequests(requests, {
      scope,
      docPath,
      signal: controller.signal,
    }).then((resolutions) => {
      if (!cancelled)
        setState({ context, resolutions })
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [
    enabled,
    requests,
    scope,
    docPath,
    context,
  ])
  if (state.context === context)
    return state.resolutions
  return EMPTY_RESOLUTIONS
}

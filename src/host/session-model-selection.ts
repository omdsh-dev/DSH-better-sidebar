/**
 * The model route a session CURRENTLY runs, projected from its durable log.
 *
 * This is a mirror of the core `modelSelection` projection, kept host-side and
 * dependency-free so the selection-translation route can borrow the
 * conversation's live route without importing the session controller's
 * internals.
 *
 * It is NOT what `agent.options.provider/model` holds: those freeze the
 * creation-time deployment default and are never rewritten by a UI model
 * switch — the harness routes requests through the session-local selection
 * and its `agent/request` waterfall instead. Anyone inheriting "the parent's
 * current model" must read this projection; inheriting `parent.options`
 * verbatim silently ships the stale creation default (issue #368).
 */
export interface SessionLogEvent {
  type: string
  seq: number
  time: number
  data: unknown
}

/**
 * One model route as the durable log records it (a `model/selection` event
 *  payload, or the `request/header` config the request actually ran with).
 */
export interface SessionModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

function dataOf(event: SessionLogEvent): Record<string, unknown> {
  return event.data as Record<string, unknown>
}

function sameSelection(
  left: SessionModelSelection | undefined,
  right: SessionModelSelection | undefined,
): boolean {
  if (left === right)
    return true
  if (left === undefined || right === undefined)
    return false
  return left.provider === right.provider
    && left.model === right.model
    && left.reasoningEffort === right.reasoningEffort
}

/** Narrow one loose record into a model selection (non-empty strings only). */
function looseSelection(data: Record<string, unknown>): SessionModelSelection | undefined {
  const { provider, model, reasoningEffort } = data
  if (typeof provider !== 'string' || provider === '')
    return undefined
  if (typeof model !== 'string' || model === '')
    return undefined
  return {
    provider,
    model,
    ...(typeof reasoningEffort === 'string' && reasoningEffort !== ''
      ? { reasoningEffort }
      : {}),
  }
}

/**
 * The model selection a session currently runs, folded from its durable log.
 *
 * An explicit `model/selection` event stays PENDING until a same-route
 * `request/header` consumes it; the value the composer's model selector shows
 * is `pending ?? lastUsed`. A `request/header` contributes
 * provider/model/effort, EXCEPT when its effort is marked as an adapter default
 * (`adapterDefaults.reasoningEffort`) which the core selection getter
 * deliberately does not adopt as a sticky pick.
 * @param events - the session log events (oldest first).
 * @returns the route the session will request with, or undefined when the log
 *   records no selection yet.
 */
export function parentModelSelection(
  events: readonly SessionLogEvent[],
): SessionModelSelection | undefined {
  let pending: SessionModelSelection | undefined
  let lastUsed: SessionModelSelection | undefined
  for (const event of events) {
    if (event.type === 'model/selection') {
      const selection = looseSelection(dataOf(event))
      if (selection !== undefined)
        pending = selection
      continue
    }
    if (event.type !== 'request/header')
      continue
    const header = dataOf(event).header as {
      config?: unknown
      adapterDefaults?: { reasoningEffort?: boolean }
    } | undefined
    const config = header?.config
    if (config === null || typeof config !== 'object')
      continue
    const selection = looseSelection(config as Record<string, unknown>)
    if (selection === undefined)
      continue
    const isDefaultEffort = header?.adapterDefaults?.reasoningEffort === true
    lastUsed = {
      provider: selection.provider,
      model: selection.model,
      ...(!isDefaultEffort && selection.reasoningEffort !== undefined
        ? { reasoningEffort: selection.reasoningEffort }
        : {}),
    }
    if (sameSelection(pending, lastUsed))
      pending = undefined
  }
  return pending ?? lastUsed
}

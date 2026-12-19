import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Context } from '../../shared/context-types.ts'
import type { SidebarSettingsFace } from '../settings-face.ts'
import type { CommitModelRoute } from './commit-message.ts'
/**
 * Git path/parameter helpers and LLM-backed commit message suggestion helpers
 * used by the sidebar API dispatch table.
 */
import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import { LLM_REQUEST_SOURCE_KIND } from '../../shared/llm-request-source.ts'
import { requireAbsolute } from '../fs/fs-tree.ts'
import { resolveSessionPath } from '../session-path.ts'
import { requireString, SidebarError } from '../wire.ts'
import {
  cleanSuggestion,
  collectModelRoutes,

  defaultRouteOf,
  lowestReasoningEffortOf,
  parseModelRoute,
} from './commit-message.ts'
import * as git from './git.ts'

/** Optional repository selected by the Git panel when cwd is a container. */
export function selectedRepoOf(payload: unknown): string | undefined {
  const record = payload as { repoRoot?: unknown }
  if (record.repoRoot === undefined)
    return undefined
  return requireAbsolute(requireString(payload, 'repoRoot'))
}

/** One required 1-based line number of a `git blame -L` request. */
export function requireLineNumber(payload: unknown, key: string): number {
  const value = (payload as Record<string, unknown> | null)?.[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new SidebarError('bad-request', `"${key}" must be a positive integer line number`)
  }
  return value
}

/**
 * Resolve a path a GIT surface carried (git.blame, git.diff-head): the
 * session-relative interpretation wins when it names an existing path, with
 * the repository root as the fallback — git's own paths are repo-root
 * relative, so the root is a real fallback here, never a silent one for a
 * missing session file. File links do NOT come through here: `fs.read` and
 * `fs.readPage` resolve from the session cwd only, missing is missing.
 */
export async function resolveGitPath(cwd: string, raw: string, selected?: string): Promise<string> {
  if (isAbsolute(raw))
    return requireAbsolute(resolveSessionPath(cwd, raw))
  // Prefer the session-relative interpretation when it names an existing
  // path. Git status reports repository-root-relative names, but the sidebar
  // security boundary is the session workspace; this preference keeps files
  // inside a nested session readable without reopening the repository root.
  const sessionPath = requireAbsolute(join(cwd, raw))
  if (await stat(sessionPath).then(() => true).catch(() => false))
    return sessionPath
  const root = await git.repoRoot(cwd, selected).catch(() => cwd)
  return requireAbsolute(join(root, raw))
}

/**
 * Resolve a path a git status/diff ROW carried: the changes tree's rows and
 * every action they offer (the inline diff preview, and the destructive
 * discard). Git prints those paths RELATIVE TO THE REPO TOP LEVEL, which may
 * sit above the session cwd, and the client forwards them verbatim — so a
 * relative name ALWAYS joins the repository root. Joining the session cwd
 * first instead hit a same-named file in the subdirectory the session sits
 * in (#765: `git.discard` on the row `README.md` restored the `pkg/README.md`
 * one level down and left the root `README.md` — the file the row names —
 * dirty). Absolute paths pass through; a cwd outside any repository falls
 * back to itself, where the git command fails exactly as it did before.
 */
export async function resolveStatusPath(cwd: string, raw: string, selected?: string): Promise<string> {
  if (isAbsolute(raw))
    return requireAbsolute(resolveSessionPath(cwd, raw))
  const root = await git.repoRoot(cwd, selected).catch(() => cwd)
  return requireAbsolute(join(root, raw))
}

/**
 * Max providers / per-provider models the `git.models` catalog answers with.
 *  The catalog only feeds the Git card's pinned-model dropdown, so a huge
 *  deployment still resolves to a bounded, fast reply.
 */
export const MODEL_CATALOG_PROVIDER_LIMIT = 20
export const MODEL_CATALOG_MODEL_LIMIT = 50

/**
 * The Git card's plugin-owned settings key holding the pinned
 *  `provider/model` route ('' or absent = follow the conversation).
 */
const COMMIT_MODEL_SETTING_KEY = 'commitModel'

/**
 * The provider/model route the user PINNED for commit-message generation
 * (the Git card's settings write `pluginSettings.git.commitModel`). Absent,
 * empty or malformed means "follow the conversation" — a bad value must
 * never lock the feature out, it falls back.
 */
export function pinnedCommitRouteOf(getSettings: () => SidebarSettingsFace | undefined): CommitModelRoute | undefined {
  const value = getSettings()?.get().value
  if (value === null || typeof value !== 'object')
    return undefined
  const pluginSettings = (value as { pluginSettings?: unknown }).pluginSettings
  if (pluginSettings === null || typeof pluginSettings !== 'object')
    return undefined
  const blob = (pluginSettings as Record<string, unknown>).git
  if (blob === null || typeof blob !== 'object')
    return undefined
  return parseModelRoute((blob as Record<string, unknown>)[COMMIT_MODEL_SETTING_KEY])
}

/**
 * The provider/model route the CURRENT conversation runs on, read without
 * spawning anything: the live agent's own options are authoritative, and a
 * session that has not attached yet still carries its newest `request/header`
 * event (the record the agent loop writes). Undefined while neither is
 * available — a cold conversation with no request yet has no route to follow.
 */
export function conversationModelRoute(ctx: Context, sessionId: string): CommitModelRoute | undefined {
  const agents = ctx.get('agents') as { get: (id: string) => { options?: { provider?: unknown, model?: unknown } } | undefined } | undefined
  const options = agents?.get(sessionId)?.options
  if (options !== undefined
    && typeof options.provider === 'string' && options.provider !== ''
    && typeof options.model === 'string' && options.model !== '') {
    return { provider: options.provider, model: options.model }
  }
  const events = ctx.sessions.get(sessionId)?.snapshotEvents()
  // The newest route, through the same `request/header` reader the picker's
  // candidate list uses — the shape is parsed in exactly one place.
  return events === undefined
    ? undefined
    : collectModelRoutes(events, 1)[0]
}

/**
 * The harness's DEFAULT model route (settings namespace `agent-default-model`):
 * the route a brand-new conversation would use, so the suggestion still works
 * on a session that has not sent its first message (no `request/header` yet)
 * and in a deployment whose LLM adapters advertise no catalog.
 */
export function defaultModelRoute(ctx: Context): CommitModelRoute | undefined {
  const service = ctx.get('agentDefaultModel') as { currentSelection: () => unknown } | undefined
  return defaultRouteOf(service?.currentSelection())
}

/**
 * Output budget of one suggestion: enough for a subject plus a short body,
 *  and (with reasoning pinned to the lowest level) no more.
 */
const SUGGEST_MAX_TOKENS = 512

/**
 * Hard deadline of one suggestion (the panel shows the model as busy while
 *  it runs, so a stalled provider must not leave it spinning forever).
 */
const SUGGEST_TIMEOUT_MS = 30_000

/**
 * The LLM service surface this route uses (all optional: the service is a
 *  harness surface the plugin deliberately does not depend on).
 */
export interface LlmServiceFace {
  stream: (options: GenerateOptions) => AsyncIterable<StreamChunk>
  resolveModelInfo?: (provider: string, model: string) => Promise<unknown>
}

/**
 * The reasoning effort to request for one route: the LOWEST the model
 * advertises, or undefined when it advertises none. A one-line commit message
 * needs no deliberation, while a high default (the DeepSeek adapter defaults
 * to `high` unless the connection says otherwise) both delays the answer and
 * can consume the whole output budget, yielding an empty message.
 */
export async function commitReasoningEffort(
  llm: LlmServiceFace,
  route: CommitModelRoute,
): Promise<string | undefined> {
  if (llm.resolveModelInfo === undefined)
    return undefined
  const info = await Promise.resolve(llm.resolveModelInfo(route.provider, route.model))
    .catch(() => undefined)
  return lowestReasoningEffortOf((info as { reasoning?: { efforts?: unknown } } | undefined)?.reasoning?.efforts)
}

/**
 * One generation stream through the harness LLM service. The service is not
 * injected (the plugin must not require it), so it is read through `ctx.get`
 * and checked: a deployment without the LLM surface gets a clean 503 instead
 * of a TypeError. Chunks are assembled with the harness's own BlockAssembler
 * — the same chunk-to-message algorithm the agent loop uses.
 *
 * `sessionId` is the conversation this suggestion belongs to. The harness
 * forwards it to the adapter as transport metadata, and some providers route
 * on it: opencode.ai's gateway rejects a request without the
 * `x-opencode-session` header that the pi-ai adapter only emits when the
 * field is present (#1278). The official auxiliary calls
 * (`dsh-session-title-llm`) pass it for the same reason.
 */
export async function streamCommitMessage(
  ctx: Context,
  route: CommitModelRoute,
  sessionId: string,
  system: string,
  user: string,
): Promise<string> {
  const llm = ctx.get('llm') as LlmServiceFace | undefined
  if (llm === undefined) {
    throw new SidebarError('git-suggest-error', 'the harness LLM service is unavailable', 503)
  }
  // Reasoning capability is read from the model itself: requesting an effort
  // a non-reasoning model does not support is rejected by the harness
  // (UNSUPPORTED_REASONING_EFFORT), so the field is omitted in that case.
  const effort = await commitReasoningEffort(llm, route)
  const assembler = new BlockAssembler()
  try {
    for await (const chunk of llm.stream({
      provider: route.provider,
      model: route.model,
      // Branded at the type level only: the route already carries the plain
      // session id string the request arrived with.
      sessionId: sessionId as GenerateOptions['sessionId'],
      messages: [
        createUserMessage({
          content: [
            { type: 'text', text: user },
          ],
          // The plugin's producer-owned source kind (0.1.7 removed the shared
          // `plugin` catch-all): see LLM_REQUEST_SOURCE_KIND.
          source: { kind: LLM_REQUEST_SOURCE_KIND, form: 'catalog' },
        }),
      ],
      system,
      maxTokens: SUGGEST_MAX_TOKENS,
      signal: AbortSignal.timeout(SUGGEST_TIMEOUT_MS),
      ...(effort === undefined
        ? {}
        : { reasoningEffort: effort as GenerateOptions['reasoningEffort'] }),
    })) {
      assembler.push(chunk)
    }
  }
  catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new SidebarError(
        'git-suggest-error',
        `the model did not answer within ${Math.round(SUGGEST_TIMEOUT_MS / 1000)}s`,
        504,
      )
    }
    throw error
  }
  const message = cleanSuggestion(assembler.blocks()
    .map(block => (block.type === 'text'
      ? block.text
      : ''))
    .join(''))
  if (message === '') {
    // The finish reason separates "the model stopped without text" (often a
    // reasoning model that spent its budget thinking) from a transport
    // failure, so the panel's error line stays actionable. A FAILING finish
    // also carries the provider's own text in `failure.message`; dropping it
    // left every rejected request reading `finish=error` and nothing else, so
    // the user could not even tell a missing routing header from a bad key
    // (#1278).
    const finish = assembler.finish as
      | { kind?: unknown, failure?: { message?: unknown } }
      | undefined
    const kind = typeof finish?.kind === 'string'
      ? finish.kind
      : 'unknown'
    const failure = typeof finish?.failure?.message === 'string'
      ? finish.failure.message.trim()
      : ''
    throw new SidebarError(
      'git-suggest-error',
      `the model returned an empty message (finish=${kind}${failure === ''
        ? ''
        : `: ${failure}`})`,
      500,
    )
  }
  return message
}

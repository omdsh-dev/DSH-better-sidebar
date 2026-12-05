/**
 * Side Chat routes of the /sidebar JSON API ('sidechat.start' /
 * 'sidechat.prompt' / 'sidechat.cancel' / 'sidechat.dispose' /
 * 'sidechat.info' / 'sidechat.events').
 *
 * A side thread is a child session the plugin creates ITSELF with a custom
 * seed — the parent's full event log up to the click moment, honestly closed
 * at an in-progress turn (see sidechat-core.ts). The child is marked
 * `origin: 'subagent'` so the main session list hides it, and EVERY
 * operation goes through these routes because the generic session RPCs are
 * fenced away from subagent-origin identities (the api-remotes
 * agent-lookup ownership fence). No DSH source is touched:
 *
 * - creation uses the public AgentRegistry.create seam (the same one
 *   api-proxy's session.fork and the subagent fork provider use), with the
 *   parent's preset composition and provider/model selection so the child's
 *   first request shares the parent's token prefix (provider-side prefix
 *   cache reuse);
 * - the first prompt (boundary + question) and every follow-up are admitted
 *   with the stock `agent.followup`;
 * - a cold thread (DSH restart, or a closed thread) is resumed with
 *   AgentRegistry.resume, composing the preset the child recorded.
 */
import type { ImageAttachmentRef, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { parseSidechatPrompt, sidechatAdmissionError, sidechatAttachments, sidechatImageLimits } from './sidechat-image-admission.ts'
import { randomUUID } from 'node:crypto'
import { createUserMessage, ReasoningEffortId, type ContentBlock, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import {
  installModelSelection,
  type Agent,
  type AgentSetup,
  type CreateAgentOptions,
  type ResumeAgentOptions,
} from '@deepseek-ai/dsh-agent'
import { snapshotSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import type { Context as CordisContext } from '@deepseek-ai/cordis'
import type { SessionEvent, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type {
  Context,
  SidebarAgentPresetsService,
  SidebarSessionPersistenceService,
  SidebarSessionTitleService,
} from './context-types.ts'
import {
  boundaryDelivered,
  coldPendingMessages,
  buildSidechatInheritance,
  effectiveModelSelection,
  inheritedPendingIds,
  liveEventsOf,
  parentModelSelection,
  pendingInputId,
  pendingInputs,
  resolvePresetId,
  SIDE_BOUNDARY_PREFIX,
  SIDE_BOUNDARY_PROMPT,
  SIDE_INJECTION_SOURCE_KIND,
  SIDE_NEW_THREAD_TITLE,
  sideLabel,
  type SeedEvent,
  type SidechatLiveEvent,
  type SidechatLogEvent,
  type SidechatModelCatalog,
  type SidechatModelSelection,
  type SidechatPendingInput,
  type SidechatThreadInfo,
  sidechatForkPoint,
  threadOwnLogEvents,
  type SidechatForkPoint,
} from './sidechat-core.ts'
import type { AssistantLiveBuffer } from './assistant-live.ts'
import { resolveSidebarConfig, type ResolvedSidebarConfig } from './config.ts'
import { requireString, SidebarError } from './wire.ts'
import { readPersistedSession } from './session-store.ts'

/**
 * DSH 0.2.2 fork-adoption metadata. Keep the local structural extension so
 * this plugin can still typecheck against the published host peer while the
 * field is rolling through the DSH release line.
 */
type SidechatForkSource = Readonly<{
  readonly sessionId: SessionId
  readonly boundary: number | null
}>
type SidechatCreateAgentOptions = Omit<CreateAgentOptions, 'meta'> & {
  readonly meta: NonNullable<CreateAgentOptions['meta']> & { readonly forkSource?: SidechatForkSource }
}

/**
 * The plugin's producer-owned message source kind. Message sources are a
 * merge-extensible sum type — DSH 0.1.7 has no shared catch-all `plugin`
 * kind, so every producer declares its own in its own module (the same
 * `declare module` seam dsh-time-context / dsh-tmux-context use). The kind
 * itself is {@link SIDE_INJECTION_SOURCE_KIND}: exactly the `plugin:<name>`
 * value DSH's own v3→v4 migration derives for the rows this plugin wrote
 * under 0.1.6, so old and new logs carry one shape.
 */
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Side-chat context injection (boundary prompt + parked in-progress snapshot). */
    'dsh-better-sidebar': { kind: typeof SIDE_INJECTION_SOURCE_KIND }
  }
}

/**
 * The session-local model selection event. Its owning package
 * (`dsh-api-session-controller`) is not a plugin dependency, but the event is
 * part of the durable session format the plugin must write to change a
 * thread's model the way the host's own composer does — so the key is
 * declared here with the exact shape that package's own projection folds
 * (provider, model, optional branded effort).
 */
declare module '@deepseek-ai/dsh-session' {
  interface SessionEventMap {
    /** Session-local model selection for the next request. */
    'model/selection': {
      provider: string
      model: string
      reasoningEffort?: ReasoningEffortId
    }
  }
}

/** The Side Chat routes of the sidebar API (wire method names). */
export interface SidechatRoutes {
  /** Create a side thread child seeded with the parent's log up to now.
   *  `question` is optional: empty creates an EMPTY thread (Codex-style
   *  immediate create); the first `sidechat.prompt` then carries the
   *  boundary + snapshot and earns the thread its real label. */
  'sidechat.start'(payload: unknown): Promise<{ childId: string }>
  /** Deliver one follow-up message to a thread (live, or cold-resumed). */
  'sidechat.prompt'(payload: unknown): Promise<{ accepted: true; messageId: string }>
  /** Abort the thread's running turn (queued work is preserved). */
  'sidechat.cancel'(payload: unknown): Promise<{ accepted: true }>
  /** Release the thread's live agent (session and history stay persisted). */
  'sidechat.dispose'(payload: unknown): Promise<{ accepted: true }>
  /** Live state + the thread's EFFECTIVE model route and preset. */
  'sidechat.info'(payload: unknown): Promise<SidechatThreadInfo>
  /** The thread's OWN transcript events, seed-cut host-side (the inherited
   *  parent log never crosses the wire); `afterSeq` narrows the response to
   *  the delta beyond it (poll tail). `live` carries the thread's in-flight
   *  model deltas, which DSH 0.1.5 publishes outside the session log — it is
   *  the CURRENT attempt's rows on every poll, never a delta. `pending` is
   *  the thread's live UNCLAIMED inbox in claim order: accepted input that
   *  has not reached the log yet, so the transcript can show it instead of
   *  looking dead until a claim logs it. */
  'sidechat.events'(payload: unknown): Promise<{
    events: SidechatLogEvent[]
    live: SidechatLiveEvent[]
    pending: SidechatPendingInput[]
    /** The FIRST pull of a seeded thread also says where it forked off the
     *  parent conversation (the tail the route cut away). Additive. */
    fork?: SidechatForkPoint
  }>
  /** Drop one unclaimed inbox message, or the whole queue when `messageId` is
   *  omitted. A cold thread has nothing live to drop and answers `removed: 0`. */
  'sidechat.dequeue'(payload: unknown): Promise<{ accepted: true; removed: number }>
  /** The host model catalog the composer itself lists (degraded to
   *  `available: false` when the host exposes no such service). */
  'sidechat.models'(payload: unknown): Promise<SidechatModelCatalog>
  /** Install one model selection on the thread: durably logged as
   *  `model/selection` (the host's own commit shape) and applied to the next
   *  request through the agent-scoped selection the host installs for its
   *  composer. */
  'sidechat.model'(payload: unknown): Promise<{ accepted: true; selection: SidechatModelSelection }>
}

/** Head cap of one `sidechat.events` response (the ceiling the old
 *  client-side walk could load: 40 pages × 200 events). A pathological
 *  thread beyond it renders its tail window — the same degradation the
 *  capped walk had, never a failed poll. */
const EVENTS_CAP = 8_000

/** Per-activation disposers of created thread agents (the dispose route
 *  releases them; the session and its history always stay persisted). */
const threadDisposers = new Map<string, () => Promise<void>>()

/** The in-progress-turn snapshot captured at creation of an EMPTY thread,
 *  waiting to ride the first prompt (lost on a host restart — the boundary
 *  prompt is then delivered alone, a logged degradation). */
const pendingSnapshots = new Map<string, string>()

/** One live agent's model seam (`agent.model`). DSH 0.2.2 replaced the
 *  installable `ModelSelectionRef` with an agent-owned `AgentModel` whose
 *  `select()` records the choice durably and applies it to the next step, so
 *  the plugin no longer installs anything: it holds the agent's own handle.
 *  The map only remembers which threads this module has already claimed, so a
 *  resumed thread is not re-seeded from a stale log every route. */
type AgentModelHandle = Agent['model']
const threadModelRefs = new Map<string, AgentModelHandle>()

/** The host model catalog service's structural face (dsh-api-session-controller
 *  is not a plugin peer; only `modelCatalog()` is read, and its shape is
 *  mirrored by {@link SidechatModelCatalog}). */
interface SidebarModelCatalogService {
  modelCatalog(): Promise<unknown>
}

/** The host LLM service's structural face: the same call-config resolution the
 *  controller's own `selectModel` validates with. */
interface SidebarLlmService {
  resolveModelInfo?(provider: string, model: string): Promise<{ inputModalities?: readonly string[] }>
  resolveCallConfig?(request: {
    provider: string
    model: string
    reasoningEffort?: ReturnType<typeof ReasoningEffortId>
  }): Promise<unknown>
}

/** Build the setup every side thread shares: mount the preset (when one
 *  resolved) and install the host's model-selection pre-step listener.
 *
 *  0.2.2 moved ROUTING onto the agent's own `AgentModel`, but the
 *  `[model changed: …]` notice is still appended by the listener
 *  `installModelSelection` registers, and the host installs it in every one of
 *  its own setups (`api-session-controller`'s composeAgent, `dsh-acp`,
 *  `dsh-headless`). The 0.2.2 adaptation dropped it here (#1134), so the next
 *  model kept answering as if the turns above had used its own route. Install
 *  once per agent, before `presets.mount` — the host's order. */
function threadSetup(mount?: (agentCtx: CordisContext) => Promise<void>): AgentSetup {
  return async (agentCtx: CordisContext) => {
    installModelSelection(agentCtx)
    if (mount !== undefined) await mount(agentCtx)
  }
}

/** Resolve the parent's preset and build the child's composition setup
 *  (mirror of api-proxy's composeAgent: preset mount + model-selection install,
 *  while the child carries the parent's provider/model in agentOptions). */
async function composeChildSetup(
  ctx: Context,
  presetId: string | undefined,
): Promise<{ agentPreset?: string; setup: AgentSetup }> {
  const presets = ctx.get('agentPresets') as SidebarAgentPresetsService | undefined
  if (presets === undefined) {
    return { setup: threadSetup() }
  }
  const resolved = await presets.resolve(presetId)
  return {
    agentPreset: resolved.id,
    setup: threadSetup(async (agentCtx) => { await presets.mount(agentCtx, resolved.id) }),
  }
}

/** Build the cold-resume setup from the thread's PERSISTED record (the
 *  recorded preset wins, newest selection event first). */
async function composePersistedSetup(
  ctx: Context,
  childId: string,
): Promise<AgentSetup> {
  const persistence = ctx.get('sessionPersistence') as SidebarSessionPersistenceService | undefined
  if (persistence === undefined) {
    return threadSetup()
  }
  const inspected = await readColdThreadSession(persistence, childId)
  const presetId = resolvePresetId(inspected.header, inspected.events)
  const presets = ctx.get('agentPresets') as SidebarAgentPresetsService | undefined
  if (presets === undefined || presetId === undefined) {
    return threadSetup()
  }
  const resolved = await presets.resolve(presetId)
  return threadSetup(async (agentCtx) => { await presets.mount(agentCtx, resolved.id) })
}

/** One text-block prompt (the thread boundary + question, or a follow-up). */
function textPrompt(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

function tryRenameThread(ctx: Context, agent: Agent, label: string): void {
  const titles = ctx.get('sessionTitle') as SidebarSessionTitleService | undefined
  try { titles?.rename(agent.session, label) } catch { return }
}

/** Admit one user message to a live agent through the stock followup path. */
function admitFollowup(agent: Agent, blocks: ContentBlock[]): string {
  const message: UserMessage = createUserMessage({ content: blocks, source: { kind: 'user' } })
  agent.followup(message)
  return message.id
}

/**
 * Deliver the thread's FIRST contact as TWO log-separated messages: the
 * boundary prompt (+ the parked in-progress snapshot) rides `agent.inject`
 * — queued model-facing context that does NOT wake the driver and is
 * claimed FIRST at the opening step (Inbox.claim drains next-step before
 * next-turn) — and the user's question is the follow-up that wakes it. The
 * log therefore records two user/message events (injection, then question)
 * instead of one wrapped blob: the transcript shows the question as a user
 * bubble and collapses the injection as a context row. The injection source
 * carries the plugin's producer-owned kind (`plugin:dsh-better-sidebar` —
 * session format v4 refuses the retired bare `kind: 'plugin'`) so recognition
 * is structural; its text still opens with SIDE_BOUNDARY_PREFIX, keeping
 * boundaryDelivered intact.
 */
function admitFirstContact(agent: Agent, injectionText: string, content: string | ContentBlock[]): string {
  const boundary = createUserMessage({ content: textPrompt(injectionText), source: { kind: SIDE_INJECTION_SOURCE_KIND } })
  agent.inject(boundary)
  try {
    return admitFollowup(agent, typeof content === 'string' ? textPrompt(content) : content)
  } catch (error) {
    agent.inbox.remove(boundary.id)
    throw error
  }
}

/** The live thread agent, or undefined (cold — the caller resumes). */
function liveThreadAgent(ctx: Context, childId: string): Agent | undefined {
  const agents = ctx.get('agents') as { get(id: string): Agent | undefined } | undefined
  return agents?.get(childId)
}

/**
 * The host's session-controller face, read STRUCTURALLY (the plugin never
 * imports host types): `resolveAgent` resumes a stored session into a live
 * agent, or reports a Session-domain failure instead of throwing.
 */
interface SessionControllerFace {
  resolveAgent?: (sessionId: string) => Promise<{ agent?: unknown; error?: unknown } | undefined>
}

/**
 * The parent agent a side thread inherits from.
 *
 * A stored conversation opened from the sidebar has history but no live agent —
 * no turn has run since the process started — and "absent from the LIVE
 * registry" is not "not running": the host can resume it, and that is exactly
 * what the session controller exposes. So the live registry stays the fast path
 * (and is never second-guessed when it answers), and only a miss asks the
 * controller. Anything short of `{ agent }` — a composition with no controller,
 * a resume that throws, or a Session-domain `{ error }` — is reported as "not
 * running", the failure this path has always produced.
 * @param ctx - host plugin context.
 * @param sessionId - the parent session the thread forks from.
 * @returns the parent agent, or undefined when it cannot be obtained.
 */
async function parentAgentOf(ctx: Context, sessionId: string): Promise<Agent | undefined> {
  const live = liveThreadAgent(ctx, sessionId)
  if (live !== undefined) return live
  const controller = ctx.get('sessionController') as SessionControllerFace | undefined
  const resolve = controller?.resolveAgent
  if (typeof resolve !== 'function') return undefined
  try {
    const resolved = await resolve(sessionId)
    const agent = resolved?.agent
    return agent === undefined || agent === null ? undefined : agent as Agent
  } catch {
    // A resume failure is not an agent: keep the honest "not running".
    return undefined
  }
}

/**
 * The host's lightweight stored-session observation (`sessionPersistence.stat`),
 * read structurally: the plugin's own mirror of the service only models the
 * handle API, and a host without `stat` must degrade to an uncached read rather
 * than fail.
 */
interface SidebarStoredSessionStat {
  /** Opaque change token; the JSONL backend composes it from the file's
   *  dev/ino/size/mtimeNs/ctimeNs, i.e. it changes iff the artifact does. */
  readonly revision?: unknown
  /** Physical artifact size in bytes, when the backend can provide it. */
  readonly sizeBytes?: number
}

type ColdThreadSnapshot = Awaited<ReturnType<typeof readPersistedSession>>
interface ColdThreadCache {
  memo: Map<string, { identity: string; snapshot: ColdThreadSnapshot }>
  flights: Map<string, Promise<ColdThreadSnapshot>>
}
const COLD_LOG_MEMO_MAX = 16
const coldThreadCaches = new WeakMap<SidebarSessionPersistenceService, ColdThreadCache>()

async function readColdThreadSession(persistence: SidebarSessionPersistenceService, childId: string): Promise<ColdThreadSnapshot> {
  let cache = coldThreadCaches.get(persistence)
  if (cache === undefined) {
    cache = { memo: new Map(), flights: new Map() }
    coldThreadCaches.set(persistence, cache)
  }
  const identity = await storedIdentityOf(persistence, childId)
  const hit = cache.memo.get(childId)
  if (identity !== undefined && hit?.identity === identity) {
    cache.memo.delete(childId)
    cache.memo.set(childId, hit)
    return hit.snapshot
  }
  const key = `${childId}\0${identity ?? ''}`
  const pending = cache.flights.get(key)
  if (pending !== undefined) return pending
  const promise = readPersistedSession(persistence, childId).then(snapshot => {
    if (identity !== undefined) {
      cache.memo.delete(childId)
      cache.memo.set(childId, { identity, snapshot })
      while (cache.memo.size > COLD_LOG_MEMO_MAX) {
        const oldest = cache.memo.keys().next().value
        if (oldest === undefined) break
        cache.memo.delete(oldest)
      }
    }
    return snapshot
  }).finally(() => { cache.flights.delete(key) })
  cache.flights.set(key, promise)
  return promise
}

async function readColdThreadLog(persistence: SidebarSessionPersistenceService, childId: string): Promise<readonly SidechatLogEvent[]> {
  return (await readColdThreadSession(persistence, childId)).events as unknown as readonly SidechatLogEvent[]
}

/** The stored artifact's change identity, or undefined when unavailable. */
async function storedIdentityOf(
  persistence: SidebarSessionPersistenceService,
  childId: string,
): Promise<string | undefined> {
  const stat = (persistence as { stat?: (id: string) => Promise<SidebarStoredSessionStat | undefined> }).stat
  if (typeof stat !== 'function') return undefined
  try {
    const snapshot = await stat.call(persistence, childId)
    if (snapshot === undefined) return undefined
    return `${String(snapshot.revision ?? '')}\0${String(snapshot.sizeBytes ?? '')}`
  } catch {
    // Unreadable stat (an unknown session, a permission race): fall back to
    // the plain read, which reports the failure in the route's own shape.
    return undefined
  }
}

/**
 * The thread's event log (seed + its own events, already expanded): the live
 * agent's in-memory log while the thread is attached — the freshest read,
 * including events not yet flushed — else the persisted logical log. Both
 * DSH generations expose these seams with the same shape (the 0.1.2
 * persistence layer packs chunk rows on disk but expands them on inspect;
 * the live log is `Session.snapshotEvents()`, the 0.1.2-alpha.4 rename of
 * the `Session.events` property), which is why the transcript reads here
 * instead of the client's session-history RPC: that face
 * (`ctx.connection.api`) was removed in 0.1.2-alpha.1's Remote-gateway
 * migration.
 */
async function threadLogEvents(ctx: Context, childId: string): Promise<readonly SidechatLogEvent[]> {
  const agent = liveThreadAgent(ctx, childId)
  if (agent !== undefined) {
    return agent.session.snapshotEvents() as unknown as readonly SidechatLogEvent[]
  }
  const persistence = ctx.get('sessionPersistence') as SidebarSessionPersistenceService | undefined
  if (persistence === undefined) {
    throw new SidebarError('sidechat-error', 'the session persistence service is unavailable', 503)
  }
  try {
    return await readColdThreadLog(persistence, childId)
  } catch (error: unknown) {
    throw new SidebarError(
      'not-found',
      `thread "${childId}" is not available: ${error instanceof Error ? error.message : String(error)}`,
      404,
    )
  }
}

/** The thread's unclaimed inbox as wire rows, in claim order. An inbox whose
 *  projection is not readable (a host without AgentLoop's inbox unit) reads as
 *  "nothing pending" instead of failing the transcript poll. */
function pendingOf(agent: Agent): SidechatPendingInput[] {
  try {
    return pendingInputs(agent.inbox.nextStep, agent.inbox.nextTurn)
  } catch {
    return []
  }
}

/** Whether the thread's inbox already holds a boundary injection.
 *  `boundaryDelivered` only sees the boundary once a CLAIM logged the durable
 *  `user/message`; a second prompt arriving before that claim would otherwise
 *  deliver a second boundary + question pair (two injections queued at once). */
function boundaryPending(agent: Agent): boolean {
  try {
    for (const message of [...agent.inbox.nextStep, ...agent.inbox.nextTurn]) {
      if (messageLeadTextOf(message).startsWith(SIDE_BOUNDARY_PREFIX)) return true
    }
  } catch {
    // Same degradation as pendingOf: an unreadable inbox claims nothing.
  }
  return false
}

/** The leading text of an inbox message's content (block array or bare string). */
function messageLeadTextOf(message: unknown): string {
  const content = (message as { content?: unknown } | undefined)?.content
  const first = Array.isArray(content) ? content[0] : content
  if (typeof first === 'string') return first
  if (first !== null && typeof first === 'object' && 'text' in first) return String((first as { text: unknown }).text)
  return ''
}

/**
 * Remove exactly the inbox messages a seeded thread INHERITED as still-pending
 * but never owned. The create path fences a fresh thread hard (nothing of its
 * own can be queued yet), but a COLD thread cannot use that blanket clear:
 * input the user genuinely queued in the thread before a host restart is
 * legitimate work. The inherited prefix fold identifies the ghosts by identity
 * instead, so only they are dropped.
 *
 * This closes the last documented hole of the 2026-09-13 leak fix — threads
 * created before that fence (or by any build without it) still leaked the
 * parent's already-claimed input after a cold resume.
 * See docs/plans/2026-10-12-sidechat-native-surface.md.
 * @param agent - the just-resumed thread agent.
 * @returns how many inherited ghosts were dropped.
 */
function dropInheritedGhosts(agent: Agent): number {
  const log = agent.session.snapshotEvents() as unknown as readonly SidechatLogEvent[]
  const ghosts = new Set(inheritedPendingIds(log, Number(agent.session.inheritedEventCount)))
  if (ghosts.size === 0) return 0
  let removed = 0
  for (const message of [...agent.inbox.nextStep, ...agent.inbox.nextTurn]) {
    const id = pendingInputId(message)
    if (id === undefined || !ghosts.has(id)) continue
    if (agent.inbox.remove(id as MessageId)) removed++
  }
  return removed
}

/** The thread's EFFECTIVE model route: what its log says it will request with
 *  (`pending ?? lastUsed` of the `model/selection` / `request/header` fold),
 *  falling back to the agent's frozen creation-time options only when the log
 *  records no selection at all. Reading `agent.options` alone ships the
 *  creation-time deployment default — the bug #368 fixed for inheritance. */
function selectionOf(agent: Agent): SidechatModelSelection | undefined {
  const logged = effectiveModelSelection(
    agent.session.snapshotEvents() as unknown as readonly SidechatLogEvent[],
  )
  if (logged !== undefined) return logged
  const { provider, model, reasoningEffort } = agent.options
  if (provider === undefined || model === undefined) return undefined
  return {
    provider,
    model,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort: String(reasoningEffort) }),
  }
}

/** One wire selection as the agent-scoped ref's branded value. */
function brandedSelection(selection: SidechatModelSelection): {
  provider: string
  model: string
  reasoningEffort?: ReturnType<typeof ReasoningEffortId>
} {
  return {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: ReasoningEffortId(selection.reasoningEffort) }),
  }
}

/**
 * Claim the thread's model seam once per live agent. DSH 0.2.2 hands every agent
 * its own `AgentModel` (`agent.model`), whose `select()` records the choice in
 * the log AND applies it to the next step — there is nothing to install, only a
 * handle to remember. Claiming SEEDS it from the thread's recorded selection so
 * a resumed thread keeps the model the user picked instead of reverting to the
 * deployment default; `select()` is a no-op when that choice is already the
 * recorded one, so re-seeding never appends a duplicate.
 * @param agent - the live thread agent.
 * @param childId - thread identity (the map key).
 * @returns the agent's model handle.
 */
function ensureModelSelection(agent: Agent, childId: string): AgentModelHandle {
  const existing = threadModelRefs.get(childId)
  if (existing !== undefined) return existing
  const model = agent.model
  const selection = selectionOf(agent)
  if (selection !== undefined) model.select(brandedSelection(selection))
  threadModelRefs.set(childId, model)
  return model
}

/** Resolve the thread's live agent, cold-resuming the persisted session under
 *  its recorded composition. Every context-delivering route shares this. */
async function resumeThread(ctx: Context, childId: string, cancelled: () => boolean): Promise<Agent> {
  const live = liveThreadAgent(ctx, childId)
  if (live !== undefined) return live
  const agents = ctx.get('agents') as
    | { resume(options: ResumeAgentOptions): Promise<{ agent: Agent; dispose(): Promise<void> }> }
    | undefined
  if (agents?.resume === undefined) {
    throw new SidebarError('sidechat-error', 'the agents service is unavailable', 503)
  }
  const setup = await composePersistedSetup(ctx, childId)
  try {
    const handle = await agents.resume({ resumeSessionId: childId as SessionId, setup })
    if (cancelled()) {
      await handle.dispose()
      throw new SidebarError('sidechat-error', 'Thread was closed while resuming', 409)
    }
    threadDisposers.set(childId, () => handle.dispose())
    // A cold resume rebuilds the runtime inbox by folding the full log, so an
    // inherited prefix can resurrect the parent's already-claimed input here
    // even though the create path fenced it. Sweep it by identity BEFORE any
    // delivery — never blanket-clear, which would discard input the user
    // queued in this thread themselves.
    dropInheritedGhosts(handle.agent)
    ensureModelSelection(handle.agent, childId)
    return handle.agent
  } catch (error) {
    throw new SidebarError(
      'sidechat-error',
      `thread resume failed: ${error instanceof Error ? error.message : String(error)}`,
      500,
    )
  }
}

interface ThreadResume { promise: Promise<Agent>; cancel(): void }
const resuming = new WeakMap<Context, Map<string, ThreadResume>>()
async function ensureLiveThread(ctx: Context, childId: string): Promise<Agent> {
  const live = liveThreadAgent(ctx, childId)
  if (live !== undefined) return live
  let flights = resuming.get(ctx)
  if (flights === undefined) { flights = new Map(); resuming.set(ctx, flights) }
  const pending = flights.get(childId)
  if (pending !== undefined) return pending.promise
  let cancelled = false
  const promise = resumeThread(ctx, childId, () => cancelled).finally(() => { flights.delete(childId) })
  flights.set(childId, { promise, cancel() { cancelled = true } })
  return promise
}

async function assertImageModel(ctx: Context, agent: Agent): Promise<string | undefined> {
  const llm = ctx.get('llm') as SidebarLlmService | undefined
  if (llm?.resolveModelInfo === undefined) return JSON.stringify(selectionOf(agent))
  for (let attempt = 0; attempt < 4; attempt++) {
    const selection = selectionOf(agent)
    if (selection === undefined) return
    const info = await llm.resolveModelInfo(selection.provider, selection.model)
    if (JSON.stringify(selection) !== JSON.stringify(selectionOf(agent))) continue
    if (info.inputModalities !== undefined && !info.inputModalities.includes('image')) {
      throw new SidebarError('bad-request', 'The selected model does not accept images')
    }
    return JSON.stringify(selection)
  }
  throw new SidebarError('sidechat-error', 'Model selection changed during image admission; try again', 409)
}

/** Reject a wire selection the deployment cannot route. Mirrors the
 *  controller's own `selectModel` validation when the LLM service exposes it;
 *  a host without the seam accepts the selection verbatim. */
async function normalizeSelection(
  ctx: Context,
  requested: SidechatModelSelection,
): Promise<SidechatModelSelection> {
  const llm = ctx.get('llm') as SidebarLlmService | undefined
  if (llm?.resolveCallConfig === undefined) return requested
  let resolved: { provider?: unknown; model?: unknown; reasoningEffort?: unknown } | null
  try {
    resolved = await llm.resolveCallConfig({
      provider: requested.provider,
      model: requested.model,
      ...(requested.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: ReasoningEffortId(requested.reasoningEffort) }),
    }) as { provider?: unknown; model?: unknown; reasoningEffort?: unknown } | null
  } catch (error) {
    throw new SidebarError(
      'bad-request',
      `model "${requested.provider}/${requested.model}" is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      400,
    )
  }
  const provider = typeof resolved?.provider === 'string' ? resolved.provider : requested.provider
  const model = typeof resolved?.model === 'string' ? resolved.model : requested.model
  const effort = resolved?.reasoningEffort === undefined ? undefined : String(resolved.reasoningEffort)
  return { provider, model, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
}

/** The host model catalog the composer lists, normalized for the side-chat
 *  picker. The service is not a plugin peer, so it is probed structurally; a
 *  deployment without it (headless, older host) degrades to
 *  `available: false`. */
async function modelCatalogOf(ctx: Context): Promise<SidechatModelCatalog> {
  const service = ctx.get('sessionController') as SidebarModelCatalogService | undefined
  if (service?.modelCatalog === undefined) {
    return { available: false, groups: [], failures: [] }
  }
  try {
    const catalog = await service.modelCatalog() as {
      default?: SidechatModelSelection
      groups?: SidechatModelCatalog['groups']
      failures?: SidechatModelCatalog['failures']
    } | null
    return {
      available: true,
      ...(catalog?.default === undefined ? {} : { default: catalog.default }),
      groups: catalog?.groups ?? [],
      failures: catalog?.failures ?? [],
    }
  } catch (error) {
    return {
      available: false,
      groups: [],
      failures: [{ id: 'host', message: error instanceof Error ? error.message : String(error) }],
    }
  }
}

/** Build the Side Chat routes (all optional services degrade to a wire
 *  error the tab surfaces inline). The record keys are the FULL wire method
 *  names the /sidebar/api dispatcher looks up (`api[method]`).
 *  @param ctx - host plugin context.
 *  @param live - the live assistant stream buffer; absent only in tests that
 *    never exercise streaming (then every `live` response is empty). */
export function buildSidechatApi(
  ctx: Context,
  live?: AssistantLiveBuffer,
  resolved: ResolvedSidebarConfig = resolveSidebarConfig(undefined),
  signal?: AbortSignal,
): SidechatRoutes {
  const admissions = new Map<string, Set<{ disposed: boolean }>>()
  signal?.addEventListener('abort', () => {
    for (const flight of resuming.get(ctx)?.values() ?? []) flight.cancel()
  }, { once: true })
  return {
    'sidechat.start': async (payload: unknown) => {
      const sessionId = requireString(payload, 'sessionId')
      const rawQuestion = (payload as { question?: unknown }).question
      const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : ''
      // The parent may be a COLD stored conversation (opened from the sidebar
      // after a restart): ask the host to resume it before refusing.
      const parent = await parentAgentOf(ctx, sessionId)
      if (parent === undefined) {
        throw new SidebarError('sidechat-error', `parent session "${sessionId}" is not running`, 409)
      }
      const parentSession = parent.session
      const workingDirectory = ctx.get('workingDirectory')
      // Two different questions, two different answers. The Host's workspace
      // attach requires the child's HEADER cwd to EQUAL the workspace path
      // (packages/workspace/workspace/src/entity.ts), so `meta.cwd` comes from
      // the parent HEADER. The live cwd — where the reader `cd`-ed to — is
      // still what the child's tools must run in, and it reaches the child
      // through the seeded `working-directory/change` stamp below.
      const headerCwd = parentSession.header.cwd
      const liveCwd = workingDirectory?.get(parentSession)
      const attachCwd = headerCwd ?? liveCwd
      const stampCwd = liveCwd ?? headerCwd
      // The parent's CURRENT model route. agent.options freezes the
      // creation-time deployment default — a composer model switch rides
      // `model/selection` events + the session-local selection and never
      // rewrites options — so the child inherits the durable projection
      // (falling back to the options snapshot only when the log carries no
      // selection at all). Inheriting parent.options verbatim silently
      // shipped the stale default instead of the model the user sees
      // selected in the parent composer (#368).
      const parentSelection = parentModelSelection(
        parentSession.snapshotEvents() as unknown as readonly SidechatLogEvent[],
      )
      const routeProvider = parentSelection?.provider ?? parent.options.provider
      const routeModel = parentSelection?.model ?? parent.options.model
      // Sidechat builds its own seeded child instead of going through the
      // generic fork provider. Preserve the parent coordinate explicitly so
      // the context adapter can adopt opaque history before the first request.
      // The boundary is the parent's durable click-time tail; sidechat may
      // additionally rebase/close the copied seed for its own transcript.
      const sourceBoundary = parentSession.snapshotEvents().at(-1)?.seq
      const inheritance = buildSidechatInheritance(
        parentSession.snapshotEvents() as unknown as readonly SidechatLogEvent[],
        live?.chunksFor(sessionId) ?? [],
      )
      const { agentPreset, setup } = await composeChildSetup(
        ctx,
        resolvePresetId(parentSession.header, parentSession.snapshotEvents()),
      )
      const childId = `session-${randomUUID()}` as SessionId
      const label = question === '' ? SIDE_NEW_THREAD_TITLE : sideLabel(question)
      // Honest catalog citizenship: the durable descriptor keeps the thread
      // a HEALTHY row in the host's subagents.list — a cold child without
      // one is deterministically rendered as a 'corrupt' diagnostic. The
      // SubagentView filters the 'Side: ' label out, so the topology UI
      // stays noise-free; the row only serves enumeration correctness.
      // DSH 0.2.3-alpha.3 narrowed the continuable descriptor input to its
      // identity fields: model choices belong to the child's own
      // `model/selection` events, and `agentProvider` / `agentModel` survive
      // only on historical records. The route still reaches the child through
      // `agentOptions` below (and the model-selection seam after create).
      const descriptor = snapshotSubagentDescriptor({
        mode: 'continuable',
        provider: 'sidechat',
        label,
      })
      // A truncated inheritance can end before the parent's last directory
      // change. Header cwd alone cannot win: the host projection replays seed
      // workspace-root/change events over it. Stamp the committed directory
      // (the parent's LIVE cwd) at the seed boundary, using the host-owned event
      // rather than refolding its history or asking set() to enqueue a
      // synthetic user notice. DSH 0.2.3-alpha.2 moved the projection authority
      // from `working-directory/change` (model-era log) to `workspace-root/change`
      // (host-committed move); only the latter is applied by the unit now.
      const directorySeed: SeedEvent[] = workingDirectory === undefined ? [] : [{
        type: 'workspace-root/change',
        seq: inheritance.seed.length,
        time: Date.now(),
        data: { cwd: stampCwd },
      }]
      const descriptorEvent: SeedEvent = {
        type: 'subagent/descriptor',
        seq: inheritance.seed.length + directorySeed.length,
        time: Date.now(),
        data: descriptor as unknown as Record<string, unknown>,
      }
      const seed = [...inheritance.seed, ...directorySeed, descriptorEvent]
      // Fork-marker fields (the exact shape the host's own session.fork uses,
      // api-session-controller): without `isSeeded` + `inheritedEventCount` the
      // session treats the whole seed as the child's OWN events, so the child's
      // Inbox constructor replays the parent's `agent/inbox/spliced` events and
      // inherits whatever input sat UNCLAIMED in the parent at the click moment
      // (a queued follow-up, or a tool-result context spliced into next-step
      // between step boundaries of a long-running turn). The first side prompt
      // would then claim and send that stale message BEFORE the boundary +
      // question. The marker keeps `ownEvents()` at the end-seed boundary, so
      // the inherited inbox replays to empty.
      const targetEffort = parentSelection !== undefined
        ? (parentSelection.reasoningEffort === undefined ? undefined : ReasoningEffortId(parentSelection.reasoningEffort))
        : parent.options.reasoningEffort
      const childAgentOptions: CreateAgentOptions['agentOptions'] = {
        ...parent.options,
        ...(routeProvider === undefined ? {} : { provider: routeProvider }),
        ...(routeModel === undefined ? {} : { model: routeModel }),
      }
      if (targetEffort !== undefined) {
        childAgentOptions.reasoningEffort = targetEffort
      } else {
        delete childAgentOptions.reasoningEffort
      }
      const options: SidechatCreateAgentOptions = {
        sessionId: childId,
        meta: {
          ...(attachCwd === undefined ? {} : { cwd: attachCwd }),
          parentSession: parentSession.id,
          forkSource: {
            sessionId: parentSession.id,
            boundary: sourceBoundary === undefined ? null : sourceBoundary,
          },
          isSeeded: true,
          origin: 'subagent',
          delegationDepth: (parentSession.header.delegationDepth ?? 0) + 1,
          ...(agentPreset === undefined ? {} : { agentPreset }),
        },
        seed: seed as unknown as readonly SessionEvent[],
        // Branded number, compile-time only: DSH Desktop's plugin-facing
        // `@deepseek-ai/dsh-session` surface carries the type but not the runtime
        // stamp, so importing the value aborts the whole host half at load time.
        // `Array#length` is a non-negative safe integer by construction — exactly
        // what the upstream stamp asserts — so the cast is lossless here.
        inheritedEventCount: seed.length as SessionLogOffset,
        agentOptions: childAgentOptions,
        setup,
        // Budget of the create call, from the deployment's own settings: the
        // seed copies the parent's whole log, so a large parent needs more than
        // any constant can guess. The registry detaches the handle before it
        // becomes visible, so the child is never cancelled by this.
        signal: AbortSignal.timeout(resolved.createTimeoutMs),
      }
      const agents = ctx.get('agents') as { create(options: CreateAgentOptions): Promise<{ agent: Agent; dispose(): Promise<void> }> } | undefined
      if (agents?.create === undefined) {
        throw new SidebarError('sidechat-error', 'the agents service is unavailable', 503)
      }
      let handle: { agent: Agent; dispose(): Promise<void> }
      try {
        handle = await agents.create(options)
      } catch (error) {
        throw new SidebarError('sidechat-error', `thread creation failed: ${error instanceof Error ? error.message : String(error)}`, 500)
      }
      threadDisposers.set(childId, () => handle.dispose())
      // The fork markers above cut `ownEvents()`, but the RUNTIME inbox
      // (`ReactLoopInbox` → ctx.sessionProjections) folds the FULL log —
      // inherited seed prefix included — because the standard inbox
      // projection's init ignores `inheritedEventCount` (DSH 0.2.0-rc.2).
      // The seed also loses the parent's claim splices when it is truncated
      // before an open turn (they sit INSIDE that turn), so a fresh thread can
      // inherit input the parent already claimed. Whatever sat unclaimed in
      // the parent therefore replays into the child's live inbox, and the
      // first side prompt would claim and send it BEFORE the boundary +
      // question. Clearing durably right after create fences it completely:
      // NOTHING of this thread's own can be pending yet, so the blanket clear
      // costs nothing. A COLD resume cannot do this (the user may have queued
      // legitimate input before a restart) and sweeps by identity instead —
      // see dropInheritedGhosts / ensureLiveThread.
      // See docs/plans/2026-09-13-sidechat-inbox-projection-leak.md and
      // docs/plans/2026-10-12-sidechat-native-surface.md.
      handle.agent.inbox.clear()
      // Give the thread the same model-selection seam the host's composer
      // installs, seeded from the parent route it just inherited, so a later
      // per-thread switch is a ref update rather than a second install.
      ensureModelSelection(handle.agent, childId)
      // Pin the thread label so the client can identify its threads by
      // title prefix (the rename is a live-session op, no RPC fence).
      const titles = ctx.get('sessionTitle') as SidebarSessionTitleService | undefined
      const pinTitle = (label: string): void => {
        if (titles === undefined) return
        try {
          titles.rename(handle.agent.session, label)
        } catch {
          // Keep the auto-generated title; the thread stays usable.
        }
      }
      if (question === '') {
        // Codex-style immediate create: no prompt yet — the composer owns
        // the first message; the snapshot waits for it.
        if (inheritance.snapshot !== null) pendingSnapshots.set(childId, inheritance.snapshot)
        pinTitle(SIDE_NEW_THREAD_TITLE)
      } else {
        const promptParts = [SIDE_BOUNDARY_PROMPT]
        if (inheritance.snapshot !== null) promptParts.push(inheritance.snapshot)
        admitFirstContact(handle.agent, promptParts.join('\n\n'), question)
        pinTitle(sideLabel(question))
      }
      return { childId }
    },

    'sidechat.prompt': async (payload: unknown) => {
      if (signal?.aborted) throw new SidebarError('unavailable', 'Side Chat is unavailable', 503)
      const { childId, text, content, hasImages } = parseSidechatPrompt(payload, sidechatImageLimits(ctx))
      const activation = { disposed: false }
      let attempts = admissions.get(childId)
      if (attempts === undefined) { attempts = new Set(); admissions.set(childId, attempts) }
      attempts.add(activation)
      try {
        if (hasImages) await ownedThread(ctx, childId)
        const agent = await ensureLiveThread(ctx, childId)
        let blocks: ContentBlock[] = content as ContentBlock[]
        if (hasImages) {
          await assertImageModel(ctx, agent)
          const attachments = sidechatAttachments(ctx)!
          try { blocks = await attachments.admitPromptContent(content) as ContentBlock[] }
          // Host attachment failures are machine-coded: an oversized image
          // (pixel/dimension budgets the plugin cannot pre-check) is 413; a
          // storage fault is a server failure, never the caller's 400.
          catch (error) { throw sidechatAdmissionError(attachments, error) }
          const validatedSelection = await assertImageModel(ctx, agent)
          if (validatedSelection !== JSON.stringify(selectionOf(agent))) {
            throw new SidebarError('sidechat-error', 'Model selection changed during image admission; try again', 409)
          }
        }
        if (signal?.aborted || activation.disposed) throw new SidebarError('sidechat-error', 'Thread was closed while sending', 409)
        const first = !boundaryDelivered(agent.session.snapshotEvents() as unknown as readonly SidechatLogEvent[]) && !boundaryPending(agent)
        const snapshot = pendingSnapshots.get(childId)
        const messageId = first
          ? admitFirstContact(agent, [SIDE_BOUNDARY_PROMPT, ...(snapshot === undefined ? [] : [snapshot])].join('\n\n'), blocks)
          : admitFollowup(agent, blocks)
        if (first) {
          pendingSnapshots.delete(childId)
          tryRenameThread(ctx, agent, sideLabel(text || 'Image'))
        }
        return { accepted: true as const, messageId }
      } finally {
        attempts.delete(activation)
        if (attempts.size === 0) admissions.delete(childId)
      }
    },

    'sidechat.cancel': async (payload: unknown) => {
      const childId = requireString(payload, 'childId')
      const agent = liveThreadAgent(ctx, childId)
      if (agent !== undefined) {
        agent.cancel({ kind: 'user' }, { keepInbox: true })
      }
      return { accepted: true as const }
    },

    'sidechat.dispose': async (payload: unknown) => {
      const childId = requireString(payload, 'childId')
      for (const attempt of admissions.get(childId) ?? []) attempt.disposed = true
      resuming.get(ctx)?.get(childId)?.cancel()
      pendingSnapshots.delete(childId)
      threadModelRefs.delete(childId)
      const dispose = threadDisposers.get(childId)
      if (dispose !== undefined) {
        threadDisposers.delete(childId)
        try {
          await dispose()
        } catch {
          // The agent may already be gone (restart); the session persists.
        }
      }
      return { accepted: true as const }
    },

    'sidechat.info': async (payload: unknown) => {
      const childId = requireString(payload, 'childId')
      const limits = sidechatImageLimits(ctx)
      const images = { available: limits !== undefined, ...(limits === undefined ? {} : { limits }) }
      const agent = liveThreadAgent(ctx, childId)
      if (agent !== undefined) {
        const preset = agent.session.header.agentPreset
        const selection = selectionOf(agent)
        return {
          live: true,
          images,
          status: agent.status,
          ...(selection === undefined ? {} : selectionFields(selection)),
          ...(preset === undefined ? {} : { preset }),
        }
      }
      // Cold thread: the persisted preset and the effective route its log
      // records are both worth reading back.
      const persistence = ctx.get('sessionPersistence') as SidebarSessionPersistenceService | undefined
      if (persistence !== undefined) {
        try {
          const inspected = await readColdThreadSession(persistence, childId)
          const preset = resolvePresetId(inspected.header, inspected.events)
          const selection = effectiveModelSelection(inspected.events as unknown as readonly SidechatLogEvent[])
          return {
            live: false,
            images,
            ...(preset === undefined ? {} : { preset }),
            ...(selection === undefined ? {} : selectionFields(selection)),
          }
        } catch {
          // Unknown/gone session: report a bare cold info.
        }
      }
      return { live: false, images }
    },

    'sidechat.events': async (payload: unknown) => {
      const childId = requireString(payload, 'childId')
      const rawAfter = (payload as { afterSeq?: unknown }).afterSeq
      if (rawAfter !== undefined
        && (typeof rawAfter !== 'number' || !Number.isSafeInteger(rawAfter) || rawAfter < 0)) {
        throw new SidebarError('bad-request', 'afterSeq must be a non-negative integer')
      }
      const events = await threadLogEvents(ctx, childId)
      const own = threadOwnLogEvents(events)
      // The fork point is read from the FULL log (the parent prefix is what the
      // cut removed); a DELTA pull never carries it — the client caches it from
      // the first pull only.
      const fork = rawAfter === undefined ? sidechatForkPoint(events) : undefined
      const fresh = rawAfter === undefined ? own : own.filter(event => event.seq > rawAfter)
      const tailSeq = own.at(-1)?.seq ?? -1
      const agent = liveThreadAgent(ctx, childId)
      // The cap keeps the NEWEST events; when it fires the response is a TAIL
      // slice of the thread's own log, and the client cannot otherwise tell
      // that from "this is where the thread begins". The flag is additive: an
      // older client ignores it and parses `events`/`live`/`pending` as before.
      //
      // `truncated` describes the THREAD, not this response: it is true when the
      // thread's own log already exceeds the cap, i.e. the reader is looking at
      // an incomplete history. Keying it off the request's own slice would let a
      // small poll against an over-cap log report "complete" (and an over-cap
      // poll report a cut head it did not have).
      const capped = fresh.length > EVENTS_CAP
      const cold = agent === undefined ? coldPendingMessages(events) : undefined
      return {
        events: capped ? fresh.slice(fresh.length - EVENTS_CAP) : fresh,
        truncated: own.length > EVENTS_CAP,
        ...(fork === undefined ? {} : { fork }),
        // The live rows ride every poll: they are process-local, so there is
        // no durable seq to page them by. An idle thread has none.
        live: liveEventsOf(live?.chunksFor(childId) ?? [], tailSeq),
        // Accepted-but-unclaimed input, so the transcript can show it as
        // pending (with a dequeue affordance) instead of looking dead until a
        // claim logs the durable `user/message`. A cold thread has no RUNTIME
        // queue, so its rows are folded from the persisted log and are not
        // removable.
        pending: agent === undefined ? pendingInputs(cold!.nextStep, cold!.nextTurn).map(row => ({ ...row, removable: false })) : pendingOf(agent),
      }
    },

    'sidechat.dequeue': async (payload: unknown) => {
      const childId = requireString(payload, 'childId')
      const rawId = (payload as { messageId?: unknown }).messageId
      if (rawId !== undefined && (typeof rawId !== 'string' || rawId === '')) {
        throw new SidebarError('bad-request', 'messageId must be a non-empty string')
      }
      const agent = liveThreadAgent(ctx, childId)
      // Nothing live holds pending input: the queue is a runtime object, so a
      // cold thread has nothing to drop (its log's own splices stay history).
      if (agent === undefined) return { accepted: true as const, removed: 0 }
      if (rawId === undefined) {
        const queued = pendingOf(agent).length
        agent.inbox.clear()
        return { accepted: true as const, removed: queued }
      }
      return { accepted: true as const, removed: agent.inbox.remove(rawId as MessageId) ? 1 : 0 }
    },

    'sidechat.models': async () => modelCatalogOf(ctx),

    'sidechat.model': async (payload: unknown) => {
      const childId = requireString(payload, 'childId')
      const provider = requireString(payload, 'provider')
      const model = requireString(payload, 'model')
      const rawEffort = (payload as { reasoningEffort?: unknown }).reasoningEffort
      if (rawEffort !== undefined && (typeof rawEffort !== 'string' || rawEffort === '')) {
        throw new SidebarError('bad-request', 'reasoningEffort must be a non-empty string')
      }
      const requested: SidechatModelSelection = {
        provider,
        model,
        ...(rawEffort === undefined ? {} : { reasoningEffort: rawEffort }),
      }
      const selection = await normalizeSelection(ctx, requested)
      const agent = await ensureLiveThread(ctx, childId)
      // `AgentModel.select()` IS the host's commit shape in 0.2.2: it appends
      // `model/selection` when the choice differs and applies it to the next
      // step (a no-op for the same choice). Appending here as well would record
      // every switch twice — the 0.2.1 installable ref needed both calls, this
      // one does not.
      ensureModelSelection(agent, childId).select(brandedSelection(selection))
      return { accepted: true as const, selection }
    },
  }
}

async function ownedThread(ctx: Context, childId: string): Promise<{ events: readonly SidechatLogEvent[]; inheritedEventCount: number }> {
  const agent = liveThreadAgent(ctx, childId)
  const persistence = ctx.get('sessionPersistence') as SidebarSessionPersistenceService | undefined
  const record = agent === undefined
    ? (persistence === undefined ? undefined : await readColdThreadSession(persistence, childId))
    : { header: agent.session.header, events: agent.session.snapshotEvents(), inheritedEventCount: Number(agent.session.inheritedEventCount) }
  if (record === undefined) throw new SidebarError('not-found', 'Thread is unavailable', 404)
  const events = record.events as unknown as readonly SidechatLogEvent[]
  const creation = events[record.inheritedEventCount - 1]
  const descriptor = creation?.type === 'subagent/descriptor' ? creation : threadOwnLogEvents(events).find(event => event.type === 'subagent/descriptor')
  const data = descriptor?.data as { provider?: string; mode?: string } | undefined
  if (record.header.origin !== 'subagent' || typeof record.header.parentSession !== 'string' || data?.provider !== 'sidechat' || data.mode !== 'continuable') {
    throw new SidebarError('forbidden', 'Image operations require a side conversation', 403)
  }
  return { events, inheritedEventCount: record.inheritedEventCount }
}

export async function readSidechatImage(ctx: Context, childId: string, messageId: string, blockIndex: number): Promise<StoredImageAttachment> {
  if (!Number.isSafeInteger(blockIndex) || blockIndex < 0) throw new SidebarError('bad-request', 'Invalid image block index')
  const store = sidechatAttachments(ctx)
  if (store === undefined) throw new SidebarError('unavailable', 'Image attachments are unavailable', 503)
  const record = await ownedThread(ctx, childId)
  const agent = liveThreadAgent(ctx, childId)
  const events = agent === undefined ? record.events : agent.session.snapshotEvents() as unknown as readonly SidechatLogEvent[]
  const inheritedEventCount = agent === undefined ? record.inheritedEventCount : Number(agent.session.inheritedEventCount)
  const inbox = agent === undefined ? coldPendingMessages(events, inheritedEventCount) : agent.inbox
  const own = events.slice(inheritedEventCount).filter(event => event.type === 'user/message').map(event => event.data)
  const ghosts = new Set(inheritedPendingIds(events, inheritedEventCount))
  const queued = [...inbox.nextStep, ...inbox.nextTurn] as { id?: string }[]
  const messages = [...own, ...queued.filter(message => !ghosts.has(message.id ?? ''))] as { id?: string; content?: unknown; source?: { kind?: string } }[]
  const message = messages.find(item => item.id === messageId && item.source?.kind === 'user')
  const block = Array.isArray(message?.content) ? message.content[blockIndex] as { type?: string; attachment?: ImageAttachmentRef } | undefined : undefined
  if (block?.type !== 'image' || block.attachment === undefined) throw new SidebarError('not-found', 'Image is not in this conversation', 404)
  try { return await store.readImage(block.attachment) }
  catch { throw new SidebarError('not-found', 'Image bytes are unavailable', 404) }
}

/** The wire fields of one model selection (shared by info's live/cold arms). */
function selectionFields(selection: SidechatModelSelection): {
  provider: string
  model: string
  reasoningEffort?: string
} {
  return {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
  }
}

import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
/**
 * The OFFICIAL side-conversation backend: the host's own fork at the latest
 * completed turn, rendered in the host's Side chat tab.
 *
 * The official `@deepseek-ai/dsh-client-ui-sidechat` plugin is the product
 * backend now. Everything downstream of an entry point belongs to the host:
 * the child is a plain `origin: 'side'` fork, the host Chat composer drives
 * it, and the tab is the official plugin's tab (one tab per conversation,
 * listed in the host Session panel). This module only holds the seams the
 * plugin still owns: detection, the fork call, the draft seed, and the
 * `sidechat.conversation` cover that keeps the tab's conversation area in our
 * code so a loading/phase treatment cannot drift from the host's.
 *
 * The plugin's own subagent engine survives as the fallback for a deployment
 * that has not installed the official plugin yet (entry points offer to
 * install and enable it); it is not a user-selectable peer.
 */
import type { ReactNode } from 'react'
import type { Context } from '../../shared/context-types.ts'

/** The official side-conversation plugin's package id (its tab type id too). */
export const OFFICIAL_SIDECHAT_PLUGIN_ID = '@deepseek-ai/dsh-client-ui-sidechat'

/** The host resource address of one side conversation child. */
const OFFICIAL_SIDECHAT_ADDRESS = 'dsh-resource://sidechat/session/'

/** The host resource address that opens one side conversation tab. */
export function officialSidechatAddress(childId: string): string {
  return `${OFFICIAL_SIDECHAT_ADDRESS}${encodeURIComponent(childId)}`
}

/** The host tab registry slice this module probes (never injects). */
interface OfficialTabRegistry {
  get: (kind: string) => { readonly id: string } | undefined
}

/** The right-Sidebar service slice the official flow uses. */
interface OfficialSidebarRight {
  readonly mounted?: { getSnapshot: () => string | undefined }
  openResourceIn?: (sessionId: string, address: string, options?: unknown) => void
  openTab?: (kind: string, options?: unknown) => void
}

/** The session service slice the official flow uses (structurally the host's). */
interface OfficialSessions {
  binding?: (id: string) => unknown
  scope?: (id: string) => Context | undefined
}

/** One Remote result, structurally (the plugin never imports the Remote package). */
type RemoteResult<T>
  = | { readonly ok: true, readonly value: T }
    | { readonly ok: false, readonly error: { readonly code?: string, readonly details?: { readonly sessionId?: string } } }

/** The `sidechat` Remote namespace the official plugin mounts (0.3.0+). */
interface OfficialSidechatRemote {
  fork: (request: { readonly sessionId: string }) => Promise<RemoteResult<{ readonly sessionId: string }>>
}

/** The error both the missing Remote and a missing Sidebar service throw. */
export const OFFICIAL_SIDECHAT_API_UNAVAILABLE = 'the official side conversation API is unavailable'

/**
 * The live `remote.sidechat` namespace, or undefined when the mounted official
 * plugin predates the Remote (0.2.x bundles only hold the legacy tab).
 *
 * Every Remote namespace is its own Cordis service (`remote:sidechat` on DSH
 * 0.4 — the associated service key uses `:` since 0.4; property access stays
 * `ctx.remote.sidechat`). Read by its FULL name: Cordis gates the nested
 * property read (`ctx.get('remote').sidechat`) against this plugin's inject
 * list, while the full-name service lookup resolves without that gate (the
 * same seam `open-in-app.ts` uses for `remote:desktopFiles`).
 */
function officialSidechatRemoteOf(ctx: Context): OfficialSidechatRemote | undefined {
  try {
    const read = ctx.get as unknown as (key: string) => unknown
    const remote = read.call(ctx, 'remote:sidechat') as Partial<OfficialSidechatRemote> | undefined
    return remote !== undefined && typeof remote.fork === 'function'
      ? remote as OfficialSidechatRemote
      : undefined
  }
  catch {
    return undefined
  }
}

/** Compatibility of the installed official side-chat plugin with this DSH. */
export type OfficialSidechatState = 'ready' | 'outdated' | 'missing'

/**
 * Whether the official plugin holds the host's `sidechat` tab kind, and whether
 * its `sidechat.fork` Remote is mounted too.
 *
 * The old 0.2.3-alpha.3 plugin registers the SAME `sidechat` tab type id but
 * forks through the legacy `sessions.fork` flow with an inert Host half and no
 * `remote.sidechat`; a tab-id-only probe would treat that incompatible plugin
 * as the 0.3.0 backend and send every click down a doomed fork path.
 * @param ctx - the client context.
 * @returns `ready` for the 0.3.0+ plugin, `outdated` for the legacy tab kind,
 *          `missing` when no official plugin holds the kind.
 */
export function officialSidechatStateOf(ctx: Context): OfficialSidechatState {
  // Unit harnesses build partial contexts (the settings rows read this through
  // the descriptor closure); a context without the service registry simply has
  // no official plugin.
  if (typeof ctx.get !== 'function')
    return 'missing'
  const tabs = ctx.get('sidebarRightTabs') as unknown as OfficialTabRegistry | undefined
  if (tabs === undefined || typeof tabs.get !== 'function')
    return 'missing'
  try {
    if (tabs.get('sidechat')?.id !== OFFICIAL_SIDECHAT_PLUGIN_ID)
      return 'missing'
    /* v8 ignore next 3 -- a registry that throws on `get` can never be trusted */
  }
  catch {
    return 'missing'
  }
  return officialSidechatRemoteOf(ctx) === undefined
    ? 'outdated'
    : 'ready'
}

/**
 * The composed props of a `sidechat.conversation` occupant. Typed structurally
 * instead of importing the official plugin's slot declaration: the plugin must
 * build (and typecheck) without the official package installed, and the slot's
 * runtime kit is what matters here (a session selector hook + the factory seat).
 */
interface OfficialConversationProps {
  useSession: <T>(selector: (session: { openState: string }) => T) => T
  renderFactorySlot: (
    name: 'conversation.content',
    props: { variant: 'embedded', phase: 'settling' | 'active', hero: false, onWorkspaceSelected: () => Promise<void> },
    options: { slots: { views: typeof SidechatChatView } },
  ) => ReactNode
}

/**
 * Whether the COMPATIBLE official side-conversation plugin is active for this
 * DSH: it holds the host's `sidechat` kind AND mounts the `sidechat.fork`
 * Remote. Only then is the official engine offerable — the engine IS that
 * plugin's fork flow and tab, so offering it for the legacy plugin (which
 * only registers the tab) would send users to a fork API that does not exist.
 * @param ctx - the client context.
 * @returns true while the official plugin's current tab type and Remote work.
 */
export function officialSidechatInstalled(ctx: Context): boolean {
  return officialSidechatStateOf(ctx) === 'ready'
}

/** Whether the plugin should use the official engine for a new side chat. */
export function sidechatUsesOfficialEngine(ctx: Context): boolean {
  // One backend, no preference: while the official plugin is installed and
  // holds the `sidechat` kind, EVERY side conversation is its fork. The old
  // engine setting is gone — an uninstalled plugin is answered with the
  // install/enable entry instead of a second, differently-behaved backend.
  return officialSidechatInstalled(ctx)
}

/** Locale key the entry points show for one failed fork attempt. */
export type OfficialSidechatFailureKey = 'sideChatNeedsTurn' | 'sideChatOfficialOutdated' | 'sideChatCreateFailed'

/**
 * Map a failed fork to the user-facing cause.
 *
 * - `session/fork-unavailable`: the source has no started/completed turn yet;
 * - the API-unavailable error: the official plugin's sidechat Remote is absent;
 * - anything else: the generic creation failure.
 * @param error - what `forkOfficialSidechat` / `openOfficialSidechat` threw.
 * @returns the locale key of the actionable notice.
 */
export function officialSidechatFailureKey(error: unknown): OfficialSidechatFailureKey {
  const message = error instanceof Error
    ? error.message
    : String(error)
  if (message.includes('session/fork-unavailable'))
    return 'sideChatNeedsTurn'
  if (message.includes(OFFICIAL_SIDECHAT_API_UNAVAILABLE))
    return 'sideChatOfficialOutdated'
  return 'sideChatCreateFailed'
}

/**
 * Seed the host composer of a freshly opened official side conversation.
 *
 * The draft can only be written once the tab's own resource has RETAINED the
 * child (the host's input facade requires a retained Session binding). The tab
 * retains it on mount, so this waits a short, bounded time for that instead of
 * holding its own reference — an extra retained reference would outlive the
 * tab and keep the child's event window open.
 */
function seedOfficialDraft(ctx: Context, childId: string, text: string): void {
  if (text === '')
    return
  let attempts = 0
  const attempt = (): void => {
    attempts += 1
    const sessions = ctx.get('sessions') as unknown as OfficialSessions | undefined
    const conversation = ctx.get('conversation')
    const scope = sessions?.scope?.(childId)
    if (scope !== undefined && conversation?.input?.for !== undefined) {
      try {
        conversation.input.for(scope).setDraft(text)
        return
      }
      catch {
        // Not retained YET (the tab has not mounted): retry below.
      }
    }
    if (attempts < 40)
      globalThis.setTimeout(attempt, 50)
  }
  globalThis.setTimeout(attempt, 0)
}

/**
 * Fork a side conversation with the host's own semantics and open it in the
 * official Side chat tab.
 *
 * Mirrors the official plugin's control exactly: fork at the latest completed
 * turn, tag the child `origin: 'side'` (kept out of the left sidebar), open it
 * beside the conversation that was on screen. A source without a completed turn
 * rejects — the caller surfaces that as a normal failure.
 * @param ctx - the client context.
 * @param sessionId - the conversation the side chat starts from.
 * @param draft - text to pre-fill into the child's composer.
 * @returns the child Session id.
 */
export async function forkOfficialSidechat(ctx: Context, sessionId: string, draft = ''): Promise<string> {
  const remote = officialSidechatRemoteOf(ctx)
  if (remote === undefined)
    throw new Error(OFFICIAL_SIDECHAT_API_UNAVAILABLE)
  // DSH 0.2.3-alpha.4 moved the side conversation to the official plugin's
  // `sidechat` Remote: the HOST cuts at the latest event (a running turn
  // included), numbers the title, rejects side/subagent sources, and records
  // the child in the source's `sideConversations` projection — which is what
  // lets the Session panel reopen it. A bare `sessions.fork` no longer does
  // any of that.
  const forked = await remote.fork({ sessionId })
  if (!forked.ok) {
    const partial = forked.error.details?.sessionId
    if (forked.error.code === 'session/workspace-attach-failed' && partial !== undefined) {
      // Published child whose Workspace attachment failed: still return it.
      seedOfficialDraft(ctx, partial, draft)
      return partial
    }
    throw new Error(forked.error.code ?? 'sidechat/fork failed')
  }
  const childId = forked.value.sessionId
  seedOfficialDraft(ctx, childId, draft)
  return childId
}

export async function openOfficialSidechat(ctx: Context, sessionId: string, draft = ''): Promise<string> {
  const right = ctx.get('sidebarRight') as unknown as OfficialSidebarRight | undefined
  if (right?.openResourceIn === undefined) {
    throw new Error(OFFICIAL_SIDECHAT_API_UNAVAILABLE)
  }
  const childId = await forkOfficialSidechat(ctx, sessionId, draft)
  const mounted = right.mounted?.getSnapshot()
  const main = mounted !== undefined && mounted !== ''
    ? mounted
    : sessionId
  right.openResourceIn(main, officialSidechatAddress(childId))
  return childId
}

/**
 * Resolve the conversation a new side chat forks from.
 *
 * Side conversations do not nest, and the Host refuses a side source. When an
 * entry point fires while a side conversation is the one on screen (the start
 * page card lives in that tab too), the source is therefore its parent — the
 * main conversation that lists it — not the side child.
 * @param ctx - the client context.
 * @param sessionId - the conversation the entry point saw on screen.
 * @returns the main conversation to fork from.
 */
export function sidechatSourceOf(ctx: Context, sessionId: string): string {
  const sessions = ctx.get('sessions') as unknown as {
    list?: { getSnapshot: () => { byId?: Record<string, { origin?: string, parentId?: string }> } }
  } | undefined
  try {
    const row = sessions?.list?.getSnapshot().byId?.[sessionId]
    if (row?.origin === 'side' && typeof row.parentId === 'string' && row.parentId !== '')
      return row.parentId
  }
  catch {
    // A list that cannot answer leaves the entry point on its own session.
  }
  return sessionId
}

/**
 * Start a side conversation for a draft-bearing entry point (selection, clue,
 * rewrite, the hub's new button).
 *
 * There is ONE backend now: the official plugin's `sidechat.fork`. A
 * deployment without that plugin has no side conversations at all, and the
 * entry point's caller (the hub) offers the install action instead of falling
 * back to the retired subagent engine.
 * @param ctx - the client context.
 * @param sessionId - the conversation the entry point saw on screen.
 * @param text - the draft to pre-fill (empty opens an empty side chat).
 * @returns the forked child id.
 */
export async function startSideConversation(ctx: Context, sessionId: string, text: string): Promise<string | undefined> {
  return openOfficialSidechat(ctx, sidechatSourceOf(ctx, sessionId), text)
}

/** The embedded Chat view for a side conversation: the host's own chat tab. */
function SidechatChatView({ renderSlot }: ConversationViewsProps) {
  return <>{renderSlot('conversation.session', { view: 'chat' })}</>
}

/** A side conversation never adopts a Workspace: a pick resolves without effect. */
const ignoreWorkspacePick = (): Promise<void> => Promise.resolve()

/**
 * The occupant of the official tab's `sidechat.conversation` slot: the host
 * Conversation content (Chat view + composer) with the child's Session scope.
 * A side conversation always carries inherited history, so the blank-Session
 * hero never shows.
 */
export function OfficialSidechatConversation({ useSession, renderFactorySlot }: OfficialConversationProps) {
  const phase = useSession(session => (session.openState === 'loading'
    ? 'settling'
    : 'active'))
  // `display: contents` keeps the wrapper out of layout while giving the
  // e2e lane a stable marker that proves THIS occupant (not the official
  // plugin's own copy) draws the tab's conversation area.
  return (
    <div data-better-sidechat-cover="" data-better-sidechat-phase={phase} style={{ display: 'contents' }}>
      {renderFactorySlot('conversation.content', {
        variant: 'embedded',
        phase,
        hero: false,
        onWorkspaceSelected: ignoreWorkspacePick,
      }, {
        slots: { views: SidechatChatView },
      })}
    </div>
  )
}

/**
 * Cover the official tab's conversation area for this activation.
 *
 * Registered UNCONDITIONALLY (the slot only exists while the official plugin is
 * installed, and `inject` simply never fires otherwise): the official tab is
 * only ever opened by the official engine or by the host's own `/side`, and in
 * both cases the host Conversation is the intended content. Owning the slot at
 * a negative priority is what keeps the replacement in OUR code, so the
 * plugin's own loading/phase treatment can evolve without forking the official
 * tab chrome.
 * @param ctx - the client context.
 * @returns a disposer releasing the occupant.
 */
export function registerOfficialSidechatCover(ctx: Context): () => void {
  try {
    return ctx.slots.inject('sidechat.conversation', () => ctx.slots.register({
      name: 'sidechat.conversation',
      // Lower than the official plugin's default 0: the slot renders the
      // LOWEST priority (shadowing), so this occupant wins.
      priority: -1,
    }, OfficialSidechatConversation))
  }
  catch (error) {
    console.error('[dsh-better-sidebar] official side-chat cover registration failed:', error)
    return () => {}
  }
}

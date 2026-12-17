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
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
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
  get(kind: string): { readonly id: string } | undefined
}

/** The right-Sidebar service slice the official flow uses. */
interface OfficialSidebarRight {
  readonly mounted?: { getSnapshot(): string | undefined }
  openResourceIn?(sessionId: string, address: string, options?: unknown): void
  openTab?(kind: string, options?: unknown): void
}

/** The session service slice the official flow uses (structurally the host's). */
interface OfficialSessions {
  binding?(id: string): unknown
  scope?(id: string): Context | undefined
}

/** One Remote result, structurally (the plugin never imports the Remote package). */
type RemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code?: string; readonly details?: { readonly sessionId?: string } } }

/** The `sidechat/fork` Remote method the official plugin mounts (alpha.4+). */
export type OfficialSidechatFork = (sessionId: string) => Promise<RemoteResult<{ readonly sessionId: string }>>

/**
 * The bound Remote method. Cordis resolves NESTED Remote namespaces only for a
 * context that injects them (`remote.sidechat`), and this plugin must not
 * require the optional official plugin — so the host entry binds the method
 * from a `ctx.inject(['remote.sidechat'], …)` callback and clears it again
 * when the official plugin unloads.
 */
let officialFork: OfficialSidechatFork | undefined

/** Bind or clear the official `sidechat/fork` Remote (called by the client entry). */
export function bindOfficialSidechatFork(fork: OfficialSidechatFork | undefined): void {
  officialFork = fork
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
    props: { variant: 'embedded'; phase: 'settling' | 'active'; hero: false; onWorkspaceSelected: () => Promise<void> },
    options: { slots: { views: typeof SidechatChatView } },
  ) => ReactNode
}

/**
 * Whether the official side-conversation plugin currently holds the host's
 * `sidechat` kind. Only then is the official engine offerable: the engine IS
 * that plugin's fork flow and tab, so offering it without the plugin would
 * promise a tab nothing can draw.
 * @param ctx - the client context.
 * @returns true while the official plugin's tab type is in force.
 */
export function officialSidechatInstalled(ctx: Context): boolean {
  // Unit harnesses build partial contexts (the settings rows read this through
  // the descriptor closure); a context without the service registry simply has
  // no official plugin.
  if (typeof ctx.get !== 'function') return false
  const tabs = ctx.get('sidebarRightTabs') as unknown as OfficialTabRegistry | undefined
  if (tabs === undefined || typeof tabs.get !== 'function') return false
  try {
    return tabs.get('sidechat')?.id === OFFICIAL_SIDECHAT_PLUGIN_ID
    /* v8 ignore next 3 -- a registry that throws on `get` can never be trusted */
  } catch {
    return false
  }
}

/** Whether the plugin should use the official engine for a new side chat. */
export function sidechatUsesOfficialEngine(ctx: Context): boolean {
  // One backend, no preference: while the official plugin is installed and
  // holds the `sidechat` kind, EVERY side conversation is its fork. The old
  // engine setting is gone — an uninstalled plugin is answered with the
  // install/enable entry instead of a second, differently-behaved backend.
  return officialSidechatInstalled(ctx)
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
  if (text === '') return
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
      } catch {
        // Not retained YET (the tab has not mounted): retry below.
      }
    }
    if (attempts < 40) globalThis.setTimeout(attempt, 50)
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
  const fork = officialFork
  if (fork === undefined) throw new Error('the official side conversation API is unavailable')
  // DSH 0.2.3-alpha.4 moved the side conversation to the official plugin's
  // `sidechat` Remote: the HOST cuts at the latest event (a running turn
  // included), numbers the title, rejects side/subagent sources, and records
  // the child in the source's `sideConversations` projection — which is what
  // lets the Session panel reopen it. A bare `sessions.fork` no longer does
  // any of that.
  const forked = await fork(sessionId)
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
    throw new Error('the official side conversation API is unavailable')
  }
  const childId = await forkOfficialSidechat(ctx, sessionId, draft)
  const mounted = right.mounted?.getSnapshot()
  const main = mounted !== undefined && mounted !== '' ? mounted : sessionId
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
    list?: { getSnapshot(): { byId?: Record<string, { origin?: string; parentId?: string }> } }
  } | undefined
  try {
    const row = sessions?.list?.getSnapshot().byId?.[sessionId]
    if (row?.origin === 'side' && typeof row.parentId === 'string' && row.parentId !== '') return row.parentId
  } catch {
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
  const phase = useSession(session => (session.openState === 'loading' ? 'settling' : 'active'))
  // `display: contents` keeps the wrapper out of layout while giving the
  // e2e lane a stable marker that proves THIS occupant (not the official
  // plugin's own copy) draws the tab's conversation area.
  return <div data-better-sidechat-cover="" data-better-sidechat-phase={phase} style={{ display: 'contents' }}>
    {renderFactorySlot('conversation.content', {
      variant: 'embedded',
      phase,
      hero: false,
      onWorkspaceSelected: ignoreWorkspacePick,
    }, { slots: { views: SidechatChatView } })}
  </div>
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
  } catch (error) {
    console.error('[dsh-better-sidebar] official side-chat cover registration failed:', error)
    return () => {}
  }
}

/**
 * The OFFICIAL side-conversation engine: the host's own fork at the latest
 * completed turn, rendered in the host's Side chat tab.
 *
 * The plugin ships two engines for the same feature (the "engine" row under the
 * Side Chat card's gear):
 *
 * - `subagent` (default) — the plugin's own continuable subagent thread, seeded
 *   with the parent's log at the click moment (see `sidechat-routes.ts`). It
 *   keeps its own composer because the host fences generic session RPCs away
 *   from subagent-origin identities.
 * - `official` — this module. Everything downstream of the entry point belongs
 *   to the host: the child is a plain `origin: 'side'` fork, so the host Chat
 *   composer drives it, and the tab is the official plugin's tab.
 *
 * The official plugin's tab body renders the `sidechat.conversation` slot. We
 * register an occupant at a NEGATIVE priority: the slot lets a lower priority
 * shadow a higher one, so the official tab keeps the host's chrome while its
 * conversation area is drawn by us — the same host Conversation content the
 * official plugin draws, plus the plugin's own loading/phase handling. This is
 * the whole "cover the official tab" surface: one place, no reimplementation of
 * the official tab, title or notice logic.
 */
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Context } from '../context-types.ts'
import { api } from './api.ts'
import { sidechatEngineOf } from './prefs.ts'
import { seedSidechatDraft } from './sidechat-draft.ts'
import { openSelectionSidechat } from './selection-sidechat.tsx'

/** The official side-conversation plugin's package id (its tab type id too). */
export const OFFICIAL_SIDECHAT_PLUGIN_ID = '@deepseek-ai/dsh-client-ui-sidechat'

/** The host resource address of one side conversation child. */
const OFFICIAL_SIDECHAT_ADDRESS = 'dsh-resource://sidechat/session/'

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
  fork?(options: {
    sessionId: string
    origin?: 'side'
    increaseTitle?: boolean
    onCreated?: (id: string) => void
  }): Promise<string>
  binding?(id: string): unknown
  scope?(id: string): Context | undefined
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
  const service = ctx.get('betterSidebar')
  if (service === undefined) return false
  return sidechatEngineOf(service.getSnapshot().prefs) === 'official' && officialSidechatInstalled(ctx)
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
export async function openOfficialSidechat(ctx: Context, sessionId: string, draft = ''): Promise<string> {
  const sessions = ctx.get('sessions') as unknown as OfficialSessions | undefined
  const right = ctx.get('sidebarRight') as unknown as OfficialSidebarRight | undefined
  if (sessions?.fork === undefined || right?.openResourceIn === undefined) {
    throw new Error('the official side conversation API is unavailable')
  }
  const mounted = right.mounted?.getSnapshot()
  const main = mounted !== undefined && mounted !== '' ? mounted : sessionId
  const childId = await sessions.fork({ sessionId, origin: 'side', increaseTitle: true })
  seedOfficialDraft(ctx, childId, draft)
  right.openResourceIn(main, `${OFFICIAL_SIDECHAT_ADDRESS}${encodeURIComponent(childId)}`)
  return childId
}

/**
 * Start a side conversation for a draft-bearing entry point (selection, clue,
 * rewrite) on the engine the user chose.
 *
 * Both branches hand the same text to the new conversation: the subagent branch
 * seeds the thread's draft and opens the plugin's own tab (or floating window),
 * the official branch seeds the host composer of the fork.
 * @param ctx - the client context.
 * @param sessionId - the parent conversation.
 * @param text - the draft to pre-fill (empty opens an empty side chat).
 * @returns the created thread/fork id, or undefined when the open failed.
 */
export async function startSideConversation(ctx: Context, sessionId: string, text: string): Promise<string | undefined> {
  if (sidechatUsesOfficialEngine(ctx)) {
    return openOfficialSidechat(ctx, sessionId, text)
  }
  const { childId } = await api.sidechatStart(sessionId)
  seedSidechatDraft(childId, text)
  openSelectionSidechat(ctx, sessionId, childId)
  return childId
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

/**
 * Whether a side chat is currently openable at all (used by entry points that
 * would otherwise wait on a tab nothing can draw).
 */
export function canStartSideConversation(ctx: Context): boolean {
  if (sidechatUsesOfficialEngine(ctx)) return true
  return typeof api.sidechatStart === 'function'
}

/** A human-readable child title for the official engine's tab strip fallback. */
export function officialSidechatTitle(ctx: Context, childId: string): string | undefined {
  const sessions = ctx.get('sessions')
  const list = sessions?.list?.getSnapshot() as { byId?: Record<string, { displayTitle?: string }> } | undefined
  return list?.byId?.[childId]?.displayTitle
}

/**
 * Bind one panel to the live engine preference. Kept as a hook so a settings
 * flip reaches an already-mounted surface without a reload.
 * @param ctx - the client context.
 * @returns the current engine and whether the official implementation exists.
 */
export function useSidechatEngine(ctx: Context): { engine: 'subagent' | 'official'; official: boolean } {
  const service = ctx.get('betterSidebar')
  const [prefs, setPrefs] = useState(() => service?.getSnapshot().prefs)
  useEffect(() => {
    if (service === undefined) return
    return service.subscribeState(() => setPrefs(service.getSnapshot().prefs))
  }, [service])
  const engine = useMemo(() => (prefs === undefined ? 'subagent' : sidechatEngineOf(prefs)), [prefs])
  return { engine, official: officialSidechatInstalled(ctx) }
}

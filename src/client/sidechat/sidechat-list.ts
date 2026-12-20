/**
 * Reading and opening the official plugin's side conversations.
 *
 * A side conversation is an ordinary child Session with `origin: 'side'` and
 * `parentId` naming the main conversation that forked it. The Host records it
 * on the source's `sideConversations` projection (the list the official
 * Session panel section renders) and opens it through one resource address.
 * These helpers are shared by the two surfaces the plugin still owns: the
 * Session-header actions of a side tab (`sidechat-header.tsx`) and the plugin's
 * own hub page (`side-chat-home.tsx`).
 */
import type { Context } from '../../shared/context-types.ts'

/** The host resource address of one side conversation child. */
export const SIDECHAT_ADDRESS = 'dsh-resource://sidechat/session/'

/** One session list row, structurally (the fields these surfaces read). */
export interface SidechatListRow {
  id: string
  displayTitle: string
  origin?: 'subagent' | 'side'
  parentId?: string
  running?: boolean
}

/** The session list snapshot, structurally (only the rows read here). */
export interface SidechatList {
  byId: Record<string, SidechatListRow>
  projectionsBySession?: Readonly<Record<string, {
    values?: { sideConversations?: readonly string[] }
  }>>
}

/** The client sessions face these surfaces use. */
export interface SidechatSessionsFace {
  list?: {
    getSnapshot: () => SidechatList
    subscribe: (listener: () => void) => () => void
  }
  fork?: (opts: { sessionId: string }) => Promise<string>
  binding?: (id: string) => { session: { rename: (title: string) => Promise<unknown> } } | undefined
  open?: (id: string) => void
}

/** The right-Sidebar face that opens one child's tab. */
interface SidechatSidebarRight {
  readonly mounted?: { getSnapshot: () => string | undefined }
  openResourceIn?: (sessionId: string, address: string) => void
}

/** An empty snapshot for a context without the sessions service. */
export const EMPTY_SIDECHAT_LIST: SidechatList = { byId: {} }

/**
 * The side conversations one main conversation forked.
 *
 * The source's `sideConversations` projection is authoritative (it is what the
 * official Session panel section lists); before that projection is loaded it
 * is read as empty, and the live rows answer the same question from their
 * durable `origin`/`parentId`.
 * @param list - the session list snapshot.
 * @param parentId - the main conversation.
 * @returns child rows in projection order; unknown rows are skipped.
 */
export function sidechatChildrenOf(list: SidechatList, parentId: string | undefined): SidechatListRow[] {
  const projected = parentId === undefined
    ? undefined
    : list.projectionsBySession?.[parentId]?.values?.sideConversations
  const ids = projected ?? Object.values(list.byId)
    .filter(row => row.origin === 'side' && row.parentId === parentId)
    .map(row => row.id)
  const seen = new Set<string>()
  const rows: SidechatListRow[] = []
  for (const id of ids) {
    if (seen.has(id))
      continue
    seen.add(id)
    const row = list.byId[id]
    if (row !== undefined)
      rows.push(row)
  }
  return rows
}

/**
 * The siblings offered by the header switch menu: every side conversation of
 * the same source except the one whose header is open.
 * @param list - the session list snapshot.
 * @param sessionId - the open side conversation.
 * @param parentId - its source conversation, when known.
 * @returns sibling rows in projection order.
 */
export function sidechatSiblingsOf(
  list: SidechatList,
  sessionId: string,
  parentId: string | undefined,
): SidechatListRow[] {
  return sidechatChildrenOf(list, parentId).filter(row => row.id !== sessionId)
}

/**
 * Open one side conversation in the right Sidebar of the mounted conversation
 * (exactly what the official Session panel section does).
 * @param ctx - the client context.
 * @param fallbackSessionId - the conversation to host the tab when none is mounted.
 * @param childId - the side conversation to open.
 */
export function openSidechatTab(ctx: Context, fallbackSessionId: string, childId: string): void {
  const right = ctx.get('sidebarRight') as unknown as SidechatSidebarRight | undefined
  if (right?.openResourceIn === undefined)
    return
  const mounted = right.mounted?.getSnapshot()
  const host = mounted !== undefined && mounted !== ''
    ? mounted
    : fallbackSessionId
  right.openResourceIn(host, `${SIDECHAT_ADDRESS}${encodeURIComponent(childId)}`)
}

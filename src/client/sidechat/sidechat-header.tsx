import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Context } from '../../shared/context-types.ts'
import type { SidechatList, SidechatListRow, SidechatSessionsFace } from './sidechat-list.ts'
import {
  IconBranchOutlineMedium,
  IconEllipsisOutlineMedium,
  IconNewChatOutlineMedium,
  IconPlusOutlineRegular,
  IconSaveOutlineMedium,
  IconSaveOutlineRegular,
  Menu,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * The plugin's side-conversation controls, docked in the host composer tool row
 * of an OFFICIAL side conversation.
 *
 * The official plugin owns the tab, the transcript and the composer; its
 * EMBEDDED conversation renders no Session header, so the composer row is the
 * one always-visible strip of chrome. The plugin's own actions adapt to the
 * space that row has:
 *
 * - WIDE (the normal docked pane): each action is its own quiet glyph —
 *   new side conversation, the side-conversation selector, and save as new
 *   session — sitting on the LEFT of the composer row, beside the Host's
 *   permission mode, so the right side stays the model + send cluster.
 * - NARROW (a floating/narrow pane): those three fold into one "more" glyph
 *   whose menu carries them, so the row never overflows.
 *
 * The actions themselves:
 * - new side conversation — forks the source conversation and opens its tab;
 * - selector — the source's side conversations, from the same
 *   `sideConversations` projection the official Session panel section lists;
 * - save as new session — a plain `sessions.fork` of this child (omitting
 *   `origin`, so the Host creates an ORDINARY Session) renamed to the side
 *   conversation's title and opened.
 *
 * The occupant renders nothing for a main conversation and nothing for a
 * subagent child (those have no side conversations of their own).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '../locales/index.ts'
import { IconButton } from '../ui/index.ts'
import css from './sidechat-header.module.css'
import {
  EMPTY_SIDECHAT_LIST,
  openSidechatTab,

  sidechatSiblingsOf,
} from './sidechat-list.ts'
import { openOfficialSidechat } from './sidechat-official.tsx'

/**
 * Composer-card width below which the three actions fold into the "more" menu.
 * Above it the row has room for three 32px controls next to the host's own
 * (already icon-only) controls; below it, one control is the honest maximum.
 */
const WIDE_MIN_WIDTH = 480

/** Fork a fresh side conversation from the source and open its tab. */
async function createSidechat(ctx: Context, parentId: string): Promise<void> {
  await openOfficialSidechat(ctx, parentId, '')
}

/**
 * Promote the side conversation into an ordinary top-level Session.
 *
 * Omitting `origin` is what tells the Host to create an ordinary Session: the
 * fork's prefix is the side conversation's latest completed turn, and the
 * child is renamed back to the side title (a numbered fork title would read as
 * another side conversation). The side child keeps existing either way.
 */
async function saveAsNewSession(ctx: Context, row: SidechatListRow): Promise<void> {
  const sessions = ctx.get('sessions') as unknown as SidechatSessionsFace | undefined
  if (sessions?.fork === undefined)
    throw new Error('session fork is unavailable')
  const childId = await sessions.fork({ sessionId: row.id })
  const binding = sessions.binding?.(childId)
  const title = row.displayTitle.trim()
  if (binding !== undefined && title !== '')
    await binding.session.rename(title)
  sessions.open?.(childId)
}

/** Props the host's session-scoped composer-right seat delivers. */
interface ComposerActionProps {
  sessionId: string
}

/**
 * Render the side-conversation controls beside the host composer's submit
 * action, as glyphs when the row has room and as one "more" menu when it does
 * not.
 *
 * A non-side Session renders nothing at all (the seat is shared with every
 * conversation in the app).
 * @param props - the host session id plus the plugin context.
 * @returns the controls, or null outside a side conversation.
 */
export function SidechatComposerMenu({ ctx, sessionId }: { ctx: Context } & ComposerActionProps) {
  const sessions = ctx.get('sessions') as unknown as SidechatSessionsFace | undefined
  const store = sessions?.list
  // Stable subscribe/getSnapshot identities: the host's session list notifies
  // its subscribers on every session mutation, and a fresh closure per render
  // would make React resubscribe on each of those notifications.
  const subscribe = useCallback(
    (onChange: () => void) => (store === undefined
      ? () => {}
      : store.subscribe(onChange)),
    [store],
  )
  const snapshot = useCallback(() => store?.getSnapshot() ?? EMPTY_SIDECHAT_LIST, [store])
  const list = useSyncExternalStore(subscribe, snapshot)
  const [menuOpen, setMenuOpen] = useState(false)
  const [threadsOpen, setThreadsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [wide, setWide] = useState(true)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  // The row's own width decides the variant: the pane is resizable (and can be
  // a floating panel), so this is measured rather than assumed.
  useEffect(() => {
    const card = anchorRef.current?.closest('[data-composer-card]')
    if (!(card instanceof HTMLElement))
      return
    const apply = (width: number): void => { setWide(width >= WIDE_MIN_WIDTH) }
    apply(card.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined')
      return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined)
        apply(entry.contentRect.width)
    })
    observer.observe(card)
    return () => { observer.disconnect() }
  }, [])
  const row: SidechatListRow | undefined = (list as SidechatList).byId[sessionId]
  if (row === undefined || row.origin !== 'side')
    return null
  const parentId = row.parentId
  const siblings = sidechatSiblingsOf(list, sessionId, parentId)
  const startNew = (): void => {
    if (parentId === undefined)
      return
    void createSidechat(ctx, parentId).catch((error: unknown) => {
      console.error('[dsh-better-sidebar] new side conversation failed:', error)
    })
  }
  const save = (): void => {
    setBusy(true)
    void saveAsNewSession(ctx, row).catch((error: unknown) => {
      console.error('[dsh-better-sidebar] save side conversation failed:', error)
    }).finally(() => { setBusy(false) })
  }
  /** Every side conversation of the source, the current one included. */
  const threadItems: MenuEntry[] = [row, ...siblings].map(candidate => ({
    id: candidate.id,
    label: candidate.displayTitle,
    ...(candidate.running === true
      ? { icon: <StateDot state="ongoing" size={8} /> }
      : {}),
  }))
  /** The narrow variant's single menu: new, the sibling list, save. */
  const menuItems: MenuEntry[] = [
    {
      id: '$new',
      label: t('sideChatNew'),
      icon: <IconPlusOutlineRegular />,
    },
  ]
  if (siblings.length > 0) {
    menuItems.push({ type: 'separator', id: '$siblings-sep' })
    for (const sibling of siblings) {
      menuItems.push({
        id: sibling.id,
        label: sibling.displayTitle,
        ...(sibling.running === true
          ? { icon: <StateDot state="ongoing" size={8} /> }
          : {}),
      })
    }
  }
  menuItems.push({ type: 'separator', id: '$save-sep' })
  menuItems.push({
    id: '$save',
    label: t('sideChatSave'),
    icon: <IconSaveOutlineRegular />,
  })
  return (
    <span ref={anchorRef} className={css.actions} data-better-sidechat-actions="">
      {wide
        ? (
            <>
              <IconButton
                size="md"
                className={css.action}
                icon={<IconNewChatOutlineMedium size={16} />}
                label={t('sideChatNew')}
                onClick={startNew}
                data-better-sidechat-quick-new=""
              />
              <Menu
                open={threadsOpen}
                anchor={(
                  <IconButton
                    size="md"
                    className={css.action}
                    icon={<IconBranchOutlineMedium size={16} />}
                    label={t('sideChatThreads')}
                    onClick={() => { setThreadsOpen(value => !value) }}
                    data-better-sidechat-quick-switch=""
                  />
                )}
                items={threadItems}
                selectedId={sessionId}
                onSelect={(id) => {
                  setThreadsOpen(false)
                  openSidechatTab(ctx, parentId ?? sessionId, id)
                }}
                onClose={() => { setThreadsOpen(false) }}
                align="end"
                portal
                dense
              />
              <IconButton
                size="md"
                className={css.action}
                icon={<IconSaveOutlineMedium size={16} />}
                label={t('sideChatSave')}
                disabled={busy}
                onClick={save}
                data-better-sidechat-quick-save=""
              />
            </>
          )
        : (
            <Menu
              open={menuOpen}
              anchor={(
                <IconButton
                  size="md"
                  className={css.action}
                  icon={<IconEllipsisOutlineMedium size={16} />}
                  label={t('sideChatActions')}
                  onClick={() => { setMenuOpen(value => !value) }}
                  data-better-sidechat-menu=""
                />
              )}
              items={menuItems}
              selectedId={sessionId}
              onSelect={(id) => {
                setMenuOpen(false)
                if (busy)
                  return
                if (id === '$new') {
                  startNew()
                  return
                }
                if (id === '$save') {
                  save()
                  return
                }
                openSidechatTab(ctx, parentId ?? sessionId, id)
              }}
              onClose={() => { setMenuOpen(false) }}
              align="end"
              portal
              dense
            />
          )}
    </span>
  )
}

/**
 * Take the composer's left-hand control seat (after the permission mode) and
 * render the controls only for side conversations. `inject` waits for the conversation plugin's
 * declaration, so this stays inert on a host that renders no composer.
 * @param ctx - the client context.
 * @returns a disposer releasing the occupant.
 */
export function registerSidechatComposerMenu(ctx: Context): () => void {
  try {
    return ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
      { name: 'conversation.input.left', id: 'dsh-better-sidebar:sidechat-menu' },
      (props: ComposerActionProps) => <SidechatComposerMenu ctx={ctx} sessionId={props.sessionId} />,
    ))
  }
  catch (error) {
    console.error('[dsh-better-sidebar] side-chat composer menu registration failed:', error)
    return () => {}
  }
}

import type { ReactNode } from 'react'
import type { Context } from '../../shared/context-types.ts'
import type { SidebarPrefs } from '../../shared/prefs-shared.ts'
import type { BetterSidebarService } from '../service.ts'
import type { SidebarStore } from '../shell/state.ts'
import type { OfficialSidechatFailureKey } from '../sidechat/sidechat-official.tsx'
import type { HostShellCatalog } from '../terminal/terminal-client.ts'
import type { NativeGuideCatalog, NativeGuideEntry } from './guide-catalog.ts'
import {
  IconEllipsisOutlineRegular,
  IconPluginPinwheelOutlineRegular,
  IconPlusOutlineRegular,
  IconSettingsOutlineRegular,
  Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * The plugin's start page: the native guide slot's chain replacement.
 *
 * It draws the host's registered guide cards itself so the page can use a
 * two-column grid, a configurable row budget, and a "More" card. A card is
 * opened through the guide tab's own actions, exactly like the shipped guide
 * does, so the guide tab is replaced rather than left behind.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '../locales/index.ts'
import {
  forkOfficialSidechat,
  officialSidechatAddress,
  officialSidechatFailureKey,

  officialSidechatInstalled,
  sidechatSourceOf,
} from '../sidechat/sidechat-official.tsx'
import { IconButton } from '../ui/index.ts'
import { mergeGuideEntries } from './guide-catalog.ts'
import { GuideEntryIcon } from './guide-icon.tsx'
import { columnsForWidth, computeGuideLayout, moveGuideEntry, orderGuideEntries } from './guide-layout.ts'
import { GuideOrderDialog } from './guide-order.tsx'
import { saveGuideOrder, saveGuideRows, setGuideEntryEnabled, setGuideEntryHidden } from './guide-prefs.ts'
import css from './guide.module.css'

/** The terminal service slice the card's native menu needs. */
export interface GuideShellMenu {
  launchShells: (signal: AbortSignal) => Promise<HostShellCatalog>
  selectShell: (path: string) => void
}

/** The native tab actions a guide card opens through (structurally the host's). */
interface GuideActions {
  openTab: (kind: string, options: { replaceTab?: boolean, params?: Record<string, unknown> }) => void
  openResource?: (address: string, options?: { replaceTab?: boolean }) => void
  close: () => void
}

/** What the chain component receives from the native registration. */
export interface NativeGuideProps {
  /** Host-injected hook for the guide tab's own record. */
  useTabInfo?: () => { tab: { actions: GuideActions } } | undefined
  /** The client context (the side-chat card routes by the engine setting). */
  ctx?: Context
  /** The session the guide belongs to (the official fork starts from it). */
  sessionId?: string | undefined
  catalog: NativeGuideCatalog
  store: SidebarStore
  /** The plugin registry, so disabled types stay in the reorder inventory. */
  service: BetterSidebarService
  /** Present only when the host exposes both shell catalog and selection. */
  shellMenu?: GuideShellMenu | undefined
  /** Host plugin discovery action, when the service exists. */
  onBrowsePlugins?: () => void
  /** Host "create your plugin" action, when the workspace can start a session. */
  onCreatePlugin?: () => void
  /** Open the same Sidebar settings used elsewhere in the plugin. */
  onOpenSettings?: () => void
}

/** The grid's inputs, extracted for direct rendering in tests. */
export interface GuideGridProps {
  entries: readonly NativeGuideEntry[]
  prefs: Pick<SidebarPrefs, 'guideOrder' | 'guideHidden' | 'guideRows' | 'guideAlign' | 'tabsEnabled'>
  /** Pane width in CSS pixels. */
  width: number
  onOpen: (entry: NativeGuideEntry, params?: Record<string, unknown>) => void
  /**
   * Move one card one place. The CALLER owns the order computation so it can
   * read the latest local order at click time (two presses inside one render
   * must accumulate, #1339).
   */
  onMove?: (key: string, delta: -1 | 1) => void
  onToggleHidden?: (entry: NativeGuideEntry, hidden: boolean) => void
  onSaveRows?: (rows: number) => void
  /** The editable inventory (live cards plus disabled plugin descriptors). */
  inventory?: readonly NativeGuideEntry[]
  /** Host "Browse other plugins" action, when the navigation service exists. */
  onBrowsePlugins?: () => void
  /** Host "Create your plugin" action, when the workspace can start a session. */
  onCreatePlugin?: () => void
  /** Open the same Sidebar settings used elsewhere in the plugin. */
  onOpenSettings?: () => void
  shellMenu?: GuideShellMenu | undefined
}

/**
 * Menu glyphs sit in a fixed 14px box; some custom icons keep their own
 *  baseline, so center the SVG explicitly or it rides 2px above the label.
 */
function menuIcon(icon: ReactNode): ReactNode {
  return <span className={css.menuIcon} aria-hidden="true">{icon}</span>
}

/** The terminal card's shell menu: the host's shell catalog, drawn natively here. */
function TerminalMenu(props: {
  entry: NativeGuideEntry
  shellMenu: GuideShellMenu
  onOpen: (entry: NativeGuideEntry, params?: Record<string, unknown>) => void
}) {
  const { entry, shellMenu, onOpen } = props
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<
    | { phase: 'loading' }
    | { phase: 'ready', shells: HostShellCatalog['shells'], selected?: string }
    | { phase: 'failed', message: string }
  >({ phase: 'loading' })

  useEffect(() => {
    if (!open)
      return
    const lifetime = new AbortController()
    let live = true
    setState({ phase: 'loading' })
    Promise.resolve()
      .then(() => shellMenu.launchShells(lifetime.signal))
      .then((catalog) => {
        if (!live)
          return
        setState({
          phase: 'ready',
          shells: catalog.shells,
          ...(catalog.selectedShell === undefined
            ? {}
            : { selected: catalog.selectedShell }),
        })
      }, (error: unknown) => {
        if (!live)
          return
        setState({
          phase: 'failed',
          message: error instanceof Error
            ? error.message
            : String(error),
        })
      })
    return () => {
      live = false
      lifetime.abort()
    }
  }, [open, attempt, shellMenu])

  const items = state.phase === 'loading'
    ? [
        {
          id: 'loading',
          label: t('loading'),
          disabled: true,
        },
      ]
    : state.phase === 'failed'
      ? [
          {
            id: 'failed',
            label: t('guideShellFailed', { error: state.message }),
            disabled: true,
          },
          {
            id: 'retry',
            label: t('terminalRetry'),
          },
        ]
      : state.shells.length === 0
        ? [
            {
              id: 'empty',
              label: t('guideShellEmpty'),
              disabled: true,
            },
          ]
        : state.shells.map(shell => ({ id: shell.path, label: shell.name }))

  return (
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      portal
      autoFocus
      align="end"
      items={items}
      selectedId={state.phase === 'ready'
        ? state.selected
        : undefined}
      onSelect={(id) => {
        if (state.phase === 'failed') {
          if (id === 'retry')
            setAttempt(value => value + 1)
          return
        }
        if (state.phase !== 'ready')
          return
        shellMenu.selectShell(id)
        setOpen(false)
        onOpen(entry, { shellPath: id })
      }}
      anchor={(
        <IconButton
          size="sm"
          className={css.cardMenuButton}
          data-guide-shell-menu="true"
          icon={<IconEllipsisOutlineRegular size={14} />}
          label={t('terminal')}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { setOpen(value => !value) }}
        />
      )}
    />
  )
}

/** One card in the start-page grid. */
function GuideCard(props: {
  entry: NativeGuideEntry
  onOpen: (entry: NativeGuideEntry, params?: Record<string, unknown>) => void
  shellMenu?: GuideShellMenu | undefined
}) {
  const { entry, onOpen, shellMenu } = props
  const description = entry.description?.()
  const terminal = entry.kind === 'terminal' && shellMenu !== undefined
  return (
    <div className={css.card} data-sidebar-right-guide-entry={entry.kind}>
      <button
        type="button"
        className={css.cardMain}
        aria-label={description === undefined
          ? entry.title()
          : `${entry.title()} ${description}`}
        onClick={() => { onOpen(entry) }}
      >
        <span className={css.cardIcon} aria-hidden="true"><GuideEntryIcon icon={entry.icon} /></span>
        <span className={css.cardText}>
          <span className={css.cardTitle}>{entry.title()}</span>
          {description === undefined
            ? null
            : <span className={css.cardDesc}>{description}</span>}
        </span>
      </button>
      {terminal
        ? <TerminalMenu entry={entry} shellMenu={shellMenu} onOpen={onOpen} />
        : null}
    </div>
  )
}

/** The whole start-page grid, including the More card and the order dialog. */
export function GuideGrid(props: GuideGridProps) {
  const {
    entries,
    prefs,
    width,
    onOpen,
    onMove,
    onToggleHidden,
    onSaveRows,
    onBrowsePlugins,
    onCreatePlugin,
    onOpenSettings,
    shellMenu,
  } = props
  const inventory = props.inventory ?? entries
  const [orderOpen, setOrderOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  // A Better Sidebar type's switch is the FEATURE switch (tabsEnabled), not
  // the start-page visibility map; older guideHidden keys for those types are
  // ignored so the two surfaces cannot disagree.
  const hiddenForLayout: Record<string, boolean> = { ...prefs.guideHidden }
  for (const entry of entries) {
    if (entry.descriptorId !== undefined)
      delete hiddenForLayout[entry.key]
  }
  const layout = computeGuideLayout(entries, {
    order: prefs.guideOrder,
    hidden: hiddenForLayout,
    rows: prefs.guideRows,
    width,
    // The More card is also the home of the host's plugin discovery/creation
    // actions, so it stays available even when every tab fits.
    reserveMore: true,
  })
  const orderedAll = orderGuideEntries(inventory, prefs.guideOrder)
  const switchHidden: Record<string, boolean> = {}
  for (const entry of orderedAll) {
    switchHidden[entry.key] = entry.descriptorId === undefined
      ? prefs.guideHidden[entry.key] === true
      : prefs.tabsEnabled[entry.descriptorId] === false
  }

  const hostActions = [
    ...(onBrowsePlugins === undefined
      ? []
      : [
          {
            id: 'browse',
            label: t('guideBrowsePlugins'),
            icon: menuIcon(<IconPluginPinwheelOutlineRegular size={16} />),
          },
        ]),
    ...(onCreatePlugin === undefined
      ? []
      : [
          {
            id: 'create',
            label: t('guideCreatePlugin'),
            icon: menuIcon(<IconPlusOutlineRegular size={16} />),
          },
        ]),
  ]
  const moreItems = [
    ...layout.overflow.map(entry => ({
      id: `open:${entry.key}`,
      label: entry.title(),
      icon: menuIcon(<GuideEntryIcon icon={entry.icon} />),
    })),
    ...(layout.overflow.length === 0
      ? []
      : [
          { type: 'separator' as const, id: 'overflow-separator' },
        ]),
    ...hostActions,
    ...(hostActions.length === 0
      ? []
      : [
          { type: 'separator' as const, id: 'actions-separator' },
        ]),
    {
      id: 'order',
      label: t('guideOrder'),
      icon: menuIcon(<IconEllipsisOutlineRegular size={14} />),
    },
    ...(onOpenSettings === undefined
      ? []
      : [
          {
            id: 'settings',
            label: t('clueSettingsWindowTitle'),
            icon: menuIcon(<IconSettingsOutlineRegular size={14} />),
          },
        ]),
  ]

  /** The grid body; the More anchor is a card-sized Menu trigger. */
  const moreCard = (
    <div className={css.moreSlot}>
      <Menu
        open={moreOpen}
        onClose={() => { setMoreOpen(false) }}
        portal
        autoFocus
        align="end"
        items={moreItems}
        onSelect={(id) => {
          setMoreOpen(false)
          if (id === 'browse') {
            onBrowsePlugins?.()
            return
          }
          if (id === 'create') {
            onCreatePlugin?.()
            return
          }
          if (id === 'settings') {
            onOpenSettings?.()
            return
          }
          if (id === 'order') {
            setOrderOpen(true)
            return
          }
          if (!id.startsWith('open:'))
            return
          const key = id.slice('open:'.length)
          const entry = layout.overflow.find(candidate => candidate.key === key)
          if (entry !== undefined)
            onOpen(entry)
        }}
        anchor={(
          <button
            type="button"
            className={clsx(css.card, css.moreCard)}
            data-guide-more="true"
            aria-label={t('guideMore')}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => { setMoreOpen(value => !value) }}
          >
            <span className={css.cardIcon} aria-hidden="true">
              <IconEllipsisOutlineRegular size={18} />
            </span>
            <span className={css.cardText}>
              <span className={css.cardTitle}>{t('guideMore')}</span>
            </span>
          </button>
        )}
      />
    </div>
  )

  return (
    <div
      className={css.guide}
      data-guide-columns={layout.columns}
      data-guide-rows={layout.rows}
      data-guide-align={prefs.guideAlign}
    >
      {layout.visible.length === 0 && !layout.showMore
        ? (
            <p className={css.empty}>{t('guideEmpty')}</p>
          )
        : (
            <div className={clsx(css.grid, layout.columns === 2
              ? css.gridTwo
              : css.gridOne)}
            >
              {layout.visible.map(entry => (
                <GuideCard key={entry.key} entry={entry} onOpen={onOpen} shellMenu={shellMenu} />
              ))}
              {layout.showMore ? moreCard : null}
            </div>
          )}
      <GuideOrderDialog
        open={orderOpen}
        onClose={() => { setOrderOpen(false) }}
        entries={orderedAll}
        hidden={switchHidden}
        onMove={(key, delta) => { onMove?.(key, delta) }}
        onToggle={(entry, hidden) => { onToggleHidden?.(entry, hidden) }}
        rows={prefs.guideRows}
        onRows={(next) => { onSaveRows?.(next) }}
      />
    </div>
  )
}

/** Measure the pane width so the grid can choose one or two columns. */
function useGuideWidth(ref: { current: HTMLDivElement | null }): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const node = ref.current
    if (node === null)
      return
    const measure = (): void => { setWidth(node.clientWidth) }
    measure()
    if (typeof ResizeObserver === 'undefined')
      return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [ref])
  return width
}

/** The chain component registered into the host's guide slot. */
export function NativeGuide(props: NativeGuideProps) {
  const { catalog, store, service, shellMenu, onBrowsePlugins, onCreatePlugin, onOpenSettings, useTabInfo, ctx, sessionId } = props
  const entries = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot, catalog.getSnapshot)
  const [descriptors, setDescriptors] = useState(() => service.getTabs())
  useEffect(() => service.subscribe(() => setDescriptors(service.getTabs())), [service])
  // The store's members are methods (they read their receiver); bind them
  // through arrows or useSyncExternalStore crashes on the first render.
  const snapshot = useSyncExternalStore(
    listener => store.subscribe(listener),
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  )
  const prefs = snapshot.prefs
  // The official side-chat plugin registers its own guide card (kind
  // `sidechat`) that opens its tab first and forks inside it. On a session
  // without a started turn that leaves a tab stuck on “Opening conversation…”;
  // our own card starts the conversation in one click, so hide the duplicate
  // while the COMPATIBLE official plugin (tab + Remote) is active. An outdated
  // legacy plugin keeps its own card as a fallback.
  const cardEntries = ctx !== undefined && officialSidechatInstalled(ctx)
    ? entries.filter(entry => entry.kind !== 'sidechat')
    : entries
  const liveEntries = cardEntries.filter(entry => entry.descriptorId === undefined
    || prefs.tabsEnabled[entry.descriptorId] !== false)
  const inventory = mergeGuideEntries(cardEntries, descriptors, prefs.tabsEnabled)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const width = useGuideWidth(rootRef)
  const actions = useTabInfo?.()?.tab.actions
  // The last failed fork's cause: only `session/fork-unavailable` means the
  // source lacks a started turn, and the other errors get their own message.
  const [forkNotice, setForkNotice] = useState<OfficialSidechatFailureKey | null>(null)

  /**
   * The order a reorder press builds on, read at CLICK time. The store is
   * updated on every press, so two presses inside one render still accumulate
   * instead of both computing the same next array (#1339).
   */
  const moveOrder = (key: string, delta: -1 | 1): void => {
    const current = store.getPrefs()
    const keys = orderGuideEntries(
      mergeGuideEntries(cardEntries, service.getTabs(), current.tabsEnabled),
      current.guideOrder,
    ).map(entry => entry.key)
    const next = moveGuideEntry(keys, key, delta)
    if (next !== null)
      saveGuideOrder(store, next)
  }

  const open = (entry: NativeGuideEntry, params?: Record<string, unknown>): void => {
    if (actions === undefined)
      return
    // One click, one new side conversation: with the official plugin in force
    // the card forks the current conversation and opens the official tab —
    // there is no intermediate page to click through. Only a deployment
    // WITHOUT the plugin opens the plugin's install page instead.
    if (entry.descriptorId === 'sidechat' && ctx !== undefined && sessionId !== undefined
      && officialSidechatInstalled(ctx)) {
      // Fork first, then REPLACE this guide tab with the conversation: the
      // guide sheet disappears exactly like the host's own card opens, instead
      // of leaving a "Start" tab beside the new conversation. When the official
      // plugin is missing or outdated the click falls through to our hub tab,
      // which explains the compatible-plugin state instead of attempting a
      // fork the legacy plugin cannot serve.
      setForkNotice(null)
      void forkOfficialSidechat(ctx, sidechatSourceOf(ctx, sessionId), '').then((childId) => {
        const address = officialSidechatAddress(childId)
        if (actions.openResource !== undefined) {
          actions.openResource(address, { replaceTab: true })
          return
        }
        actions.openTab(entry.kind, { replaceTab: true })
        actions.close()
        const right = ctx.get('sidebarRight') as { openResourceIn?: (session: string, address: string) => void } | undefined
        right?.openResourceIn?.(sessionId, address)
      }).catch((error: unknown) => {
        console.error('[dsh-better-sidebar] new side conversation failed:', error)
        setForkNotice(officialSidechatFailureKey(error))
      })
      return
    }
    actions.openTab(entry.kind, {
      replaceTab: true,
      ...(params === undefined
        ? {}
        : { params }),
    })
    actions.close()
  }

  return (
    <div
      ref={rootRef}
      className={clsx(css.root, prefs.guideAlign === 'top'
        ? css.rootTop
        : css.rootCenter)}
      data-sidebar-right-guide=""
      data-dsh-guide-grid="true"
      data-guide-columns={columnsForWidth(width)}
      data-guide-rows={prefs.guideRows}
      data-guide-align={prefs.guideAlign}
    >
      <GuideGrid
        entries={liveEntries}
        inventory={inventory}
        prefs={prefs}
        width={width}
        onOpen={open}
        onMove={moveOrder}
        onToggleHidden={(entry, hidden) => {
          if (entry.descriptorId === undefined)
            setGuideEntryHidden(store, entry.key, hidden)
          else setGuideEntryEnabled(store, entry.descriptorId, !hidden)
        }}
        onSaveRows={(next) => { saveGuideRows(store, next) }}
        onBrowsePlugins={onBrowsePlugins}
        onCreatePlugin={onCreatePlugin}
        onOpenSettings={onOpenSettings}
        shellMenu={shellMenu}
      />
      {forkNotice !== null && (
        <div className={css.forkNotice} role="status" data-better-sidechat-fork-notice={forkNotice}>
          {t(forkNotice)}
        </div>
      )}
    </div>
  )
}

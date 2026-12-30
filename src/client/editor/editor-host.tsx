import type { Context } from '../../shared/context-types.ts'
import type { EditLimitReason } from '../../shared/editor-limits.ts'
import type { ClueSelectionActionTarget } from '../clues/selection-actions.tsx'
import type { EditorToolbarControls, EditorToolbarState, FileViewerDescriptor, TabActionDescriptor } from '../service.ts'
import type { SessionScope } from '../shell/api.ts'
import type { SidebarStore, SidebarTab } from '../shell/state.ts'
import type { EditorLoadAction } from './editor-load.ts'
import { Button, IconCheckOutlineRegular, IconFolderOpenRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * The editor tab host: the single FILES WINDOW. It resolves a file's
 * previewer through the sidebar registry (`matchFileViewer`), fetches bytes
 * per the matched viewer's fetch strategy, and renders its component — or
 * the shared download pane when nothing can render the file. A tab without
 * a path (the seeded "Files" home) renders an empty-state hint instead of
 * the viewer loading flow; that path-less window IS the file explorer.
 *
 * The chrome depends on the `editorExplorer` mode (read reactively so
 * toggling it re-renders without a reload):
 * - merged (in-place): tree click / path-input Enter switch the CURRENT
 *   tab in place (updateTab rewrites path/title; the tab keeps its id and
 *   meta, so treeOpen/treeWidth survive the switch);
 * - split: they open through `openSidebarFile` (a per-path dedupe tab),
 *   and a PATH-LESS window is the standalone explorer — it renders ONLY
 *   the tree panel (search + FileTree, full-window), no editor chrome.
 *   Editor tabs (with a path) keep the full chrome in both modes.
 * The tree's context menu offers the explicit escapes in both modes: open
 * in a new tab (per-path dedupe) or to the side (a fresh tab in a fresh
 * rightward split of the current pane).
 *
 * The strategy dispatch is pure (planFirstMatch / planFsReadOutcome in
 * editor-load.ts); this component only wires it to the host APIs.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createElement } from 'react'
import { workspaceIdOfSession, workspaceLocationOf } from '../clues/workspace-id.ts'
import { baseName } from '../explorer/file-tree.tsx'
import { consumeLineTarget, peekLineTarget } from '../explorer/line-target.ts'
import { createOpenInApp } from '../explorer/open-in-app.ts'
import { openWithSshActive, openWithUrl, parseOpenWithConfig, resolveOpenWithTargets } from '../explorer/open-with.ts'
import { extOf, relativeTo, resolveNativeSidebarPath, resolveSidebarPath, workspaceRelativePath } from '../explorer/paths.ts'
import { openClaimedNativeFile, openSidebarFile } from '../explorer/sidebar-file.ts'
import { clearRetargetedPath, closePathTabs, consumeRetargetedPath, pathTabKey, retargetPathTabs } from '../explorer/tree-mutations.ts'
import { TreePanel } from '../explorer/tree-panel.tsx'
import { t } from '../locales/index.ts'
import { api, mediaUrl, SidebarApiError } from '../shell/api.ts'
import { createFrameBatcher } from '../shell/frame-batcher.ts'
import { fileOpKey, useFileOpStream } from '../shell/ops-stream.ts'
import { updatePluginSettings } from '../shell/plugin-settings.ts'
import { firstLeaf, insertLeafAt, leafWithTab, mintTabId } from '../shell/state.ts'
import { ActionButton, IconButton, LoadingIndicator, Tabs, TextInput } from '../ui/index.ts'
import { BinaryDownload } from './binary-download.tsx'
import { clearEditorDirty, isEditorDirty, setEditorDirty } from './editor-dirty.ts'
import { clearDraftBackup } from './editor-draft-backup.ts'
import { isDirectoryReadError, planFirstMatch, planFsReadOutcome } from './editor-load.ts'
import css from './editor.module.css'
import { MarkdownFontStepper } from './markdown-font-stepper.tsx'
import { isWindowsAbsolutePath, markdownPathRepairCandidates } from './markdown-path-repair.ts'
import { ViewerRecommendationCard } from './viewer-recommendation.tsx'

/**
 * Resolve a descriptor's `string | (() => string)` text, first non-empty wins.
 * A throwing thunk is logged and skipped: one broken label must not take the
 * whole header down.
 */
function textOf(...values: Array<string | (() => string) | undefined>): string {
  for (const value of values) {
    if (value === undefined)
      continue
    if (typeof value === 'string') {
      if (value !== '')
        return value
      continue
    }
    try {
      const text = value()
      if (typeof text === 'string' && text !== '')
        return text
    }
    catch (error) {
      console.error('[dsh-better-sidebar] tab action label error:', error)
    }
  }
  return ''
}

/** One landing navigation the editor host has read from the side channel. */
interface LineNav { key: string, nonce: number | null, end?: number }

type EditorLoad
  = | { status: 'loading' }
    | { status: 'error', message: string, fileNotFound?: boolean, windowsAbsolutePath?: boolean, repairStatus?: 'searching' | 'done', repairMatches?: string[], repairError?: string }
    | { status: 'ready', viewer: FileViewerDescriptor, content?: string, size?: number, largeFile?: { size: number, reason?: EditLimitReason }, mtimeMs?: number, mediaUrl?: string, customData?: unknown }
    | { status: 'binary' }

/** The docked tree panel's width bounds (drag-resize clamps into them). */
const TREE_WIDTH_DEFAULT = 240
const TREE_WIDTH_MIN = 160
const TREE_WIDTH_MAX = 480

/**
 * Stable empty blob for the editor pluginSettings read (a fresh `?? {}`
 *  would change identity every snapshot and loop useSyncExternalStore).
 */
const EMPTY_PLUGIN_BLOB: Record<string, unknown> = {}

/** The tab's persisted meta object (a malformed meta reads as empty). */
function metaOf(tab: SidebarTab): Record<string, unknown> {
  return tab.meta !== null && typeof tab.meta === 'object' && !Array.isArray(tab.meta)
    ? tab.meta as Record<string, unknown>
    : {}
}

/**
 * Read the persisted tree-panel flag of one editor tab: an explicit
 *  boolean meta wins; otherwise path-less tabs (the seeded home) default
 *  open and file tabs default closed.
 */
function treeOpenOf(tab: SidebarTab): boolean {
  const treeOpen = metaOf(tab).treeOpen
  return typeof treeOpen === 'boolean'
    ? treeOpen
    : (tab.path === undefined || tab.path === '')
}

/** Read the persisted tree-panel width (clamped; default 240). */
function treeWidthOf(tab: SidebarTab): number {
  const width = metaOf(tab).treeWidth
  return typeof width === 'number' && Number.isFinite(width)
    ? Math.min(TREE_WIDTH_MAX, Math.max(TREE_WIDTH_MIN, Math.round(width)))
    : TREE_WIDTH_DEFAULT
}

/**
 * Merge a patch into the tab's persisted meta (rides the layout).
 *
 * `sessionId` is the seat session: native ids restart per session and every
 * visited tab's body stays mounted (0.1.7 `keepMounted`), so the tab this call
 * means must be named, not inferred from whichever seat is on screen.
 */
function patchMeta(ctx: Context, tab: SidebarTab, sessionId: string, patch: Record<string, unknown>): void {
  ctx.get('betterSidebar')?.updateTab(tab.id, {
    meta: {
      ...metaOf(tab),
      ...patch,
    },
  }, sessionId)
}

/** Clamp one dock width into the contract range. */
function clampTreeWidth(value: number): number {
  return Math.min(TREE_WIDTH_MAX, Math.max(TREE_WIDTH_MIN, Math.round(value)))
}

/**
 * Whether one external-open call was accepted: a rejected launch is logged
 *  for diagnosis and answered `false`, so the caller can surface it.
 */
function accepted(pending: Promise<unknown>): Promise<boolean> {
  return pending.then(
    () => true,
    (error: unknown) => {
      console.error('open external failed', error)
      return false
    },
  )
}

/**
 * Ask before a reload/switch drops a draft. A host without confirm blocks
 *  the action: refusing is recoverable, while silently discarding is not.
 *  (The tab-close guard intentionally proceeds instead — an unclosable tab
 *  is worse than one skipped prompt.)
 */
function confirmDiscard(message: string): boolean {
  return typeof window.confirm === 'function'
    ? window.confirm(message)
    : false
}

/** Project this exact file against the live registered workspace, never the session cwd. */
export function editorSelectionTargetOf(ctx: Context, sessionId: string, path: string): ClueSelectionActionTarget | undefined {
  try {
    const workspaceId = workspaceIdOfSession(ctx, sessionId)
    if (workspaceId === undefined)
      return undefined
    const location = workspaceLocationOf(ctx, workspaceId)
    if (location === undefined || !location.sessionIds.includes(sessionId))
      return undefined
    const relative = workspaceRelativePath(location.root, path)
    if (relative === undefined || relative === '.')
      return undefined
    const windows = /^[A-Z]:[\\/]/i.test(location.root) || /^[\\/]{2}/.test(location.root)
    if (!windows && !location.root.startsWith('/'))
      return undefined
    const extension = extOf(path)
    return {
      workspaceId,
      sessionId,
      resource: {
        sourceId: 'builtin.files',
        typeId: extension === 'md' || extension === 'markdown'
          ? 'builtin.files.markdown'
          : 'builtin.files.text',
        locator: {
          root: { kind: 'workspace', workspaceId },
          path: relative,
          dialect: windows ? 'win32' : 'posix',
        },
      },
    }
  }
  catch { return undefined }
}

export function EditorHost(props: {
  ctx: Context
  store: SidebarStore
  scope: SessionScope
  tab: SidebarTab
  /**
   * Whether this tab is the active one with its panel open: a parked tab
   *  must not keep polling (the workbench keeps every tab body mounted).
   */
  visible?: boolean
  expanded: string[]
  revealed: string[]
  onToggleDir: (path: string) => void
  onReferenceFile: (path: string, isDir: boolean) => void
  /**
   * Append a row's absolute path to the composer draft (passed through to
   *  the explorer tree; absent → no "add to conversation" row).
   */
  onAddToConversation?: (path: string, isDir: boolean) => void
}) {
  const { ctx, store, scope, tab, expanded, revealed, onToggleDir, onReferenceFile, onAddToConversation } = props
  const visible = props.visible !== false
  const path = tab.path ?? ''
  const title = tab.title
  // A callback crosses the lazy-editor bundle boundary by props. Reading the
  // registry at selection time avoids per-tab subscriptions and stale roots.
  const resolveSelectionTarget = useCallback(() => editorSelectionTargetOf(ctx, scope.sessionId, path), [ctx, scope.sessionId, path])
  // A folder window: the model's `sidebar_open` (or any caller) opens a
  // directory as an editor tab carrying `meta.dir: true` with the directory
  // as its path. It renders the file tree rooted at that folder instead of
  // the viewer loading flow (a directory is not a file).
  const isDir = metaOf(tab).dir === true
  const [load, setLoad] = useState<EditorLoad>({ status: 'loading' })
  const [fileErrorAction, setFileErrorAction] = useState<string | null>(null)
  // Manual refresh (issue #167): bumping the sequence re-runs the load effect
  // with the same path/scope — the only reload entry besides open/close.
  const [reloadSeq, setReloadSeq] = useState(0)

  /**
   * External header buttons (feature `tabActions`). The registry lives on the
   * client service, so the header subscribes to it instead of receiving the
   * list as a prop: an editor tab renders inside the host's tree, and the
   * plugins that contribute buttons activate AFTER this component mounted.
   */
  const tabActionService = ctx.get('betterSidebar')
  const [tabActions, setTabActions] = useState<readonly TabActionDescriptor[]>(
    () => tabActionService?.getTabActions() ?? [],
  )
  useEffect(() => {
    if (tabActionService === undefined)
      return
    const sync = (): void => { setTabActions(tabActionService.getTabActions()) }
    sync()
    return tabActionService.subscribe(sync)
  }, [tabActionService])

  /** A failure reported by an external action; cleared on the next reload. */
  const [actionError, setActionError] = useState<string | null>(null)
  /** Runs in flight, keyed `actionId:tabId`, so a double press is ignored. */
  const runningActions = useRef(new Set<string>())

  // The reference's landing line, SPENT once per open (#826).
  //
  // `tab.line` is one navigation, but the record keeps it for as long as the
  // tab is open (the host re-delivers its navigation on every notification).
  // The viewer cannot own that memory: a reload REMOUNTS it — this host swaps
  // in the loading row — and a fresh instance starts at preview mode with an
  // empty journal, so it would apply the same line again. For markdown/html
  // that means re-forcing the file into the editor, and since the preview
  // button reloads by design (#167 part B), the reader could never get back to
  // preview. This host survives every reload, so the spent line is remembered
  // here; the key carries the line, so a NEW reference re-arms it, and a file
  // switch drops it (coming back to a file is a fresh open).
  //
  // The identity is (key, nonce), not just the key: a SECOND click on the same
  // chip names the same `path#line`, and the host's navigation drops it (its
  // adapter only patches a `line` that moved), so the key alone would read as
  // "already spent" and the second click would neither jump nor flash. The
  // nonce rides the side channel (line-target.ts) and is bumped on every arm
  // of that key, so a re-click is a fresh navigation and no arm outlives it.
  const [spentLine, setSpentLine] = useState<LineNav | null>(null)
  const lineKey = tab.line === undefined
    ? null
    : `${path}#${tab.line}`
  // The pending range/identity for this landing. The peek is a PURE read on
  // purpose: React may render twice, and a discarded render must not eat the
  // arm the committed one still needs (the arm is consumed by the layout
  // effect below, after commit).
  const peeked = tab.line === undefined
    ? undefined
    : peekLineTarget(path, tab.line)
  // The navigation this host took for `lineKey`, kept across the renders in
  // between: the first commit shows the loading row (no viewer yet), so the
  // viewer's render must reuse the arm this host already read — otherwise the
  // flash range would be gone by the time the viewer exists.
  const lineNavRef = useRef<LineNav | null>(null)
  const previous = lineNavRef.current
  const nav = useMemo<LineNav | null>(() => {
    if (lineKey === null)
      return null
    if (peeked !== undefined) {
      return {
        key: lineKey,
        nonce: peeked.nonce,
        ...(peeked.end === undefined
          ? {}
          : { end: peeked.end }),
      }
    }
    return previous !== null && previous.key === lineKey
      ? previous
      : null
  }, [lineKey, peeked, previous])
  const isFreshLine = lineKey !== null && (
    spentLine === null
    || spentLine.key !== lineKey
    || (nav !== null && nav.nonce !== spentLine.nonce)
  )
  const lineEnd = isFreshLine ? nav?.end : undefined
  // The navigation this commit actually hands to the viewer, so the viewer's
  // consumption marks exactly that one spent (and not a newer arm).
  const handedLineRef = useRef<{ key: string, nonce: number | null } | null>(null)
  useLayoutEffect(() => {
    if (isFreshLine && lineKey !== null) {
      // A plain line open (no arm) still hands a navigation; its identity has
      // a null nonce, so the viewer can spend it like any other.
      lineNavRef.current = nav ?? { key: lineKey, nonce: null }
      handedLineRef.current = { key: lineKey, nonce: lineNavRef.current.nonce }
      // One shot per handed navigation: an ordinary open of the same line
      // later must not inherit this flash.
      if (tab.line !== undefined)
        consumeLineTarget(path, tab.line)
      return
    }
    handedLineRef.current = null
    if (nav === null)
      lineNavRef.current = null
  }, [
    nav,
    isFreshLine,
    lineKey,
    path,
    tab.line,
  ])
  const onLineConsumed = useCallback(() => {
    if (handedLineRef.current !== null)
      setSpentLine(handedLineRef.current)
  }, [])
  useEffect(() => { setSpentLine(null) }, [path])

  // Manual refresh (issue #167 + PR #228): a dirty draft is dropped by the
  // reload (the editor instance remounts), so confirm before discarding it.
  const refreshFile = (): void => {
    if (toolbar?.dirty === true && !confirmDiscard(t('refreshUnsavedConfirm')))
      return
    // The confirmed reload discards the live draft: its durable backup must
    // not offer the discarded bytes back on the next open.
    if (toolbar?.dirty === true)
      clearDraftBackup(scope.sessionId, path)
    setReloadSeq(sequence => sequence + 1)
  }

  // Reactive prefs read: flipping editorExplorer re-renders this tab with no
  // reload. The snapshot is the bare boolean so unrelated store churn never
  // re-renders the editor.
  const inPlace = useSyncExternalStore(
    useCallback((callback: () => void) => store.subscribe(callback), [store]),
    useCallback(() => store.getSnapshot().prefs.editorExplorer, [store]),
  )
  // The exclude-pattern list (VS Code files.exclude style): the HOST filters
  // the listing with it, so a changed list reloads the tree (FileTree wipes
  // its level cache when the list's VALUE changes). The snapshot array
  // identity is stable until prefs are rewritten, so useSyncExternalStore
  // stays quiet.
  const exclude = useSyncExternalStore(
    useCallback((callback: () => void) => store.subscribe(callback), [store]),
    useCallback(() => store.getSnapshot().prefs.explorerExclude, [store]),
  )
  // The DSH-native "open with" capability (host open-in-app): one adapter per
  // window, shared by every row menu below. The plugin no longer owns a
  // target list, a URL vocabulary or a spawn route — the host reports which
  // applications are actually installed for THIS path.
  const openInApp = useMemo(() => createOpenInApp(ctx), [ctx])
  // The plugin's own service (native-tab opens, "open to the side"): absent in
  // stripped-down hosts, where every flow degrades to the bottom workbench.
  const service = ctx.get('betterSidebar')
  // The file tree's "open with" configuration (pluginSettings['editor']): a
  // blob subscription, so a pin click or a settings-page edit re-renders the
  // menu immediately. The parsed config also drives which targets are shown
  // (SSH mode hides the host-local ones).
  const editorBlob = useSyncExternalStore(
    useCallback((callback: () => void) => store.subscribe(callback), [store]),
    useCallback(() => store.getSnapshot().prefs.pluginSettings.editor ?? EMPTY_PLUGIN_BLOB, [store]),
  )
  const openWithConfig = useMemo(() => parseOpenWithConfig(editorBlob.openWith), [editorBlob])
  const openWithTargets = useMemo(() => resolveOpenWithTargets(openWithConfig), [openWithConfig])
  // The declarative "always show the plugin's own targets" switch (the editor
  // card's pluginToggles row): a plain boolean on the SAME blob, so both the
  // settings page and the tree's menu see one value. Absent/false keeps the
  // host-first behavior (the tree decides what to hide).
  const openWithShowPluginTargets = editorBlob.openWithPluginTargets === true
  // A path-less tab shows the empty-state hint in merged mode — and in split
  // mode it is the standalone explorer (tree-only, see the render below). A
  // folder tab is a folder window in BOTH modes: the tree rooted at the
  // folder, no editor chrome.
  const showEmpty = path === ''
  const treeOnly = showEmpty && !inPlace
  const folderRoot = isDir ? path : undefined

  /**
   * Open a file from THIS window (tree click / search row / path input):
   * merged mode switches this tab in place (stable id, meta survives);
   * split mode opens a per-path dedupe tab through openSidebarFile.
   *
   * A file another native tab type claims (a `.drawio` canvas, say) diverts
   * to THAT type's tab in BOTH modes (#695) — an in-place switch would
   * swallow it into this plugin's editor, and the claiming type could never
   * render from the tree. Both helpers fall back verbatim for every other
   * file, so the editor keeps exactly its previous behavior.
   */
  const openFile = (absolute: string): void => {
    if (inPlace) {
      // A native tab type claims the file: it opens elsewhere and THIS editor
      // keeps its draft, so there is nothing to confirm.
      if (openClaimedNativeFile(ctx, scope.sessionId, scope.cwd, absolute))
        return
      // An in-place switch remounts the viewer, and the draft lives only in
      // that instance — ask before dropping it, reading the same dirty
      // registry the tab close uses. Re-opening the current path is not a
      // switch.
      if (absolute !== path && isEditorDirty(tab.id, scope.sessionId)) {
        if (!confirmDiscard(t('switchUnsavedConfirm')))
          return
        // The confirmed switch discards the live draft: drop its durable
        // backup too, or the next open would offer the discarded bytes back.
        clearDraftBackup(scope.sessionId, path)
      }
      ctx.get('betterSidebar')?.updateTab(tab.id, {
        path: absolute,
        title: baseName(absolute),
      }, scope.sessionId)
    }
    else {
      openSidebarFile(ctx, scope.sessionId, absolute, { cwd: scope.cwd })
    }
  }

  /** The context menu's explicit "new tab" escape (per-path dedupe). */
  const openFileNewTab = (absolute: string): void => {
    openSidebarFile(ctx, scope.sessionId, absolute, { cwd: scope.cwd })
  }

  /**
   * The context menu's "open to the side": a fresh editor tab (uid id — the
   * `'editor:' + path` convention would clash with the id safety net on a
   * second side-open of the same file) in a rightward split of THIS pane.
   *
   * Native right-Sidebar tabs do NOT live in `bottomSplits`, so the bottom
   * branch would fall through to `firstLeaf` — a pane the user has not
   * expanded, i.e. "nothing happened". Those tabs instead ask the host for a
   * second pane through the service (`target: 'side'` → the host's
   * `preferNewPane`), which is the same gesture in the surface the user is
   * actually looking at.
   */
  const openFileSide = (absolute: string): void => {
    // `store.tabOpen` answers from THIS session's own state map — the bottom
    // workbench's splits. A natively-hosted tab (right Sidebar) is absent
    // from them even while it is on screen.
    if (service !== undefined && !store.tabOpen(scope.sessionId, tab.id)) {
      // The seed names the editor type, but the native branch of openTab
      // turns an editor PATH seed into a resource address and lets the HOST's
      // tab registry decide the claiming type (#695) — a third-party type
      // with a more specific pattern receives this side gesture too.
      service.openTab({ type: 'editor', path: absolute, target: 'side' }, scope)
      return
    }
    store.reduce((state) => {
      const pane = leafWithTab(state.bottomSplits, tab.id) ?? firstLeaf(state.bottomSplits)
      const fresh: SidebarTab = {
        id: mintTabId(),
        type: 'editor',
        title: baseName(absolute),
        path: absolute,
        meta: { treeOpen: false },
      }
      const { node, leafId } = insertLeafAt(state.bottomSplits, pane.id, 'row', fresh, false)
      return { ...state, bottomSplits: node, activePane: leafId }
    })
  }

  /**
   * The context menu's "open with" action: reveal the path in the OS file
   *  manager, or hand the target's URL to its opener — local `file` URLs go
   *  to the host's external opener, while the SSH-remote form for
   *  VSCode-family editors launches on the browser/client machine (see
   *  api.openExternal).
   *
   *  Answers whether the hand-off was accepted. The host route now reports a
   *  real failure when EVERY opener candidate fails (see
   *  `src/open-external.ts`) instead of the old silent `{ started: true }`, so
   *  a refusal is returned to the tree, which renders it — the log stays for
   *  diagnosis. A missing handler on the other machine is still the OS's or
   *  browser's own dialog.
   */
  const openWith = (targetId: string, absolute: string): Promise<boolean> => {
    const target = openWithTargets.find(item => item.id === targetId)
    if (target === undefined)
      return Promise.resolve(false)
    if (target.kind === 'reveal') {
      return accepted(api.openExternal({ action: 'reveal', path: absolute }))
    }
    const url = openWithUrl(target, absolute, openWithConfig)
    if (url === undefined)
      return Promise.resolve(false)
    return accepted(api.openExternal({ action: 'url', url }))
  }

  /**
   * Toggle one target's pinned state. The write is serialized (see
   *  plugin-settings.ts) and the menu re-renders when the store prefs land.
   */
  const toggleOpenWithPin = (targetId: string): void => {
    updatePluginSettings(store, 'editor', (blob) => {
      const config = parseOpenWithConfig(blob.openWith)
      const pinned = config.pinned.includes(targetId)
        ? config.pinned.filter(id => id !== targetId)
        : [...config.pinned, targetId]
      return {
        ...blob,
        openWith: { ...config, pinned },
      }
    })
  }

  // Tree mutations reconcile the OPEN tabs (both split trees, the bottom
  // panel, free windows): a rename retargets its tab to the new path; a
  // delete closes tabs at or under the removed path. See tree-mutations.ts.
  const onPathRenamed = (oldPath: string, newPath: string): void => {
    retargetPathTabs(ctx, store, oldPath, newPath)
  }
  const onPathDeleted = (path: string): void => {
    closePathTabs(ctx, store, path, t('closeUnsavedConfirm'))
  }

  // The viewer's toolbar, hoisted into THIS header: the text editor reports
  // its state and registers its commands (both null/absent for viewers
  // without a toolbar — image, pdf, binary download).
  const [toolbar, setToolbar] = useState<EditorToolbarState | null>(null)
  // Whether the mounted viewer registered a find command. This must be state,
  // not a render-time read of controlsRef: returning to preview remounts the
  // viewer, whose cleanup clears the ref and whose mount only writes it back
  // (no render). The header would otherwise keep hiding the button until some
  // unrelated render happened.
  const [findAvailable, setFindAvailable] = useState(false)
  const controlsRef = useRef<EditorToolbarControls | null>(null)
  const toolbarScopeRef = useRef(scope)
  const toolbarViewerRef = useRef<string | null>(null)
  const onToolbarState = useCallback((next: EditorToolbarState) => {
    setToolbar(prev => prev !== null && JSON.stringify(prev) === JSON.stringify(next)
      ? prev
      : next)
  }, [])
  const onToolbarControls = useCallback((controls: EditorToolbarControls | null) => {
    controlsRef.current = controls
    setFindAvailable(controls?.search !== undefined)
  }, [])

  // Publish this tab's unsaved-draft state to the close/unload guards: the
  // toolbar report already carries `dirty`, so no extra plumbing is needed.
  // A path-less window (the files home) and folder windows never register.
  // The cleanup clears on unmount (tab closed, session switched, in-place
  // path switch remounts the viewer) so a guard can never outlive its draft.
  useEffect(() => {
    if (path === '' || isDir)
      return
    setEditorDirty(tab.id, toolbar?.dirty === true, scope.sessionId, path)
    return () => { clearEditorDirty(tab.id, scope.sessionId) }
  }, [
    tab.id,
    toolbar?.dirty,
    scope.sessionId,
    path,
    isDir,
  ])

  // The docked panel's drag-resize: pointer capture on the handle itself
  // (no window listeners — the captured pointer keeps tracking even off the
  // handle). Local width while dragging, persisted into meta.treeWidth on
  // release. The panel docks right, so dragging LEFT widens it.
  // Moves are BATCHED per frame (createFrameBatcher): applying every
  // pointermove is a setState that re-renders this host AND the editor
  // viewer below it (CodeMirror re-lays out on the width change) at event
  // cadence — the visible drag lag on slower CPUs (#315). The batch applies
  // the latest width once per frame; release flushes it and commits.
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const dragRef = useRef<{ startX: number, startWidth: number } | null>(null)
  const pendingWidthRef = useRef(0)
  const dragBatcher = useRef(createFrameBatcher()).current
  useEffect(() => () => dragBatcher.dispose(), [dragBatcher])
  const treeWidth = dragWidth ?? treeWidthOf(tab)

  const onResizeStart = (event: React.PointerEvent): void => {
    event.preventDefault()
    // jsdom lacks setPointerCapture — the tests dispatch plain MouseEvents.
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = { startX: event.clientX, startWidth: treeWidth }
  }
  const onResizeMove = (event: React.PointerEvent): void => {
    const drag = dragRef.current
    if (drag === null)
      return
    pendingWidthRef.current = clampTreeWidth(drag.startWidth + (drag.startX - event.clientX))
    dragBatcher.schedule(() => setDragWidth(pendingWidthRef.current))
  }
  const onResizeEnd = (event: React.PointerEvent): void => {
    const drag = dragRef.current
    if (drag === null)
      return
    // Flush the last pending frame (a release can land with the final move
    // still queued; without the flush a stray frame would re-apply the
    // drag width AFTER the null below). Both setStates batch into this same
    // event, so the committed treeWidth wins visually.
    dragBatcher.flushNow()
    dragRef.current = null
    setDragWidth(null)
    const finalWidth = clampTreeWidth(drag.startWidth + (drag.startX - event.clientX))
    if (finalWidth !== treeWidthOf(tab))
      patchMeta(ctx, tab, scope.sessionId, { treeWidth: finalWidth })
  }

  /**
   * The rename-marker key for this tab (see `pathTabKey`): the session this
   *  editor reads and writes in, plus the tab id.
   */
  const retargetKey = pathTabKey(scope.sessionId, tab.id)
  /**
   * The path this editor last loaded (or was mounted on) — the rename retarget
   *  announces itself as a move away from it.
   */
  const loadedPathRef = useRef(path)
  // A mounted editor is the only thing that can claim a retarget: once it is
  // gone the announcement can never be applied, so it must not sit in the map
  // for the rest of the page's life. A remount loads the record's current path
  // either way, which is exactly what the marker would have preserved.
  useEffect(() => () => { clearRetargetedPath(retargetKey) }, [retargetKey])
  useEffect(() => {
    // A rename moved the file, not its bytes: the tab follows the new name
    // (tree-mutations' retargetPathTabs) while the loaded document — and an
    // unsaved draft, which lives only in the editor instance — stays put.
    // Reloading here would swap the content for the very same bytes and drop
    // the draft with it, so the retarget is consumed instead; the next save
    // simply lands on the new name. A path that moved WITHOUT that marker is a
    // real switch to another file, which must load as usual.
    //
    // This runs BEFORE the toolbar reset below: nothing reloads, so the viewer
    // keeps reporting the state it already has — clearing it here dropped the
    // dirty mark (and with it the close guard) of a draft that was still
    // unsaved.
    const previousPath = loadedPathRef.current
    const pathChanged = previousPath !== path
    loadedPathRef.current = path
    if (pathChanged && consumeRetargetedPath(retargetKey, previousPath, path))
      return
    if (!pathChanged)
      clearRetargetedPath(retargetKey)
    // Keep the same file's toolbar mounted through a reload: keyboard mode
    // navigation has just focused one of its tabs. Removing it drops focus.
    const previousScope = toolbarScopeRef.current
    toolbarScopeRef.current = scope
    if (pathChanged || previousScope.sessionId !== scope.sessionId || previousScope.cwd !== scope.cwd || showEmpty || isDir) {
      setToolbar(null)
      toolbarViewerRef.current = null
    }
    // The seeded home tab (no path) never loads a viewer — the empty-state
    // hint renders until the user picks a file. A folder tab never loads a
    // viewer either — its tree is rooted at the folder.
    if (showEmpty || isDir)
      return
    let cancelled = false
    // Aborts the matched viewer's `load` when the editor tears down (tab
    // closed, path changed, session switched) or re-matches the viewer.
    const controller = new AbortController()
    setLoad({ status: 'loading' })
    setFileErrorAction(null)
    const mediaUrlOf = (): string => mediaUrl(scope, path)
    const apply = (action: EditorLoadAction, mtimeMs?: number): void => {
      if (cancelled)
        return
      const viewerId = action.kind === 'binary'
        ? null
        : action.viewer.id
      if (toolbarViewerRef.current !== viewerId || action.kind === 'binary')
        setToolbar(null)
      toolbarViewerRef.current = viewerId
      switch (action.kind) {
        case 'binary':
          setLoad({ status: 'binary' })
          return
        case 'render':
          setLoad({
            status: 'ready',
            viewer: action.viewer,
            content: action.content,
            size: action.size,
            largeFile: action.largeFile,
            mediaUrl: action.mediaUrl,
            customData: action.customData,
            mtimeMs,
          })
          return
        case 'customLoad':
          void action.viewer.load?.(path, scope, controller.signal).then((data) => {
            if (cancelled)
              return
            setLoad({ status: 'ready', viewer: action.viewer, customData: data })
          }).catch((error: unknown) => {
            if (cancelled)
              return
            setToolbar(null)
            setLoad({
              status: 'error',
              message: error instanceof Error
                ? error.message
                : String(error),
            })
          })
          return
        case 'fetchFsRead':
          api.fsRead(scope, path).then((result) => {
            if (cancelled)
              return
            // The host answers one of three shapes; binary and too-large both
            // carry the head bytes for the detect re-match (see editor-load.ts).
            const outcome = planFsReadOutcome(action.viewer, result, head => ctx.get('betterSidebar')?.matchFileViewer(path, head), mediaUrlOf)
            // Carry the read's mtime into the rendered viewer: the text
            // editor uses it as the save baseline (fs-conflict on drift).
            apply(outcome, result.mtimeMs)
          }).catch(async (error: unknown) => {
            if (cancelled)
              return
            const message = error instanceof Error
              ? error.message
              : String(error)
            if (isDirectoryReadError(error)) {
              // A path that resolves to a DIRECTORY is not a failed read: the
              // editor tab must become the plugin's folder window instead of
              // showing the host's raw `"<path>" is a directory`. This is the
              // path a chat folder link takes (the tab carries no meta.dir), a
              // `sidebar_open` folder takes when its seed meta was dropped on the
              // native resource route, and a directory pasted into this tab's
              // address bar takes (#933 / #1029).
              //
              // The root MUST be the platform-native absolute path: every
              // listing answer is keyed by the host's `path.resolve`'d spelling,
              // while FileTree keys its level cache by the REQUESTED root path.
              // A session-relative, forward-slash-only root (the chat address
              // spelling) therefore lands in another cache key and the tree
              // stays on its loading placeholder forever. `ctx.sessions` carries
              // the workspace root the file address grammar is relative to;
              // scope.cwd is the fallback (a stripped ctx may not expose the
              // list). `resolveNativeSidebarPath` also normalizes separators to
              // that root's dialect (#1029 follow-up).
              const sessionCwd = ctx.sessions?.list?.getSnapshot?.()?.byId?.[scope.sessionId]?.cwd ?? scope.cwd
              const absolute = resolveNativeSidebarPath(sessionCwd, path)
              ctx.get('betterSidebar')?.updateTab(tab.id, {
                path: absolute,
                title: baseName(absolute),
                meta: {
                  ...metaOf(tab),
                  dir: true,
                },
              }, scope.sessionId)
              return
            }
            setToolbar(null)
            const fileNotFound = error instanceof SidebarApiError
              && error.code === 'fs-error'
              && message.startsWith('File not found: ')
            if (!fileNotFound) {
              setLoad({ status: 'error', message })
              return
            }

            const candidates = markdownPathRepairCandidates(path)
            setLoad({
              status: 'error',
              message,
              fileNotFound: true,
              windowsAbsolutePath: isWindowsAbsolutePath(path),
              ...(candidates.length > 0
                ? { repairStatus: 'searching' as const }
                : {}),
            })
            if (candidates.length === 0)
              return

            const matches = new Set<string>()
            try {
              for (let offset = 0; offset < candidates.length; offset += 8) {
                const batch = candidates.slice(offset, offset + 8)
                const results = await Promise.all(batch.map(candidate => api.fsSearch(scope, candidate, undefined, controller.signal)))
                for (const result of results) {
                  const directories = new Set(result.dirs)
                  for (const match of result.matches) {
                    if (!directories.has(match))
                      matches.add(match)
                  }
                }
              }
            }
            catch (repairError: unknown) {
              if (cancelled)
                return
              setLoad({
                status: 'error',
                message,
                fileNotFound: true,
                windowsAbsolutePath: true,
                repairStatus: 'done',
                repairError: repairError instanceof Error
                  ? repairError.message
                  : String(repairError),
              })
              return
            }

            if (cancelled)
              return
            const repairMatches = [...matches]
            if (repairMatches.length === 1) {
              const repairedPath = repairMatches[0]!
              const betterSidebar = ctx.get('betterSidebar')
              if (betterSidebar?.updateTab !== undefined) {
                betterSidebar.updateTab(tab.id, {
                  path: repairedPath,
                  title: baseName(repairedPath),
                }, scope.sessionId)
                return
              }
            }
            setLoad({
              status: 'error',
              message,
              fileNotFound: true,
              windowsAbsolutePath: true,
              repairStatus: 'done',
              repairMatches,
            })
          })
      }
    }
    apply(planFirstMatch(ctx.get('betterSidebar')?.matchFileViewer(path), mediaUrlOf))
    return () => { cancelled = true; controller.abort() }
    // Granular deps: only these two fields gate the (re)fetch (see
    // session-scope.ts for why the object itself is no longer a signal).
  }, [
    scope.sessionId,
    scope.cwd,
    path,
    ctx,
    showEmpty,
    isDir,
    reloadSeq,
  ])

  // Save-then-refresh in preview mode (issue #167 part C): the edge into
  // 'saved' (never a lingering 'saved' state) triggers exactly one reload, so
  // a preview-mode Ctrl+S shows the fresh content immediately. Edit mode is
  // left alone — reloading would remount the editor and drop the caret.
  const prevSaveState = useRef<EditorToolbarState['saveState'] | undefined>(undefined)
  useEffect(() => {
    const current = toolbar?.saveState
    if (prevSaveState.current !== 'saved' && current === 'saved' && toolbar?.mode === 'preview') {
      setReloadSeq(sequence => sequence + 1)
    }
    prevSaveState.current = current
  }, [toolbar?.saveState, toolbar?.mode])

  // Model-write auto-refresh (issue #855): a `write` / `edit` tool call of THIS
  // session that settled without an error and named THIS file reloads the
  // preview — silently, through the very same load path the header's refresh
  // button uses (so that manual entry keeps working untouched).
  //
  // The signal is the plugin's own `changes.ops` delta stream, consumed by ONE
  // shared poller per session (see ops-stream.ts): this tab joins it only while
  // it is on screen with a real file, so a parked tab costs no requests, and a
  // tab of another session never sees these touches at all.
  const ops = useFileOpStream(scope, visible && !showEmpty && !isDir)
  /** The stream revision this tab's current path is known fresh at. */
  const opBaseline = useRef<{ key: string, revision: number } | null>(null)
  useEffect(() => {
    const key = `${scope.sessionId}\u0000${path}`
    const seen = opBaseline.current
    if (seen === null || seen.key !== key) {
      // A (re)targeted tab has just loaded the file: only a touch published
      // AFTER this moment may reload it. Without this, every already-settled
      // write of the session would fire on open.
      opBaseline.current = { key, revision: ops.revision }
      return
    }
    const touch = ops.touched.get(fileOpKey(scope.cwd, path))
    if (touch === undefined || touch.revision <= seen.revision)
      return
    // Consume the touch whatever we decide: the file on disk moved past this
    // tab, and neither branch may fire twice for the same revision.
    opBaseline.current = { key, revision: ops.revision }
    // Dirty priority (#228, #855): a draft lives only in the editor instance,
    // and reloading remounts it — the user's unsaved input must never be
    // overwritten by what the model wrote. An open editing surface (raw source
    // or the live layer) is skipped for the same reason (it would drop the
    // caret); the pre-existing edit→preview edge reloads on the way back, and
    // the header's refresh button stays the explicit escape hatch in both
    // cases.
    if (toolbar?.dirty === true || (toolbar?.mode !== undefined && toolbar.mode !== 'preview'))
      return
    setReloadSeq(sequence => sequence + 1)
    // Granular deps: only the two scope fields gate this decision.
  }, [
    ops,
    path,
    scope.sessionId,
    scope.cwd,
    toolbar?.dirty,
    toolbar?.mode,
  ])

  const treeOpen = treeOpenOf(tab)
  /** Persist the panel flag on the tab (survives reloads with the layout). */
  const toggleTree = (): void => { patchMeta(ctx, tab, scope.sessionId, { treeOpen: !treeOpen }) }
  const sourceLabel = t(toolbar?.largeFile === true
    ? 'changesHtmlRaw'
    : 'edit')
  const saveLabel = toolbar === null
    ? ''
    : toolbar.saveState === 'saving'
      ? t('loading')
      : toolbar.saveState === 'saved'
        ? t('saved')
        : toolbar.saveState === 'failed'
          ? t('saveFailed')
          : ''

  // Split mode: the path-less window IS the standalone explorer — the tree
  // panel fills the whole tab (search + FileTree, full form), no editor
  // chrome. File opens land in new per-path tabs through openFile above.
  // A folder window (meta.dir, any mode) renders the SAME surface rooted
  // at the folder instead of the session cwd.
  if (treeOnly || folderRoot !== undefined) {
    return (
      <div className={css.editor} data-sidebar-surface="files">
        <TreePanel
          full
          visible={visible}
          sessionId={scope.sessionId}
          cwd={folderRoot ?? scope.cwd}
          expanded={expanded}
          revealed={revealed}
          onToggle={onToggleDir}
          onOpenFile={openFile}
          onOpenFileNewTab={openFileNewTab}
          onOpenFileSide={openFileSide}
          openInApp={openInApp}
          openWithShowPluginTargets={openWithShowPluginTargets}
          openWithTargets={openWithTargets}
          openWithPinned={openWithConfig.pinned}
          openWithSsh={openWithSshActive(openWithConfig)}
          onOpenWith={openWith}
          onToggleOpenWithPin={toggleOpenWithPin}
          onReferenceFile={onReferenceFile}
          onAddToConversation={onAddToConversation}
          onPathRenamed={onPathRenamed}
          onPathDeleted={onPathDeleted}
          exclude={exclude}
          service={ctx.get('betterSidebar')}
        />
      </div>
    )
  }

  /**
   * The buttons this tab shows: `when` runs once per render and a throwing
   * predicate drops its own button rather than the whole header.
   */
  const visibleTabActions = tabActions.filter((action) => {
    if (action.when === undefined)
      return true
    try {
      return action.when({
        tabId: tab.id,
        tabType: tab.type,
        sessionId: scope.sessionId,
        path,
        isDir,
        title,
      })
    }
    catch (error) {
      console.error('[dsh-better-sidebar] tab action predicate error:', error)
      return false
    }
  })

  /** Run one external action; the header owns the in-flight guard. */
  const runTabAction = (action: TabActionDescriptor): void => {
    if (!visible)
      return
    const key = `${action.id}:${tab.id}`
    if (runningActions.current.has(key))
      return
    runningActions.current.add(key)
    setActionError(null)
    const fail = (message: string): void => { setActionError(`${textOf(action.title, action.label, action.id)}: ${message}`) }
    try {
      const outcome = action.run({
        tabId: tab.id,
        tabType: tab.type,
        sessionId: scope.sessionId,
        path,
        isDir,
        title,
        fail,
      })
      if (outcome === undefined) {
        runningActions.current.delete(key)
        return
      }
      void outcome
        .catch((error: unknown) => {
          fail(error instanceof Error
            ? error.message
            : String(error))
        })
        .finally(() => { runningActions.current.delete(key) })
    }
    catch (error) {
      runningActions.current.delete(key)
      fail(error instanceof Error
        ? error.message
        : String(error))
    }
  }

  return (
    <div className={css.editor} data-sidebar-surface="editor">
      <div className={css.editorHeader}>
        <EditorPathInput key={path} path={path} cwd={scope.cwd} onOpen={openFile} />
        {toolbar?.live === true && (
          <MarkdownFontStepper
            store={store}
            surface={toolbar.mode === 'preview'
              ? 'preview'
              : 'edit'}
          />
        )}
        {toolbar?.modes === true && (
          <Tabs
            className={css.editorModeToggle}
            value={toolbar.mode}
            ariaLabel={toolbar.live === true
              ? `${t('preview')} / ${t('liveView')} / ${sourceLabel}`
              : `${t('preview')} / ${sourceLabel}`}
            options={[
              {
                value: 'preview',
                label: t('preview'),
              },
              ...(toolbar.live === true
                ? [
                    {
                      value: 'live',
                      label: t('liveView'),
                      title: t('liveViewHint'),
                    },
                  ]
                : []),
              { value: 'edit', label: sourceLabel },
            ]}
            onChange={(mode) => {
              // Preserve the draft and failed-save baseline when returning to
              // preview from either editing surface (raw source or live).
              if (mode === 'preview' && toolbar.mode !== 'preview' && toolbar.dirty !== true && toolbar.saveState !== 'failed') {
                setReloadSeq(sequence => sequence + 1)
              }
              controlsRef.current?.setMode(mode as EditorToolbarState['mode'])
            }}
          />
        )}
        {toolbar?.dirty === true && <span className={css.dirtyDot} title={t('unsaved')} />}
        {toolbar?.editable === true && toolbar?.largeFile !== true && findAvailable && (
          <IconButton
            size="sm"
            label={t('searchFind')}
            title={`${t('searchFind')} (Ctrl/Cmd+F)`}
            icon={<IconSearchOutlineRegular size={14} />}
            onClick={() => { controlsRef.current?.search?.() }}
          />
        )}
        {toolbar?.editable === true && toolbar?.largeFile !== true && (
          <IconButton
            size="sm"
            label={t('save')}
            title={`${t('save')} (Ctrl/Cmd+S)`}
            icon={<IconCheckOutlineRegular size={14} />}
            onClick={() => { controlsRef.current?.save() }}
          />
        )}
        {saveLabel !== '' && (
          <span className={clsx(css.editorStatus, toolbar?.saveState === 'failed' && css.editorStatusError)}>{saveLabel}</span>
        )}
        {/* Manual refresh is NOT toolbar-gated: viewers without a hoisted
          toolbar (pdf / image / binary-download) see it too, so an on-disk
          change to e.g. a PDF is one click away (issue #167 extends to every
          file tab). The 'loading' pass unmounts the current viewer and the
          fresh 'ready' pass remounts it, so even viewers that re-fetch by
          path (PdfView) pick up the new bytes. */}
        {!showEmpty && (
          <IconButton
            size="sm"
            label={t('refresh')}
            title={t('refresh')}
            icon={<IconRefreshOutlineRegular size={14} />}
            onClick={refreshFile}
          />
        )}
        <IconButton
          size="sm"
          className={treeOpen ? css.editorTreeToggleActive : undefined}
          label={t('editorTreeToggle')}
          title={t('editorTreeToggle')}
          active={treeOpen}
          icon={<IconFolderOpenRegular size={14} />}
          onClick={toggleTree}
        />
        {visibleTabActions.map((action) => {
          const label = textOf(action.label)
          const title = textOf(action.title, label, action.id)
          const glyph = typeof action.icon === 'function'
            ? action.icon(14)
            : action.icon
          if (label === '') {
            return (
              <IconButton
                key={action.id}
                size="sm"
                label={title}
                title={title}
                icon={glyph}
                onClick={() => { runTabAction(action) }}
              />
            )
          }
          return (
            <ActionButton
              key={action.id}
              variant="ghost"
              size="sm"
              className={css.editorModeButton}
              aria-label={title}
              title={title}
              onClick={() => { runTabAction(action) }}
            >
              {glyph}
              <span>{label}</span>
            </ActionButton>
          )
        })}
      </div>
      <div className={css.editorBody}>
        <div className={css.editorMain}>
          {actionError !== null && <div className={css.editorError}>{actionError}</div>}
          {showEmpty && <div className={css.editorPlaceholder}>{t('editorEmptyHint')}</div>}
          {!showEmpty && load.status === 'loading' && <LoadingIndicator centered />}
          {!showEmpty && load.status === 'error' && (
            <div className={css.editorError} role="alert">
              <div>
                {load.fileNotFound
                  ? t('editorFileNotFound', { path })
                  : load.message}
              </div>
              {load.fileNotFound && load.windowsAbsolutePath && (
                <div className={css.editorErrorHint}>{t('editorMarkdownPathHint')}</div>
              )}
              {load.repairStatus === 'searching' && <div className={css.editorErrorHint}>{t('editorPathRepairSearching')}</div>}
              {load.repairStatus === 'done' && load.repairMatches?.length === 0 && (
                <div className={css.editorErrorHint}>{t('editorPathRepairNone')}</div>
              )}
              {load.repairMatches !== undefined && load.repairMatches.length > 0 && (
                <div className={css.editorErrorCandidates}>
                  <div>{t('editorPathRepairChoices')}</div>
                  {load.repairMatches.map(candidate => (
                    <Button
                      key={candidate}
                      variant="outline"
                      onClick={() => {
                        ctx.get('betterSidebar')?.updateTab(tab.id, {
                          path: candidate,
                          title: baseName(candidate),
                        }, scope.sessionId)
                      }}
                    >
                      {candidate}
                    </Button>
                  ))}
                </div>
              )}
              {load.repairError !== undefined && (
                <div className={css.editorErrorHint}>{t('editorPathRepairFailed', { message: load.repairError })}</div>
              )}
              <div className={css.editorErrorActions}>
                <Button
                  variant="outline"
                  onClick={() => {
                    void writeClipboard(path).then((copied) => {
                      setFileErrorAction(copied
                        ? null
                        : t('editorCopyPathFailed'))
                    })
                  }}
                >
                  {t('editorCopyPath')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    void openInApp.reveal(path).then((opened) => {
                      setFileErrorAction(opened
                        ? null
                        : t('editorRevealPathFailed'))
                    })
                  }}
                >
                  {t('editorOpenInFileManager')}
                </Button>
                <Button variant="outline" onClick={refreshFile}>{t('retry')}</Button>
              </div>
              {fileErrorAction !== null && <div className={css.editorErrorHint} role="status">{fileErrorAction}</div>}
            </div>
          )}
          {!showEmpty && load.status === 'binary' && <BinaryDownload scope={scope} path={path} />}
          {!showEmpty && load.status === 'binary' && (
            <ViewerRecommendationCard key={path} ctx={ctx} path={path} />
          )}
          {!showEmpty && load.status === 'ready' && createElement(load.viewer.component, {
            ctx,
            store,
            scope,
            path,
            title,
            viewerId: load.viewer.id,
            // The reference's landing line, if the address carried one (#826)
            // AND this open has not spent it yet. Only the text viewer acts on
            // it; a markdown/html/image viewer gets the field and ignores it.
            line: isFreshLine ? tab.line : undefined,
            // The quoted span's end, when the open armed one (the landing
            // flash). Viewers without a flash ignore it.
            lineEnd,
            onLineConsumed,
            content: load.content,
            size: load.size,
            largeFile: load.largeFile,
            mtimeMs: load.mtimeMs,
            mediaUrl: load.mediaUrl,
            customData: load.customData,
            // The viewer's toolbar always hoists into this host's header.
            toolbar: 'host',
            // Native tabs stay mounted while parked; an over-limit preview
            // reads pages only while somebody is looking (see FileViewerProps).
            visible,
            onToolbarState,
            onToolbarControls,
            onReload: refreshFile,
            ...{ resolveSelectionTarget },
          })}
        </div>
        {treeOpen && (
          <div className={css.editorTreeDock} style={{ width: treeWidth }}>
            <div
              className={css.editorTreeResize}
              role="separator"
              aria-orientation="vertical"
              aria-label={t('editorTreeToggle')}
              onPointerDown={onResizeStart}
              onPointerMove={onResizeMove}
              onPointerUp={onResizeEnd}
              onPointerCancel={onResizeEnd}
            />
            <TreePanel
              visible={visible}
              sessionId={scope.sessionId}
              cwd={scope.cwd}
              expanded={expanded}
              revealed={revealed}
              onToggle={onToggleDir}
              onOpenFile={openFile}
              onOpenFileNewTab={openFileNewTab}
              onOpenFileSide={openFileSide}
              openInApp={openInApp}
              openWithShowPluginTargets={openWithShowPluginTargets}
              openWithTargets={openWithTargets}
              openWithPinned={openWithConfig.pinned}
              openWithSsh={openWithSshActive(openWithConfig)}
              onOpenWith={openWith}
              onToggleOpenWithPin={toggleOpenWithPin}
              onReferenceFile={onReferenceFile}
              onAddToConversation={onAddToConversation}
              onPathRenamed={onPathRenamed}
              onPathDeleted={onPathDeleted}
              exclude={exclude}
              service={ctx.get('betterSidebar')}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * The header's path input: shows the current file relative to the session
 * cwd (absolute when outside it). Enter resolves the typed path (relative
 * input joins onto the cwd — the same resolution `openSidebarFile` uses)
 * and opens it through the parent's mode-aware open (in-place switch or a
 * per-path dedupe tab); Escape/blur restores the current value. The parent
 * keys it by `path` so an in-place switch remounts and reseeds the draft.
 */
function EditorPathInput(props: { path: string, cwd: string | undefined, onOpen: (path: string) => void }) {
  const { path, cwd, onOpen } = props
  const display = path === ''
    ? ''
    : relativeTo(cwd ?? '', path)
  const [value, setValue] = useState(display)

  const commit = (): void => {
    const input = value.trim()
    if (input === '' || input === display) {
      setValue(display)
      return
    }
    onOpen(resolveSidebarPath(cwd, input))
    // Split mode: the open lands in a NEW/deduped editor tab — THIS tab's
    // path stays, so the input falls back to its own display value. (Merged
    // mode remounts this input on the new path; the reset is harmless.)
    setValue(display)
  }

  return (
    <TextInput
      size="sm"
      className={css.editorPathInput}
      value={value}
      placeholder={t('editorPathPlaceholder')}
      title={path}
      spellCheck={false}
      onChange={(event) => { setValue(event.target.value) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
        }
        else if (event.key === 'Escape') {
          setValue(display)
        }
      }}
      onBlur={() => { setValue(display) }}
    />
  )
}

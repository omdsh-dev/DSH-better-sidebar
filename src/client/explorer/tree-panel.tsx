import type { InputHTMLAttributes } from 'react'
import type {
  BetterSidebarService,
  TreeDockDescriptor,
  TreeToolbarActionContext,
  TreeToolbarActionDescriptor,
} from '../service.ts'
import type { FsContentSearchResult } from '../shell/api.ts'
import type { FileTreeSort } from './file-tree-sort.ts'
import type { OpenInApp } from './open-in-app.ts'
import type { OpenWithTarget } from './open-with.ts'
import type { UploadItem } from './upload.ts'
import { IconChevronsUpDownOutlineRegular, IconFolderOpenRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * The files window's tree surface: a global file-name search box on top
 * (300ms debounce; an in-flight search is aborted by the next keystroke)
 * over the shared controlled FileTree. The results panel and the tree are
 * BOTH mounted: the query only parks one of them (`hidden`), so clearing the
 * search is free — the tree keeps its level cache and the live directory
 * watcher (the old conditional render dropped both and refetched the whole
 * visible set on every query change). Owns its refresh tick: the icon next to
 * the search input clears the tree cache, and the sort menu beside it owns the
 * tree's row order (passed down; the default is the host's own order).
 * EditorHost docks it as the tab's right panel (wrapped in a drag-resize
 * handle) and provides the file context-menu open escapes.
 *
 * Uploads (header pickers, the tree's drag-drop and "upload here" menu)
 * all funnel through here: one session at a time, shown in a full-window
 * progress overlay with cancel, followed by a tree refresh and a one-line
 * hint under the search row (success fades, failures and cancels stay).
 * OS file drags are shielded at the panel host (see sidebar.tsx), so a
 * drop over the file window uploads here and never reaches DSH's chat
 * intake.
 */
import { createElement, useEffect, useMemo, useRef, useState } from 'react'
import editorCss from '../editor/editor.module.css'
import { t } from '../locales/index.ts'
import { api } from '../shell/api.ts'
import { IconUploadOutline16 } from '../shell/icons.tsx'
import { ancestorDirs } from '../shell/state.ts'
import { IconButton, LoadingIndicator, Menu, Notice, Tabs, TextInput } from '../ui/index.ts'
import css from './explorer.module.css'
import { DEFAULT_FILE_TREE_SORT } from './file-tree-sort.ts'
import { FileTree } from './file-tree.tsx'
import { isWithinWorkspace, resolveSidebarPath } from './paths.ts'
import { UploadOverlay } from './upload-overlay.tsx'
import {
  summarizeResults,
  UPLOAD_HINT_MS,
  uploadHintText,
  uploadItemsFromFiles,
  uploadToDir,
} from './upload.ts'

/** One in-flight upload session (the overlay's progress source). */
interface UploadSession {
  dir: string
  done: number
  total: number
  /** Relative path of the file being uploaded ('' when none is in flight). */
  current: string
  controller: AbortController
}

export function TreePanel(props: {
  sessionId: string
  cwd: string | undefined
  expanded: string[]
  revealed: string[]
  onToggle: (path: string) => void
  onOpenFile: (path: string) => void
  /**
   * Open a file at a 1-based line (a content-search hit). Absent → the hit
   * opens through `onOpenFile` without a line.
   */
  onOpenFileAtLine?: (path: string, line: number) => void
  /** File context-menu "open in a new tab" (passed through to FileTree). */
  onOpenFileNewTab?: (path: string) => void
  /** File context-menu "open to the side" (passed through to FileTree). */
  onOpenFileSide?: (path: string) => void
  /**
   * The host's open-in-app handle (passed through to FileTree; absent →
   *  the HOST half of the "打开方式" section is hidden).
   */
  openInApp?: OpenInApp
  /**
   * The plugin's own open-with targets (passed through to FileTree; coexists
   *  with `openInApp`; absent → no plugin half).
   */
  openWithTargets?: OpenWithTarget[]
  openWithPinned?: string[]
  openWithSsh?: boolean
  /**
   * Open one plugin target (passed through to FileTree; `false`/rejection →
   *  the tree reports the failure in its strip).
   */
  onOpenWith?: (targetId: string, path: string) => void | boolean | Promise<void | boolean>
  onToggleOpenWithPin?: (targetId: string) => void
  /**
   * Show the plugin's own open-with targets even when the host lists local
   *  applications for the path (the `openWithPluginTargets` setting; passed
   *  through to FileTree).
   */
  openWithShowPluginTargets?: boolean
  onReferenceFile: (path: string, isDir: boolean) => void
  /**
   * Append a row's absolute path to the composer draft (passed through to
   *  FileTree; absent → no "add to conversation" row).
   */
  onAddToConversation?: (path: string, isDir: boolean) => void
  /**
   * The explorerExclude pref patterns: the host filters the tree listing AND
   *  the name search with them (passed through to FileTree, and carried on the
   *  search request so both surfaces agree).
   */
  exclude?: readonly string[]
  /** A tree rename landed (passed through to FileTree for tab retargeting). */
  onPathRenamed?: (oldPath: string, newPath: string) => void
  /** A tree delete landed (passed through to FileTree for tab closing). */
  onPathDeleted?: (path: string, isDir: boolean) => void
  /**
   * Whether the owning tab is on screen: a parked tab stops the tree's git
   *  polling (the shared status store pauses when nothing visible wants it).
   */
  visible?: boolean
  /**
   * Full-window presentation: the panel fills its host instead of docking
   *  at a fixed width.
   */
  full?: boolean
  /** The sidebar registry service (file-icon registrations; passed through to FileTree). */
  service?: BetterSidebarService
}) {
  const {
    sessionId,
    cwd,
    expanded,
    revealed,
    onToggle,
    onOpenFile,
    onOpenFileAtLine,
    onOpenFileNewTab,
    onOpenFileSide,
    openInApp,
    openWithTargets,
    openWithPinned,
    openWithSsh,
    onOpenWith,
    onToggleOpenWithPin,
    openWithShowPluginTargets,
    exclude,
    onReferenceFile,
    onAddToConversation,
    onPathRenamed,
    onPathDeleted,
    visible,
    full,
    service,
  } = props
  const [query, setQuery] = useState('')
  /** The search modality: file names (default, unchanged) or file contents. */
  const [mode, setMode] = useState<'name' | 'content'>('name')
  const [results, setResults] = useState<{ matches: string[], dirs: string[], truncated: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [contentResults, setContentResults] = useState<FsContentSearchResult | null>(null)
  const [contentError, setContentError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  /**
   * The explorer's row order (the header's sort control). Starts at the
   * default — name order, folders first — which is the order the host already
   * returns, so the tree looks exactly as it did before the control existed.
   */
  const [sort, setSort] = useState<FileTreeSort>(DEFAULT_FILE_TREE_SORT)
  const [sortOpen, setSortOpen] = useState(false)

  /**
   * External toolbar actions and docks (features `treeToolbarActions` /
   * `treeDocks`). The registry is snapshotted on mount and re-read on every
   * registration change; the tree keeps no state of its own for them, so the
   * descriptors' own `label`/`pressed`/`disabled` are asked per render.
   */
  const [treeToolbarActions, setTreeToolbarActions] = useState<TreeToolbarActionDescriptor[]>([])
  const [treeDocks, setTreeDocks] = useState<TreeDockDescriptor[]>([])
  /** The one external action currently running (id), or null. */
  const [pendingTreeAction, setPendingTreeAction] = useState<string | null>(null)
  /** The last external action failure (the strip under the search row). */
  const [treeActionError, setTreeActionError] = useState<string | null>(null)
  /** Bumped when an action settles so `pressed` is re-asked in place. */
  const [, setTreeActionTick] = useState(0)
  /** Ids whose `onAction` is in flight (guards a second press of the same id). */
  const runningTreeActions = useRef(new Set<string>())

  useEffect(() => {
    if (service === undefined)
      return
    const read = (): void => {
      setTreeToolbarActions([
        ...service.getTreeToolbarActions(),
      ])
      setTreeDocks([
        ...service.getTreeDocks(),
      ])
    }
    read()
    return service.subscribe(read)
  }, [service])

  // The tree caches loaded directories per refresh tick, so content changed
  // outside DSH (another editor, a sync tool) stays stale until the manual
  // refresh click. Re-focusing the window bumps the tick automatically, and
  // integrations can force a refresh by dispatching a bubbling
  // `dsh-sidebar:refresh-files` event on `window`.
  //
  // A PARKED panel (the host keeps every visited tab body mounted) listens to
  // neither: a focus bump would force a full re-list of a tree nobody can see.
  // It catches up through the directory watcher's one batched refresh when it
  // becomes visible again (see FileTree's `visibleRef`).
  useEffect(() => {
    if (visible === false)
      return
    const bump = (): void => { setRefreshTick(tick => tick + 1) }
    window.addEventListener('focus', bump)
    window.addEventListener('dsh-sidebar:refresh-files', bump)
    return () => {
      window.removeEventListener('focus', bump)
      window.removeEventListener('dsh-sidebar:refresh-files', bump)
    }
  }, [visible])
  /** One-line upload status under the search row ('' hides the hint). */
  const [uploadStatus, setUploadStatus] = useState('')
  /** Whether the status line is a failure/cancel (error color, stays visible). */
  const [uploadFailed, setUploadFailed] = useState(false)
  /** The in-flight upload session (null → no overlay, buttons enabled). */
  const [upload, setUpload] = useState<UploadSession | null>(null)
  /** True between the cancel click and the session settling (button disabled). */
  const [cancelling, setCancelling] = useState(false)
  /**
   * Set by cancelUpload; the settle path shows 'upload cancelled' instead of
   *  summarizing the partial results.
   */
  const cancelledRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)

  /** Start one upload session into `dir` (absolute, inside the workspace). */
  const startUpload = (dir: string, items: UploadItem[]): void => {
    if (items.length === 0 || cwd === undefined || upload !== null)
      return
    cancelledRef.current = false
    const controller = new AbortController()
    setUploadFailed(false)
    setUploadStatus(uploadHintText(0, items.length, '', dir, t))
    setUpload({
      dir,
      done: 0,
      total: items.length,
      current: '',
      controller,
    })
    void uploadToDir({ sessionId, cwd }, dir, items, (done, total, current) => {
      if (current !== '')
        setUploadStatus(uploadHintText(done, total, current, dir, t))
      setUpload(session => session === null
        ? session
        : { ...session, done, total, current })
    }, controller.signal).then((results) => {
      setUpload(null)
      setCancelling(false)
      // Reload the tree whatever the outcome: files may have landed before a
      // cancel, and failures leave whatever did succeed visible.
      setRefreshTick(tick => tick + 1)
      if (cancelledRef.current) {
        setUploadStatus(t('uploadCancelled'))
        setUploadFailed(true)
        return
      }
      const status = summarizeResults(results, t)
      setUploadStatus(status)
      setUploadFailed(results.some(result => !result.ok))
      // Success messages are transient; failures stay until the next action.
      if (results.every(result => result.ok)) {
        window.setTimeout(() => {
          setUploadStatus(current => current === status
            ? ''
            : current)
        }, UPLOAD_HINT_MS)
      }
    })
  }

  /** Cancel the in-flight upload (aborts the request; the host drops its temp). */
  const cancelUpload = (): void => {
    if (upload === null || cancelling)
      return
    cancelledRef.current = true
    setCancelling(true)
    upload.controller.abort()
  }

  const folderInputProps = { webkitdirectory: '' } as InputHTMLAttributes<HTMLInputElement>

  const needle = query.trim()
  const searching = needle !== ''
  // The search effect below must re-run on a CHANGED list, never on a churned
  // array identity: the prefs store hands out one stable reference per
  // document, but keying on the value is what makes that a guarantee rather
  // than an assumption (a re-run resets the 300ms debounce, so a per-render
  // identity would keep the search from ever settling).
  const excludeKey = (exclude ?? []).join('\0')
  useEffect(() => {
    if (needle === '' || mode !== 'name') {
      setResults(null)
      setError(null)
      return
    }
    const controller = new AbortController()
    const patterns = excludeKey === ''
      ? undefined
      : excludeKey.split('\0')
    const timer = window.setTimeout(() => {
      api.fsSearch({ sessionId, cwd }, needle, patterns, controller.signal).then((found) => {
        setResults(found)
        setError(null)
      }).catch((failure: unknown) => {
        if (controller.signal.aborted)
          return
        setResults(null)
        const message = failure instanceof Error
          ? failure.message
          : String(failure)
        // An unreadable search root is now a real failure (the host used to
        // answer it as an empty, legitimate-looking result). Keep the
        // localized failure label in front of the host's concrete reason
        // instead of showing a bare English errno sentence.
        const code = (failure as { code?: unknown } | null)?.code
        setError(code === 'fs-error'
          ? `${t('error')}: ${message}`
          : message)
      })
    }, 300)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    sessionId,
    cwd,
    needle,
    excludeKey,
    mode,
  ])

  // File-content search (issue #1498): a separate request so the name-search
  // contract stays untouched. Hiding/parking the panel or unmounting aborts
  // the in-flight ripgrep child; the query is shared across both modes.
  useEffect(() => {
    if (needle === '' || mode !== 'content' || visible === false) {
      setContentResults(null)
      setContentError(null)
      return
    }
    const controller = new AbortController()
    const patterns = excludeKey === ''
      ? undefined
      : excludeKey.split('\0')
    const timer = window.setTimeout(() => {
      api.fsSearchContent({ sessionId, cwd }, needle, patterns, controller.signal).then((found) => {
        setContentResults(found)
        setContentError(null)
      }).catch((failure: unknown) => {
        if (controller.signal.aborted)
          return
        setContentResults(null)
        const message = failure instanceof Error
          ? failure.message
          : String(failure)
        const code = (failure as { code?: unknown } | null)?.code
        setContentError(code === 'unavailable'
          ? t('editorSearchContentUnavailable', { message })
          : message)
      })
    }, 300)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    sessionId,
    cwd,
    needle,
    excludeKey,
    mode,
    visible,
  ])

  const busy = upload !== null
  /**
   * Directory hits (the host reports them separately): a click navigates the
   *  tree for those rows instead of opening them as files.
   */
  const dirHits = useMemo(() => new Set(results?.dirs), [results])

  /**
   * Jump to a DIRECTORY hit in the tree. Results include directories (they
   * show where matches live) and `fs.read` refuses one, so opening such a row
   * as a file surfaced a bare `"…" is a directory` error. Expand the folder
   * and its ancestors instead — `onToggle` FLIPS a row, so only collapsed
   * paths are touched — and clear the query so the tree, not the parked
   * results panel, is what the user sees next.
   */
  // A directory hit OUTSIDE the cwd (a pasted absolute path from the
  // direct-open branch) has no tree rows to expand: the tree is cwd-rooted,
  // and `ancestorDirs` would synthesize cwd-length prefixes of a foreign
  // path that toggle nothing and persist as junk `expanded` entries. Such a
  // row only clears the query.
  const openSearchDir = (rel: string): void => {
    const target = resolveSidebarPath(cwd, rel)
    if (cwd !== undefined && isWithinWorkspace(cwd, target)) {
      for (const path of [
        ...ancestorDirs(cwd, [target]),
        target,
      ]) {
        if (!expanded.includes(path))
          onToggle(path)
      }
    }
    setQuery('')
  }

  /** Open a content-search row at its 1-based matching line. */
  const openContentMatch = (relativePath: string, line: number): void => {
    const absolute = resolveSidebarPath(cwd, relativePath)
    if (onOpenFileAtLine !== undefined)
      onOpenFileAtLine(absolute, line)
    else
      onOpenFile(absolute)
  }

  // The context handed to external actions and docks: the tree root is the
  // session cwd, and `visible` is the ownership flag the host passes down.
  // It is rebuilt per render on purpose — the descriptors' thunks read fresh
  // session state instead of a cached snapshot.
  const treeActionContext: TreeToolbarActionContext = {
    sessionId,
    root: cwd,
    visible: visible !== false,
    now: () => Date.now(),
  }

  const visibleTreeToolbarActions = treeToolbarActions.filter((action) => {
    if (action.when === undefined)
      return true
    try {
      return action.when(treeActionContext)
    }
    catch (error) {
      console.error('[dsh-better-sidebar] tree toolbar predicate error:', error)
      return false
    }
  })

  const visibleTreeDocks = treeDocks.filter((dock) => {
    if (dock.when === undefined)
      return true
    try {
      return dock.when({ sessionId, root: cwd, visible: visible !== false })
    }
    catch (error) {
      console.error('[dsh-better-sidebar] tree dock predicate error:', error)
      return false
    }
  })

  /** Run one external action; one at a time, failures land in the strip. */
  const runTreeToolbarAction = (action: TreeToolbarActionDescriptor): void => {
    if (visible === false)
      return
    if (runningTreeActions.current.has(action.id))
      return
    runningTreeActions.current.add(action.id)
    setPendingTreeAction(action.id)
    setTreeActionError(null)
    const settle = (nextError: string | null): void => {
      setTreeActionError(nextError)
      setPendingTreeAction(null)
      runningTreeActions.current.delete(action.id)
      setTreeActionTick(tick => tick + 1)
    }
    try {
      const outcome = action.onAction(treeActionContext)
      if (outcome !== undefined && typeof (outcome as Promise<void>).then === 'function') {
        void (outcome as Promise<void>).then(() => { settle(null) }, (failure: unknown) => {
          settle(failure instanceof Error
            ? failure.message
            : String(failure))
        })
      }
      else {
        settle(null)
      }
    }
    catch (error) {
      settle(error instanceof Error
        ? error.message
        : String(error))
    }
  }

  return (
    <div className={clsx(css.editorTreePanel, full === true && css.editorTreePanelFull)} data-sidebar-surface="files">
      <div className={css.editorTreeSearch}>
        <TextInput
          className={css.editorSearchInput}
          aria-label={mode === 'content'
            ? t('editorSearchPlaceholderContent')
            : t('editorSearchPlaceholder')}
          type="search"
          value={query}
          placeholder={mode === 'content'
            ? t('editorSearchPlaceholderContent')
            : t('editorSearchPlaceholder')}
          spellCheck={false}
          onChange={(event) => { setQuery(event.target.value) }}
        />
        <div className={css.editorTreeActions}>
          <IconButton
            label={t('refresh')}
            icon={<IconRefreshOutlineRegular size={14} />}
            onClick={() => { setRefreshTick(tick => tick + 1) }}
          />
          {/* Row order: the two keys are one choice (check mark), the
              folders-first switch is independent — the same two-group menu the
              host's own menus use. Picking a row closes the menu like every
              other menu in the plugin. */}
          <Menu
            open={sortOpen}
            onClose={() => { setSortOpen(false) }}
            onSelect={(id) => {
              setSort((current) => {
                if (id === 'sort-name')
                  return { ...current, key: 'name' }
                if (id === 'sort-type')
                  return { ...current, key: 'type' }
                return { ...current, dirsFirst: !current.dirsFirst }
              })
              setSortOpen(false)
            }}
            items={[
              {
                id: 'sort-name',
                label: t('sortByName'),
                icon: <IconChevronsUpDownOutlineRegular size={14} />,
              },
              {
                id: 'sort-type',
                label: t('sortByType'),
                icon: <IconChevronsUpDownOutlineRegular size={14} />,
              },
              { type: 'separator', id: 'sort-sep' },
              {
                id: 'sort-folders-first',
                label: t('sortFoldersFirst'),
              },
            ]}
            selectedIds={[
              sort.key === 'name'
                ? 'sort-name'
                : 'sort-type',
              ...(sort.dirsFirst
                ? ['sort-folders-first']
                : []),
            ]}
            align="end"
            compact
            anchor={(
              <IconButton
                label={t('sort')}
                aria-haspopup="menu"
                aria-expanded={sortOpen}
                icon={<IconChevronsUpDownOutlineRegular size={14} />}
                onClick={() => { setSortOpen(open => !open) }}
              />
            )}
          />
          <IconButton
            label={t('uploadFiles')}
            icon={<IconUploadOutline16 size={14} />}
            disabled={busy}
            onClick={() => { fileInputRef.current?.click() }}
          />
          <IconButton
            label={t('uploadFolder')}
            icon={<IconFolderOpenRegular size={14} />}
            disabled={busy}
            onClick={() => { folderInputRef.current?.click() }}
          />
          {/* External toolbar actions (feature `treeToolbarActions`): one cell
              per registration, right of the upload controls. A descriptor may
              flip its own cell between start and stop with `pressed`, so the
              button is re-asked per render instead of caching state here. */}
          {visibleTreeToolbarActions.map((action) => {
            const label = typeof action.label === 'function'
              ? action.label(treeActionContext)
              : action.label
            const title = typeof action.title === 'function'
              ? action.title(treeActionContext)
              : action.title ?? label
            const glyphSource = typeof action.icon === 'function'
              ? action.icon(treeActionContext)
              : action.icon
            const glyph = glyphSource === undefined
              ? null
              : typeof glyphSource === 'function'
                ? createElement(glyphSource, { size: 14 })
                : glyphSource
            const pressed = typeof action.pressed === 'function'
              ? action.pressed(treeActionContext)
              : action.pressed
            const disabled = pendingTreeAction !== null
              || (typeof action.disabled === 'function'
                ? action.disabled(treeActionContext)
                : action.disabled) === true
            return (
              <IconButton
                key={action.id}
                size="sm"
                className={pressed === true
                  ? editorCss.editorTreeToggleActive
                  : undefined}
                label={label}
                title={title}
                icon={glyph}
                active={pressed === true
                  ? true
                  : undefined}
                aria-pressed={pressed === undefined
                  ? undefined
                  : pressed}
                data-dsh-tree-action={action.id}
                disabled={disabled}
                onClick={() => { runTreeToolbarAction(action) }}
              />
            )
          })}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (cwd !== undefined)
              startUpload(cwd, uploadItemsFromFiles(event.target.files ?? []))
            event.target.value = ''
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          {...folderInputProps}
          hidden
          onChange={(event) => {
            if (cwd !== undefined)
              startUpload(cwd, uploadItemsFromFiles(event.target.files ?? []))
            event.target.value = ''
          }}
        />
      </div>
      <div className={css.editorSearchModes}>
        <Tabs
          variant="segmented"
          value={mode}
          ariaLabel={t('editorSearchMode')}
          options={[
            {
              'value': 'name',
              'label': t('editorSearchModeName'),
              'data-dsh-search-mode': 'name',
            },
            {
              'value': 'content',
              'label': t('editorSearchModeContent'),
              'data-dsh-search-mode': 'content',
            },
          ]}
          onChange={(value) => {
            setMode(value === 'content'
              ? 'content'
              : 'name')
          }}
        />
      </div>
      {treeActionError !== null && (
        <div
          className={clsx(css.editorSearchHint, editorCss.editorError)}
          role="alert"
          data-dsh-tree-action-error="true"
        >
          {treeActionError}
        </div>
      )}
      {uploadStatus !== '' && (
        <div className={clsx(css.editorSearchHint, uploadFailed && editorCss.editorError)} title={uploadStatus} role={uploadFailed ? 'alert' : 'status'}>{uploadStatus}</div>
      )}
      {/* Search results: parked (not unmounted) while the query is empty. Its
          contents render only for a live query — a parked panel must not put
          state text (the loading line) into the panel's DOM. */}
      <div
        className={clsx(css.explorerBody, !searching && css.explorerHiddenPane)}
        hidden={!searching}
      >
        {searching && mode === 'name' && (
          <>
            {error !== null && <Notice kind="error" role="alert">{error}</Notice>}
            {error === null && results === null && <LoadingIndicator label={t('loading')} />}
            {error === null && results !== null && results.matches.length === 0 && (
              <div className={css.editorSearchHint}>{t('editorSearchNoResults')}</div>
            )}
            {error === null && results !== null && results.matches.map((rel) => {
              const isDirHit = dirHits.has(rel)
              return (
                <button
                  key={rel}
                  type="button"
                  className={clsx(css.editorSearchResult, isDirHit && css.editorSearchResultDir)}
                  title={rel}
                  data-dsh-search-dir={isDirHit ? 'true' : undefined}
                  onClick={() => {
                    if (isDirHit)
                      openSearchDir(rel)
                    else onOpenFile(resolveSidebarPath(cwd, rel))
                  }}
                >
                  {isDirHit && <IconFolderOpenRegular size={14} />}
                  <span className={css.editorSearchResultLabel}>{rel}</span>
                </button>
              )
            })}
            {error === null && results?.truncated === true && (
              <div className={css.editorSearchHint}>{t('editorSearchTruncated')}</div>
            )}
          </>
        )}
        {searching && mode === 'content' && (
          <>
            {contentError !== null && <Notice kind="error" role="alert">{contentError}</Notice>}
            {contentError === null && contentResults === null && <LoadingIndicator label={t('loading')} />}
            {contentError === null && contentResults !== null && contentResults.files.length === 0 && (
              <div className={css.editorSearchHint}>{t('editorSearchNoContentResults')}</div>
            )}
            {contentError === null && contentResults !== null && contentResults.files.map(file => (
              <div
                key={file.path}
                className={css.editorSearchContentGroup}
                data-dsh-content-file={file.path}
              >
                <div className={css.editorSearchContentFile} title={file.path}>
                  <span className={css.editorSearchResultLabel}>{file.path}</span>
                </div>
                {file.lines.map(line => (
                  <button
                    key={`${file.path}:${line.line}`}
                    type="button"
                    className={css.editorSearchContentRow}
                    title={`${file.path}:${line.line}`}
                    data-dsh-content-match="true"
                    data-dsh-content-line={String(line.line)}
                    onClick={() => { openContentMatch(file.path, line.line) }}
                  >
                    <span className={css.editorSearchContentLineNumber}>{line.line}</span>
                    <span className={css.editorSearchContentPreview}>{line.text}</span>
                  </button>
                ))}
              </div>
            ))}
            {contentError === null && contentResults?.truncated === true && (
              <div className={css.editorSearchHint}>{t('editorSearchTruncated')}</div>
            )}
          </>
        )}
      </div>
      {/* The tree stays MOUNTED while searching: its level cache and the
          directory watcher survive a query, so clearing the box is free. */}
      <FileTree
        sessionId={sessionId}
        cwd={cwd}
        expanded={expanded}
        revealed={revealed}
        onToggle={onToggle}
        onOpenFile={onOpenFile}
        onOpenFileNewTab={onOpenFileNewTab}
        onOpenFileSide={onOpenFileSide}
        openInApp={openInApp}
        openWithTargets={openWithTargets}
        openWithPinned={openWithPinned}
        openWithSsh={openWithSsh}
        onOpenWith={onOpenWith}
        onToggleOpenWithPin={onToggleOpenWithPin}
        openWithShowPluginTargets={openWithShowPluginTargets}
        exclude={exclude}
        onReferenceFile={onReferenceFile}
        onAddToConversation={onAddToConversation}
        onPathRenamed={onPathRenamed}
        onPathDeleted={onPathDeleted}
        refreshTick={refreshTick}
        onUploadRequest={startUpload}
        busy={busy}
        hidden={searching}
        visible={visible !== false}
        sort={sort}
        service={service}
      />
      {/* External docks (feature `treeDocks`): stacked under the file list,
          above the upload overlay. Each descriptor owns its own height; the
          wrapper only gives them a flex column so a dock can scroll itself. */}
      {visibleTreeDocks.length > 0 && (
        <div
          data-dsh-tree-dock="true"
          style={{
            flex: '0 0 auto',
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          {visibleTreeDocks.map(dock => createElement(dock.component, {
            key: dock.id,
            sessionId,
            root: cwd,
            visible: visible !== false,
          }))}
        </div>
      )}
      {upload !== null && (
        <UploadOverlay
          dir={upload.dir}
          done={upload.done}
          total={upload.total}
          current={upload.current}
          onCancel={cancelUpload}
          cancelling={cancelling}
        />
      )}
    </div>
  )
}

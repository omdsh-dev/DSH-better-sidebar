import type { MenuEntry, MenuItem } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DragEvent, KeyboardEvent, MouseEvent, MutableRefObject, ReactNode, TouchEvent } from 'react'
import type { BetterSidebarService, FileActionDescriptor, FileActionRow } from '../service.ts'
import type { FsEntry, FsLevel } from '../shell/api.ts'
import type { GitTone, StatusTone } from '../ui/index.ts'
import type { FileTreeSort } from './file-tree-sort.ts'
import type { OpenInApp, OpenInAppEntry } from './open-in-app.ts'
import type { OpenWithTarget } from './open-with.ts'
import type { UploadItem } from './upload.ts'
import {
  IconArchiveOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCloseFillRegular,
  IconCodeOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconEditOutlineRegular,
  IconFolderOpenRegular,
  IconLinkOutlineRegular,
  IconPlusOutlineRegular,
  IconRightUpOutlineRegular,
  IconSendOutlineRegular,
  IconTrashOutlineRegular,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * The controlled file tree behind the files window's tree panel (TreePanel
 * wraps it with the search box): a lazy VSCode-style tree rooted at the
 * session's working directory. Levels load on expansion (one API call per
 * directory; a stale response is dropped by generation guard + abort),
 * directories sort first, hidden entries render dimmed. The expansion set
 * lives in the per-session state (owned by the caller); the caller also owns
 * the refresh affordance — a `refreshTick` bump wipes the level cache so the
 * visible set reloads. Chains of dirs holding exactly one real dir child each
 * fold into one breadcrumb row (`a/b/c`, VSCode "compact folders"); clicking
 * the row toggles the whole chain.
 *
 * Selection (VS Code semantics, no modifier = the old click semantics
 * untouched): Ctrl/Cmd+click toggles a row and sets the anchor, Shift+click
 * selects the visible range from the anchor (in the tree's own row order —
 * `sort` included), Escape / a blank click clears,
 * right-clicking outside the selection collapses it onto the row. A non-empty
 * selection shows the batch bar above the root row (copy paths / delete /
 * clear); the batch delete confirms once and removes sequentially.
 *
 * Git ink: rows read the shared `useGitStatus` store (the changes page reads
 * the same snapshot) — a changed file's name takes its tone and a letter
 * badge, a directory with a change below it is tinted without a letter, and a
 * non-repo silently renders plain.
 *
 * Row actions: hovering a row reveals an @-reference button on the far right
 * (appends `@<relative path>` to the composer draft), and right-click opens a
 * context menu: file rows offer the caller's open escapes (new tab / to the
 * side, only when the callbacks exist), the host's "open in app" section and
 * a download action (the host serves raw bytes, binary-safe); directory rows
 * offer "upload here", "new folder" and "new file" (an inline editor at the
 * top of that level; the two creators are mutually exclusive); every row can
 * append its absolute path to the composer draft ("add to conversation", only
 * when the caller wires it) and copy the relative or absolute path (with a
 * brief "copied" label replacing the button after a successful write).
 *
 * Rows are memoized components (FileRow / DirRow) fed by stable callbacks and
 * per-row booleans, so a copy flash, a drag target or a selection change only
 * re-renders the rows it touches — not the whole tree.
 *
 * Uploads start here (drag-drop or the context menu picker) but run in the
 * caller: every request is reported through `onUploadRequest(dir, items)`
 * (VSCode semantics — a drop on a file row targets its parent directory),
 * and `busy` gates new drags while one upload is in flight.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SiCursor, SiZedindustries } from 'react-icons/si'
import { VscFolderOpened, VscLinkExternal, VscPin, VscPinned } from 'react-icons/vsc'
import { FS_TREES_MAX_PATHS } from '../../shared/fs-batch.ts'
import { t } from '../locales/index.ts'
import { api, archiveBuild, archiveDownloadUrl, archiveStatus, downloadUrl, SidebarApiError } from '../shell/api.ts'
import { IconUploadOutline16, IconVscode16 } from '../shell/icons.tsx'
import { isLikelyImeKey } from '../shell/ime-guard.ts'
import { usePolling } from '../shell/use-polling.ts'
import {
  ActionButton,
  ConfirmDialog,
  downloadOrShareFile,
  IconButton,
  Menu,
  Notice,
  StatusBadge,
  TextInput,
  useGitStatus,

} from '../ui/index.ts'
import css from './explorer.module.css'
import { builtinFileIcon, builtinFolderIcon } from './file-icons.tsx'
import { compactChain, compactLoadTargets } from './file-tree-compact.ts'
import { DEFAULT_FILE_TREE_SORT, sortEntries } from './file-tree-sort.ts'
import { relativeTo, resolveSidebarPath } from './paths.ts'
import { uploadItemsFromDrop, uploadItemsFromFiles } from './upload.ts'
import { useDirectoryWatch } from './use-dir-watch.ts'

/* ── Touch fallback: a long press opens the row menu ──────────────────────
 * A touch browser has no right-click, and iOS Safari in particular NEVER
 * dispatches `contextmenu` for a held finger — so the row menu (copy path /
 * reference / download …) is otherwise unreachable on a phone. A held finger
 * instead opens the SAME menu through the same setter. The handlers below
 * are wired ONLY to touch events: the mouse / keyboard / drag paths keep
 * their exact bytes and semantics.
 *   LONG_PRESS_MS        — how long a still finger must rest before the menu opens.
 *   LONG_PRESS_SLOP_PX   — movement that counts as scrolling (cancels the press).
 *   LONG_PRESS_CLICK_MS  — how long the "this press already ate the click" flag
 *                          lives, so a later real click is never swallowed.
 */
const LONG_PRESS_MS = 480
const LONG_PRESS_SLOP_PX = 10
const LONG_PRESS_CLICK_MS = 800

interface LevelData {
  entries?: FsEntry[]
  error?: string
  /** The host capped this level's listing (a huge directory). */
  truncated?: boolean
}

/** Root label: the last path segment (mirror of the host rootLabel). */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return at === -1
    ? trimmed
    : trimmed.slice(at + 1)
}

/** The containing directory of an absolute row path (never the root edge here). */
function parentOf(path: string): string {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return at <= 0
    ? path
    : path.slice(0, at)
}

/**
 * A direct child path of one tree level (row paths may use either separator;
 *  node:fs accepts the mixed form on Windows, where this runs).
 */
export function joinChild(dir: string, name: string): string {
  return `${dir.replace(/[\\/]+$/, '')}/${name}`
}

/**
 * Client-side collision guard for the inline new-file editor: the typed name
 *  must not already be taken in the level being edited. The SERVER refuses a
 *  taken destination too — this is the same rule answered from the rows the
 *  user is looking at, so the refusal arrives before a round trip (and on a
 *  level whose listing is stale the server still has the last word).
 *  Case-insensitive: the primary platforms (Windows/macOS) resolve names
 *  that way, and on case-sensitive ones a refusal is merely conservative.
 */
export function nameTaken(entries: readonly { name: string }[] | undefined, name: string): boolean {
  if (entries === undefined)
    return false
  const want = name.toLowerCase()
  return entries.some(entry => entry.name.toLowerCase() === want)
}

/**
 * Only OS file drags belong to the upload surface; in-app drags (tab reorder,
 *  split zones) must pass through untouched to the pane's tab-drop handling
 *  (mirror of sidebar.tsx's panel-host shield gate).
 */
function isFileDrag(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false
}

/** How long the row's "copied" label stays after a successful write. */
const COPIED_MS = 1200

/**
 * How many per-path open-with listings one tree keeps. The host answers from
 * the machine's own application registry, so a handful covers any realistic
 * menu session; the cap is what keeps the map from growing for the life of the
 * page (the host keeps every visited tab body mounted).
 */
const APPS_CACHE_MAX = 32

/** One changed row's tooltip word (the badge's status vocabulary). */
function gitToneLabel(tone: GitTone): string {
  switch (tone) {
    case 'added': return t('gitStatusAdded')
    case 'deleted': return t('gitStatusDeleted')
    case 'untracked': return t('gitStatusUntracked')
    case 'renamed': return t('gitStatusRenamed')
    case 'conflict': return t('gitStatusConflict')
    // A copy is an added path from the tree's point of view, and the
    // `gitStatus*` vocabulary has no separate word for it.
    case 'copied': return t('gitStatusAdded')
    case 'modified': return t('gitStatusModified')
  }
}

/** The badge tone for one git tone (the kit has no separate 'copied' ink). */
function badgeToneOf(tone: GitTone): StatusTone {
  return tone === 'copied'
    ? 'added'
    : tone
}

/** The modifier subset row activation needs (clicks and Enter/Space share it). */
interface ActivateModifiers {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

/**
 * The stable per-row callback bundle. `FileRow` / `DirRow` are memoized, so
 * every handler here must keep its identity for the life of the tree; each
 * one reads the live props/state through the refs the tree maintains.
 */
interface RowActions {
  /**
   * Activate one row. `path` is the row's IDENTITY (the fold chain's head, so
   * selection stays keyed to the rendered row); `chain` — directories only —
   * names the links a plain click toggles, so a folded `a/b/c` row opens and
   * closes as one row instead of only ever toggling its head.
   */
  activate: (event: ActivateModifiers, path: string, isDir: boolean, chain?: readonly FsEntry[]) => void
  contextMenu: (event: MouseEvent<HTMLElement>, path: string, isDir: boolean) => void
  /**
   * Touch fallback, called ONLY from a row's onTouchStart / onTouchMove /
   * onTouchEnd: arm, re-check or disarm the long-press timer that opens the
   * same row menu `contextMenu` opens. Mouse, keyboard and drag never reach them.
   */
  touchStart: (event: TouchEvent<HTMLDivElement>, path: string, isDir: boolean) => void
  touchMove: (event: TouchEvent<HTMLDivElement>) => void
  touchEnd: () => void
  /**
   * True for the single click a fired long press is followed by (iOS delivers
   * one), so the press does not ALSO open the file. Resets itself.
   */
  takeLongPressClick: () => boolean
  reference: (path: string, isDir: boolean) => void
  /** Run one externally registered file action (feature `fileActions`). */
  fileAction: (id: string, path: string, isDir: boolean) => void
  dragOver: (event: DragEvent<HTMLDivElement>, dir: string) => void
  drop: (event: DragEvent<HTMLDivElement>, path: string, isDir: boolean) => void
}

/** One external action's label, resolved (a thunk re-reads the live locale). */
function actionLabelOf(action: FileActionDescriptor): string {
  if (typeof action.label === 'string')
    return action.label
  try {
    return action.label()
  }
  catch (error) {
    console.error(`[dsh-better-sidebar] file action "${action.id}" label() threw:`, error)
    return action.id
  }
}

/** One external action's glyph at `size` (a factory gets the size). */
function actionIconOf(action: FileActionDescriptor, size: number): ReactNode {
  if (typeof action.icon === 'function')
    return action.icon(size)
  return action.icon
}

/**
 * The external actions claiming one row, in registry order. `when` is
 * crash-isolated: a throwing predicate hides its own row instead of breaking
 * the tree (the registries' `fileIcon` follows the same policy).
 *
 * Directories are excluded unless the descriptor opts in with `dirs: true`;
 * `hoverOnly` keeps just the descriptors that asked for a row button.
 */
function applicableFileActions(
  actions: readonly FileActionDescriptor[],
  row: FileActionRow,
  options: { hoverOnly: boolean },
): FileActionDescriptor[] {
  const applicable: FileActionDescriptor[] = []
  for (const action of actions) {
    if (options.hoverOnly && action.row !== true)
      continue
    if (row.isDir && action.dirs !== true)
      continue
    if (action.when !== undefined) {
      let claims: boolean
      try {
        claims = action.when(row) === true
      }
      catch (error) {
        console.error(`[dsh-better-sidebar] file action "${action.id}" when() threw:`, error)
        claims = false
      }
      if (!claims)
        continue
    }
    applicable.push(action)
  }
  return applicable
}

/**
 * One open-in-app entry's leading glyph, mirroring the official
 *  OpenTargetButton ApplicationIcon: the host's icon data URL (from the
 *  remote desktopFiles applications listing or the host icon route), falling
 *  back to the official native-open glyph when the host has no icon or the
 *  image fails to load.
 */
function AppGlyph(props: { entry: OpenInAppEntry }): ReactNode {
  const { icon } = props.entry
  const [failedSource, setFailedSource] = useState<string | null>(null)
  if (icon === null || icon === '' || failedSource === icon)
    return <IconRightUpOutlineRegular size={14} />
  return (
    <img
      className={css.explorerAppIcon}
      src={icon}
      alt=""
      width={14}
      height={14}
      draggable={false}
      onError={() => { setFailedSource(icon) }}
    />
  )
}

/**
 * One file row's props. Everything is a primitive or a stable reference so
 *  memo() actually bails out.
 */
interface FileRowProps {
  entry: FsEntry
  depth: number
  /** Registry revision: a fresh value re-resolves the row's icon. */
  iconsVersion: number
  service: BetterSidebarService | undefined
  selected: boolean
  revealed: boolean
  /**
   * The NEXT rendered row is revealed too, so this row's bottom edge squares
   * off and the run reads as ONE tinted block. Adjacency is known while
   * rendering; `:has(+ …)` here re-evaluated on every tree update (#1365).
   */
  revealedNext: boolean
  /** A drag hovers this row's PARENT directory (upload target). */
  dropTarget: boolean
  copied: boolean
  /**
   * The row's git state as PRIMITIVES, never the store's status object: the
   * shared store rebuilds its per-path objects on every poll, so passing the
   * object would re-render every changed row every 2.5s (`React.memo` compares
   * by reference) — exactly the "frequent refresh" the file list was reported
   * for. Two strings make the poll invisible to the rows.
   */
  gitTone: GitTone | undefined
  gitLetter: string | undefined
  /** External actions (registry order) — the row's `when` sees its own facts. */
  fileActions: readonly FileActionDescriptor[]
  /** The tree's workspace root (absolute), for `when`. */
  root: string | undefined
  /** The host session owning this tree, for `when`. */
  sessionId: string
  actions: RowActions
}

const FileRow = memo((props: FileRowProps): ReactNode => {
  const { entry, depth, iconsVersion, service, selected, revealed, revealedNext, dropTarget, copied, gitTone, gitLetter, fileActions, root, sessionId, actions } = props
  // Referenced so a registry change re-renders the row with its new icon.
  void iconsVersion
  const icon = service !== undefined
    ? service.fileIcon(entry.path, 14)
    : builtinFileIcon(entry.path, 14)
  // Row buttons only exist for actions that asked for one AND brought a glyph:
  // a text button per registration would crowd the name out of the row.
  const rowButtons = applicableFileActions(
    fileActions,
    {
      path: entry.path,
      root,
      sessionId,
      isDir: false,
    },
    { hoverOnly: true },
  ).filter(action => action.icon !== undefined)
  return (
    <div
      role="button"
      tabIndex={0}
      className={clsx(
        css.explorerRow,
        entry.hidden && css.explorerHidden,
        entry.broken && css.explorerBroken,
        selected && css.explorerRowSelected,
        dropTarget && css.explorerRowDropTarget,
        revealed && css.explorerRowRevealed,
        revealed && revealedNext && css.explorerRowRevealedNext,
      )}
      data-dsh-revealed={revealed ? 'true' : undefined}
      data-dsh-revealed-next={revealed && revealedNext
        ? 'true'
        : undefined}
      data-dsh-selected={selected ? 'true' : undefined}
      aria-pressed={selected}
      style={{ paddingLeft: depth * 22 + 6 }}
      title={entry.broken
        ? `${entry.path} — ${t('brokenSymlink')}`
        : entry.path}
      // A long press that fired opens the menu and eats the click iOS still
      // delivers, so it never ALSO opens the file. A plain tap never sets
      // that flag, so a click behaves exactly as before.
      onClick={(event) => {
        if (actions.takeLongPressClick())
          return
        actions.activate(event, entry.path, false)
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          actions.activate(event, entry.path, false)
        }
      }}
      onDragOver={(event) => { actions.dragOver(event, parentOf(entry.path)) }}
      onDrop={(event) => { actions.drop(event, entry.path, false) }}
      onContextMenu={(event) => { actions.contextMenu(event, entry.path, false) }}
      onTouchStart={(event) => { actions.touchStart(event, entry.path, false) }}
      onTouchMove={(event) => { actions.touchMove(event) }}
      onTouchEnd={() => { actions.touchEnd() }}
      onTouchCancel={() => { actions.touchEnd() }}
    >
      {icon}
      <span className={clsx(css.explorerName, gitTone !== undefined && css.explorerGitName)} data-git-tone={gitTone}>
        {entry.name}
      </span>
      {entry.isSymlink && <IconLinkOutlineRegular size={12} className={css.explorerSymlink} />}
      {gitTone !== undefined && gitLetter !== undefined && (
        <StatusBadge tone={badgeToneOf(gitTone)} title={gitToneLabel(gitTone)}>{gitLetter}</StatusBadge>
      )}
      {copied
        ? <span className={css.explorerCopied}>{t('copied')}</span>
        : (
            <button
              type="button"
              className={css.explorerRef}
              aria-label={t('referenceFile')}
              title={t('referenceFile')}
              onClick={(event) => {
                event.stopPropagation()
                actions.reference(entry.path, false)
              }}
            >
              {t('referenceFile')}
            </button>
          )}
      {rowButtons.map(action => (
        <IconButton
          key={action.id}
          size="xs"
          className={css.explorerAction}
          label={actionLabelOf(action)}
          title={actionLabelOf(action)}
          icon={actionIconOf(action, 14)}
          onClick={(event) => {
            event.stopPropagation()
            actions.fileAction(action.id, entry.path, false)
          }}
        />
      ))}
    </div>
  )
})

/** One directory row's props (same stability rules as {@link FileRowProps}). */
interface DirRowProps {
  entry: FsEntry
  /**
   * The fold chain this row renders: `[entry]` for an ordinary directory, or
   * the singleton-dir breadcrumb (`a` → `a/b` → `a/b/c`) VSCode calls
   * "compact folders". The array identity is stable while the level cache
   * stands (see the chain cache in the tree body), so memo() still bails out.
   */
  chain: readonly FsEntry[]
  depth: number
  expanded: boolean
  iconsVersion: number
  service: BetterSidebarService | undefined
  selected: boolean
  revealed: boolean
  /** Same contract as {@link FileRowProps.revealedNext}. */
  revealedNext: boolean
  dropTarget: boolean
  /** A change exists at or below this directory (tinted, never lettered). */
  gitChanged: boolean
  copied: boolean
  actions: RowActions
}

const DirRow = memo((props: DirRowProps): ReactNode => {
  const { entry, chain, depth, expanded, iconsVersion, service, selected, revealed, revealedNext, dropTarget, gitChanged, copied, actions } = props
  void iconsVersion
  // The row's ACTIONS target the chain's deepest link: that is the directory
  // the user sees expanded (`a/b/c`), so dropping into it, renaming it or
  // opening a menu on it must address `c`, not the fold head `a`.
  const target = chain[chain.length - 1]!
  const icon = service !== undefined
    ? service.folderIcon(target.path, expanded, 14)
    : builtinFolderIcon(14)
  return (
    <div
      role="button"
      tabIndex={0}
      className={clsx(
        css.explorerRow,
        css.explorerDir,
        entry.hidden && css.explorerHidden,
        selected && css.explorerRowSelected,
        dropTarget && css.explorerRowDropTarget,
        revealed && css.explorerRowRevealed,
        revealed && revealedNext && css.explorerRowRevealedNext,
      )}
      data-dsh-revealed={revealed ? 'true' : undefined}
      data-dsh-revealed-next={revealed && revealedNext
        ? 'true'
        : undefined}
      data-dsh-selected={selected ? 'true' : undefined}
      aria-pressed={selected}
      style={{ paddingLeft: depth * 22 + 6 }}
      // A folded row renders the whole chain (`a/b/c`) and a plain click
      // toggles every link at once, so the breadcrumb opens and closes as one.
      // EVERY directory row carries its full path here — a single-segment row
      // is truncated by the label's ellipsis exactly like the breadcrumb, and
      // the body never scrolls horizontally, so the tooltip is the only way to
      // read a deep path (the same affordance `FileRow` gives a file).
      title={target.path}
      // Same touch fallback as FileRow (the menu addresses the chain's
      // deepest link, exactly like this row's own contextMenu does).
      onClick={(event) => {
        if (actions.takeLongPressClick())
          return
        actions.activate(event, entry.path, true, chain)
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          actions.activate(event, entry.path, true, chain)
        }
      }}
      onDragOver={(event) => { actions.dragOver(event, target.path) }}
      onDrop={(event) => { actions.drop(event, target.path, true) }}
      onContextMenu={(event) => { actions.contextMenu(event, target.path, true) }}
      onTouchStart={(event) => { actions.touchStart(event, target.path, true) }}
      onTouchMove={(event) => { actions.touchMove(event) }}
      onTouchEnd={() => { actions.touchEnd() }}
      onTouchCancel={() => { actions.touchEnd() }}
    >
      {icon}
      <span className={clsx(css.explorerName, gitChanged && css.explorerDirChanged)}>
        {chain.length > 1
          ? chain.map(link => link.name).join('/')
          : entry.name}
      </span>
      {entry.isSymlink && <IconLinkOutlineRegular size={12} className={css.explorerSymlink} />}
      {copied
        ? <span className={css.explorerCopied}>{t('copied')}</span>
        : (
            <button
              type="button"
              className={css.explorerRef}
              aria-label={t('referenceFile')}
              title={t('referenceFile')}
              onClick={(event) => {
                event.stopPropagation()
                actions.reference(target.path, true)
              }}
            >
              {t('referenceFile')}
            </button>
          )}
    </div>
  )
})

/**
 * The workspace ROOT row (the session's own folder). Memoized like the other
 * rows: it has no name/selection churn, so a parent re-render (menu state, copy
 * flash, apps) must not re-resolve its glyph either.
 */
interface RootRowProps {
  path: string
  iconsVersion: number
  service: BetterSidebarService | undefined
  /** A drag hovers the workspace root (drop target). */
  dropTarget: boolean
  /** A change exists at or below the root (tinted). */
  gitChanged: boolean
  copied: boolean
  actions: RowActions
}

const RootRow = memo((props: RootRowProps): ReactNode => {
  const { path, iconsVersion, service, dropTarget, gitChanged, copied, actions } = props
  void iconsVersion
  const icon = service !== undefined
    ? service.folderIcon(path, true, 14)
    : builtinFolderIcon(14)
  return (
    <div
      className={clsx(css.explorerRow, dropTarget && css.explorerRowDropTarget)}
      style={{ paddingLeft: 6 }}
      // The root row prints only the workspace folder's BASENAME, so it needs
      // the full path on hover like every other row.
      title={path}
      onDragOver={(event) => { actions.dragOver(event, path) }}
      onDrop={(event) => { actions.drop(event, path, true) }}
      onContextMenu={(event) => { actions.contextMenu(event, path, true) }}
      /* The workspace ROOT row otherwise has no press listener at all, so on
         a phone its menu is reachable only by the (rare) long-press iOS fakes
         into a `contextmenu`. Same timer, same setter, same menu. The root
         row has no click activation to eat, so takeLongPressClick is not
         wired here. */
      onTouchStart={(event) => { actions.touchStart(event, path, true) }}
      onTouchMove={(event) => { actions.touchMove(event) }}
      onTouchEnd={() => { actions.touchEnd() }}
      onTouchCancel={() => { actions.touchEnd() }}
    >
      {icon}
      <span className={clsx(css.explorerName, gitChanged && css.explorerDirChanged)}>{baseName(path)}</span>
      {copied
        ? <span className={css.explorerCopied}>{t('copied')}</span>
        : (
            <button
              type="button"
              className={css.explorerRef}
              aria-label={t('referenceFile')}
              title={t('referenceFile')}
              onClick={(event) => {
                event.stopPropagation()
                actions.reference(path, true)
              }}
            >
              {t('referenceFile')}
            </button>
          )}
    </div>
  )
})

/**
 * The `(session, cwd)` pair a filesystem request runs under. `cwd` is
 * undefined until the session snapshot resolves — no request may be issued
 * then, which is why that case is `undefined` rather than a half-filled scope.
 */
interface FsScope { sessionId: string, cwd: string }

/** The scope a set of props belongs to (undefined while `cwd` is unresolved). */
function scopeOf(live: { sessionId: string, cwd: string | undefined }): FsScope | undefined {
  return live.cwd === undefined
    ? undefined
    : { sessionId: live.sessionId, cwd: live.cwd }
}

/**
 * Whether a scope captured when an action was ARMED is still the one on
 * screen.
 *
 * The workbench REUSES this component across a session swap, so anything the
 * user aimed at in project A (a confirmation, a selection, a drop target) can
 * still be in state while project B is on screen. Clearing that state is the
 * swap effect's job — but an effect is PASSIVE, and a click landing between
 * the swap's commit and that effect reads the stale state while
 * `propsRef.current` already holds the new scope. The request would then carry
 * project B's scope with project A's absolute path, and the host applies it
 * verbatim (containment was removed on purpose): a cross-project delete.
 * Every mutation therefore re-checks the scope it was armed under, AT THE CALL
 * SITE, instead of trusting the effect to have run.
 * @param armed - The scope captured when the action was armed.
 * @param live - The scope the component is rendering for now.
 * @returns True only when both are present and identical.
 */
function sameScope(armed: FsScope | undefined, live: FsScope | undefined): boolean {
  return armed !== undefined && live !== undefined
    && armed.sessionId === live.sessionId && armed.cwd === live.cwd
}

export function FileTree(props: {
  sessionId: string
  cwd: string | undefined
  expanded: string[]
  /** Files highlighted by a "Show in folder" reveal (absolute paths). */
  revealed: string[]
  onToggle: (path: string) => void
  onOpenFile: (path: string) => void
  /** Context-menu "open in a new tab" (file rows; absent → no entry). */
  onOpenFileNewTab?: (path: string) => void
  /** Context-menu "open to the side" (file rows; absent → no entry). */
  onOpenFileSide?: (path: string) => void
  /**
   * The host's open-in-app handle (EditorHost builds it and injects it).
   * Absent, or reporting the host cannot hand paths to the desktop, hides the
   * HOST half of the "打开方式" section (the plugin's own targets stay).
   */
  openInApp?: OpenInApp
  /**
   * The PLUGIN's own "open with" menu: resolved external targets (already
   * SSH-filtered and in menu order). Absent → no plugin half. Coexists with
   * {@link openInApp} — the section lists both.
   */
  openWithTargets?: OpenWithTarget[]
  /** Ids of targets pinned to the menu's top level (subset of the ids). */
  openWithPinned?: string[]
  /** Whether the workspace is remote (appends the SSH hint to target labels). */
  openWithSsh?: boolean
  /**
   * Open one plugin target externally (reveal or URL — the caller decides).
   *  It answers `false` (or rejects) when the hand-off did not happen, and the
   *  strip then reports it exactly like the host-backed rows.
   */
  onOpenWith?: (targetId: string, path: string) => void | boolean | Promise<void | boolean>
  /** Toggle one plugin target's pinned state (the submenu row's pushpin). */
  onToggleOpenWithPin?: (targetId: string) => void
  /** Insert `@<relative path>` into the composer draft (file vs directory). */
  onReferenceFile: (path: string, isDir: boolean) => void
  /**
   * Append the row's absolute path to the composer draft (file vs directory).
   *  Absent → no menu row (an external tab component that never asked for it
   *  renders exactly the menu it rendered before).
   */
  onAddToConversation?: (path: string, isDir: boolean) => void
  /**
   * The explorerExclude pref patterns: the HOST filters the listing with
   *  them (excluded rows never arrive), so changing the list wipes the level
   *  cache and reloads — the rows themselves need no client-side filter.
   */
  exclude?: readonly string[]
  /** A rename landed (old row path → new path): the caller retargets open tabs. */
  onPathRenamed?: (oldPath: string, newPath: string) => void
  /** A delete landed: the caller closes tabs at or under the removed path. */
  onPathDeleted?: (path: string, isDir: boolean) => void
  /** Bump to wipe the level cache and reload the visible set. */
  refreshTick: number
  /** Upload into `dir` (absolute, inside the workspace); runs in the caller. */
  onUploadRequest: (dir: string, items: UploadItem[]) => void
  /** True while an upload is in flight (drops are ignored). */
  busy: boolean
  /**
   * Park the tree out of the layout WITHOUT unmounting it: the search results
   * panel takes the surface while the level cache (and the live watcher) stays
   * warm, so clearing the query is free.
   */
  hidden?: boolean
  /**
   * Whether the owning tab is on screen. Defaults to true; a parked tab
   * passes false so the shared git-status store stops polling for rows
   * nobody can see (the workbench keeps every tab body mounted).
   */
  visible?: boolean
  /**
   * Keep the plugin's own open-with targets in the "打开方式" submenu even when
   * the host reports local applications for the path. Default (false): the
   * host's own list wins, and the plugin's fixed targets (file manager /
   * VS Code / Cursor / Zed / custom editors) show only when the host cannot
   * offer any — so the menu is not two near-identical lists. The caller reads
   * the `openWithPluginTargets` plugin setting and passes it down.
   */
  openWithShowPluginTargets?: boolean
  /**
   * The explorer's row order (the header control's choice). Absent →
   * {@link DEFAULT_FILE_TREE_SORT} (natural, number-aware name order).
   */
  sort?: FileTreeSort
  /**
   * The sidebar registry service: when present, externally registered file
   * icons (`registerFileIcon`) outrank the host's file-type artwork on file rows.
   * Absent → the built-ins alone (the host always passes it today).
   */
  service?: BetterSidebarService
  /**
   * Optional ref populated with this tree's live row context-menu handler so a
   * sibling surface (search result rows in `TreePanel`) opens the exact same
   * portal menu without duplicating its actions. Cleared on unmount.
   */
  contextMenuRef?: MutableRefObject<((event: MouseEvent<HTMLElement>, path: string, isDir: boolean) => void) | null>
  /**
   * Optional always-visible DOM container (e.g. a sibling of the parked tree
   * in `TreePanel`) into which the row `<Menu>` wrapper is portaled while
   * `hidden` is true, so CSS anchor positioning and the host Menu's
   * `[hidden]` dismissal observer both see a live, earlier-in-tree-order anchor.
   */
  menuHost?: HTMLElement | null
  /**
   * Reveal `dir` (and exit any parked state) when an inline editor action
   * (`new-folder` / `new-file` / `rename`) is chosen while `hidden` is true,
   * so the editor is visible on screen instead of mounting inside a hidden tree.
   */
  onRevealDir?: (dir: string) => void
}) {
  // `onToggle` / `onOpenFile` are read through `propsRef` (the stable row
  // callbacks must not change identity when the caller re-renders).
  // `onReferenceFile` is read through `propsRef` like the other row callbacks.
  const {
    sessionId,
    cwd,
    expanded,
    revealed,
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
    onPathRenamed,
    onPathDeleted,
    refreshTick,
    contextMenuRef,
    menuHost,
    onRevealDir,
    onUploadRequest,
    busy,
    hidden,
    visible,
    service,
  } = props
  const sort = props.sort ?? DEFAULT_FILE_TREE_SORT
  /** The live props for the stable callbacks below (identity churns per render). */
  const propsRef = useRef(props)
  propsRef.current = props
  /** Live visibility for the load effects: a parked tree fetches nothing. */
  const visibleRef = useRef(visible !== false)
  visibleRef.current = visible !== false
  const [data, setData] = useState<Record<string, LevelData>>({})
  /**
   * Registry revision for the file-icon feature: bumps on ANY registry
   * change (register/dispose of tabs, viewers, or icons — one listener
   * set) so rows re-resolve their icons. Handed to the memoized rows as a
   * prop precisely so the bump reaches them.
   */
  const [iconsVersion, setIconsVersion] = useState(0)
  useEffect(
    () => service?.subscribe(() => { setIconsVersion(version => version + 1) }),
    [service],
  )
  /**
   * The external file actions in render order. Re-read on every registry
   * change (`iconsVersion` IS that revision — one listener set for tabs,
   * viewers, icons and actions) and memoized because the memoized rows take it
   * as a prop: a fresh array per render would defeat `memo()`.
   */
  const fileActions = useMemo(() => {
    void iconsVersion
    return service?.getFileActions() ?? []
  }, [service, iconsVersion])
  /**
   * One directory's leading glyph for the surfaces WITHOUT a memoized row
   *  (the inline rename and new-folder editors).
   */
  const dirRowIcon = (path: string, open: boolean): ReactNode =>
    service !== undefined
      ? service.folderIcon(path, open, 14)
      : builtinFolderIcon(14)
  const dataRef = useRef(data)
  /** Bumped whenever the cache is wiped: a response from an older generation is dropped. */
  const generationRef = useRef(0)
  /** The row whose path was just copied ("copied" label replaces its button). */
  const [copiedPath, setCopiedPath] = useState<string | null>(null)
  /** Open context menu: the row path (and whether it is a directory) plus the cursor position. */
  const [rowMenu, setRowMenu] = useState<{ path: string, isDir: boolean, x: number, y: number } | null>(null)
  const menuAnchorRef = useRef<HTMLElement | null>(null)
  // A live mirror of the menu state for the long-press timer: a timer that
  // fires must not steal a menu that is ALREADY open (from a right-click,
  // another row, or a submenu) — the same ref-read style the rest of this
  // file uses for timers.
  const rowMenuRef = useRef(rowMenu)
  rowMenuRef.current = rowMenu
  // The plugin submenu can tower past the viewport; publish its flip geometry
  // for layout.css while the row menu is open.
  /** The open-in-app rows for the open menu (null entries = listing failed). */
  const [apps, setApps] = useState<{ path: string, entries: readonly OpenInAppEntry[] | null } | null>(null)
  /** The row being renamed inline: its path plus the edit buffer. */
  const [renaming, setRenaming] = useState<{ path: string, value: string } | null>(null)
  /** The inline new-folder editor: the directory it inserts into plus the buffer. */
  const [newFolder, setNewFolder] = useState<{ dir: string, value: string } | null>(null)
  /** The inline new-file editor: the directory it inserts into plus the buffer. */
  const [newFile, setNewFile] = useState<{ dir: string, value: string } | null>(null)
  /**
   * The delete awaiting the confirmation modal's yes (single row), plus the
   * scope it was ARMED under — see {@link sameScope}: the confirmation can
   * outlive the project it was opened in, and the scope captured here is what
   * keeps the request from landing in the next one.
   */
  const [confirmDelete, setConfirmDelete]
    = useState<{ path: string, isDir: boolean, name: string, scope: FsScope } | null>(null)
  /** The batch delete awaiting the confirmation modal's yes (plus its armed scope). */
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState<FsScope | null>(null)
  /** True while the batch delete walks its paths (locks the dialog). */
  const [deletingSelected, setDeletingSelected] = useState(false)
  /** The last mutation failure (dismissable strip above the tree). */
  const [actionError, setActionError] = useState<string | null>(null)
  /** External action runs in flight (`id\u0000path`): a double press fires once. */
  const runningFileActionsRef = useRef(new Set<string>())
  /** A failed re-list that kept the previous rows on screen (hint line). */
  const [loadError, setLoadError] = useState<string | null>(null)
  /** The multi-selection (absolute paths) and its Shift anchor. */
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const anchorRef = useRef<string | null>(null)
  /** Whether a dragged-over state exists at all (drives the portaled drop zone). */
  const [dropOver, setDropOver] = useState(false)
  /** The directory a drag is hovering right now (null = body, drop to root). */
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  /**
   * Enter/leave depth under the tree body. dragenter/dragleave fire per
   * element along the drag path (and bubble), so a counter — DSH InputBar's
   * own pattern — is the flicker-free signal; relatedTarget is unreliable
   * across engines for drag events.
   */
  const dropDepth = useRef(0)
  /** Explorer body element; its viewport rect anchors the portaled drop zone. */
  const bodyRef = useRef<HTMLDivElement>(null)
  /** The body's viewport rect captured at drag entry (null = not measured). */
  const [dropRect, setDropRect] = useState<{ top: number, left: number, width: number, height: number } | null>(null)
  /** Context-menu "upload here" target directory. */
  const pendingUploadDir = useRef<string | undefined>(undefined)
  const fileInputRef = useRef<HTMLInputElement>(null)

  /** Reset all drag state (drop landed, the drag left, or a new drag begins). */
  const resetDrop = useCallback((): void => {
    dropDepth.current = 0
    setDropOver(false)
    setDropTarget(null)
    setDropRect(null)
  }, [])

  /**
   * Drop handlers: always swallow the event (a dropped file must never open
   * in the browser), then report the target directory to the caller. A drop
   * ends the drag without further leave events, so the depth resets here.
   * The payload collection is async (dropped folders are traversed through
   * their entry handles — captured synchronously inside uploadItemsFromDrop
   * while the dataTransfer is still live), so the request rides a then.
   */
  const reportDrop = useCallback((dir: string, transfer: DataTransfer | undefined): void => {
    if (propsRef.current.busy)
      return
    // The traversal below is async, so the target directory is resolved
    // against the scope that STARTED the drop, and the delivery is dropped
    // outright if a session swap landed in between: `onUploadRequest` is read
    // off the LATEST props, so without this the files would be uploaded into
    // the next project's tree, at a directory path from this one.
    const armed = scopeOf(propsRef.current)
    void uploadItemsFromDrop(transfer).then((items) => {
      if (items.length === 0 || !sameScope(armed, scopeOf(propsRef.current)))
        return
      propsRef.current.onUploadRequest(dir, items)
    })
  }, [])
  const handleBodyDrop = useCallback((event: DragEvent<HTMLDivElement>): void => {
    if (!isFileDrag(event))
      return
    event.preventDefault()
    event.stopPropagation()
    resetDrop()
    const root = propsRef.current.cwd
    if (root !== undefined)
      reportDrop(root, event.dataTransfer)
  }, [reportDrop, resetDrop])
  const handleDirDrop = useCallback((event: DragEvent<HTMLDivElement>, dir: string): void => {
    if (!isFileDrag(event))
      return
    event.preventDefault()
    event.stopPropagation()
    resetDrop()
    reportDrop(dir, event.dataTransfer)
  }, [reportDrop, resetDrop])
  const handleBodyDragEnter = useCallback((event: DragEvent<HTMLDivElement>): void => {
    if (!isFileDrag(event))
      return
    event.preventDefault()
    event.stopPropagation()
    dropDepth.current += 1
    if (propsRef.current.busy)
      return
    // First entry: anchor the portaled drop zone to the body's rect.
    if (dropDepth.current === 1) {
      const rect = bodyRef.current?.getBoundingClientRect()
      setDropRect(rect === undefined
        ? null
        : {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          })
    }
    setDropOver(true)
  }, [])
  const handleBodyDragLeave = useCallback((): void => {
    dropDepth.current = Math.max(0, dropDepth.current - 1)
    if (dropDepth.current > 0)
      return
    setDropOver(false)
    setDropTarget(null)
    setDropRect(null)
  }, [])
  const handleBodyDragOver = useCallback((event: DragEvent<HTMLDivElement>): void => {
    if (!isFileDrag(event))
      return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = propsRef.current.busy ? 'none' : 'copy'
    if (propsRef.current.busy)
      return
    // Rows stop propagation, so this only fires over non-row regions: the
    // drag targets the workspace root. dragover fires continuously, making
    // it the authoritative (flicker-free) place to clear the row target.
    setDropTarget(null)
  }, [])
  const handleRowDragOver = useCallback((event: DragEvent<HTMLDivElement>, dir: string): void => {
    if (!isFileDrag(event))
      return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = propsRef.current.busy ? 'none' : 'copy'
    if (propsRef.current.busy)
      return
    setDropTarget(dir)
  }, [])
  /** A row drop: a directory targets itself, a file its parent (VSCode semantics). */
  const handleDrop = useCallback((event: DragEvent<HTMLDivElement>, path: string, isDir: boolean): void => {
    handleDirDrop(event, isDir
      ? path
      : parentOf(path))
  }, [handleDirDrop])

  const storeLevel = useCallback((path: string, level: LevelData) => {
    dataRef.current = { ...dataRef.current, [path]: level }
    setData(dataRef.current)
  }, [])

  /**
   * Which in-flight request owns each `{}` placeholder in the level cache.
   *
   * The placeholder is the tree's "Loading…" state for a level, and only the
   * call that wrote it may settle it. Without this bookkeeping a DROPPED answer
   * (the generation guard in `loadLevels`) left the placeholder behind forever:
   * every later load treats a cached level as loaded — the empty `{}` marker
   * included — so the level was never re-requested and that subtree sat on its
   * loading row for the rest of the mount. Reproduced locally 2026-10-12 (the
   * drop path fires on a refresh tick, an exclude change and unmount), and the
   * shape matches the same day's CI failure: the listing answers arrived,
   * `names=[]`, and no row rendered even 5s later.
   */
  const pendingRef = useRef(new Map<string, number>())

  /**
   * Drop the `{}` placeholders `generation` still owns, so the levels they cover
   * become retryable again. Levels that already carry a listing (or an error)
   * are left alone — a dropped answer must not blank rows that are on screen.
   * @returns the paths actually released (empty when nothing was left pending).
   */
  const releasePlaceholders = useCallback((generation: number, paths: readonly string[]): string[] => {
    const released: string[] = []
    let next: Record<string, LevelData> | null = null
    for (const path of paths) {
      if (pendingRef.current.get(path) !== generation)
        continue
      pendingRef.current.delete(path)
      const level = dataRef.current[path]
      if (level === undefined || level.entries !== undefined || level.error !== undefined)
        continue
      next = {
        ...(next ?? dataRef.current),
      }
      delete next[path]
      released.push(path)
    }
    if (next === null)
      return released
    dataRef.current = next
    setData(next)
    return released
  }, [])

  /**
   * The exclude list by VALUE. The caller owns the array identity (the prefs
   * store hands out one stable reference per document), but the level cache,
   * the request payload and the reload effect all key on the CONTENT: a
   * value-equal list that churned identity would otherwise re-list the whole
   * tree on every render. Declared here because `loadLevels` below reads it.
   */
  const excludeKey = (exclude ?? []).join('\0')

  /**
   * List a SET of directories into the cache with ONE `fs.trees` request.
   *
   * The visible set (the workspace root plus every expanded directory) is
   * always loaded this way, so mounting the tree, a refresh tick and expanding
   * a directory each cost exactly one POST — not one per level (the N+1 the
   * file list was reported for). Levels already loaded (including the empty
   * placeholder of an in-flight fetch) are left alone, so an expand only asks
   * for what is genuinely missing — but only a LISTING settles a level: a
   * cached failure is asked for again, so one bad read does not stick for the
   * rest of the mount. A stale response — the cache was wiped by a refresh
   * tick — is dropped instead of overwriting fresher data.
   *
   * A level the host failed to read comes back with its own `error` and is
   * stored on that level alone (the other levels render normally). When the
   * WHOLE request fails, the levels that already had a listing keep it (plus a
   * hint) and only the levels with nothing to show carry the message.
   *
   * `force` re-lists levels even when they are cached — the refresh tick's
   * path — while leaving their current rows untouched until the answer lands.
   */
  const loadLevels = useCallback((paths: readonly string[], options?: { force?: boolean }) => {
    // A PARKED tree must not fetch, whoever asked: the visible-set effect and
    // the fold-chain preload are gated at their call sites, but an answer that
    // lands after the tab was hidden can still re-enter here (the preload's
    // next link, or the dropped-answer self-heal below). The un-park re-arm
    // runs with `visible` already true, so it is unaffected.
    if (visibleRef.current === false)
      return
    const force = options?.force === true
    const wanted = force
      ? [
          ...new Set(paths),
        ]
      : paths.filter((path) => {
          // Only a LISTING settles a level: both failure branches below store
          // their error in this same cache, so treating every entry as
          // "already loaded" made one failed read (a host restart, a transient
          // fs error) stick for the rest of the mount — the automatic load
          // path re-ran for the expanded set and skipped the level, and the
          // only ways out were a refresh tick or a remount. An error entry
          // stays retryable; the empty `{}` placeholder of an in-flight load
          // is still a hit (a re-render must not duplicate the open request).
          const cached = dataRef.current[path]
          return cached === undefined || cached.error !== undefined
        })
    if (wanted.length === 0)
      return
    const generation = generationRef.current
    // A FORCED re-list (a refresh tick) keeps the listing on screen until the
    // fresh one arrives: no blank frame, and a failed refresh degrades to the
    // previous listing plus a hint instead of an empty tree.
    if (!force) {
      for (const path of wanted) { pendingRef.current.set(path, generation); storeLevel(path, {}) }
    }
    // The host rows ONE `fs.trees` request at FS_TREES_MAX_PATHS and refuses a
    // larger one OUTRIGHT (`too many paths`), which used to blank the WHOLE
    // tree for a session whose persisted expansion set reached the cap. Split
    // the visible set into cap-sized batches and keep the per-level error
    // identity the batch route is built around: a batch that fails marks only
    // the levels it carried.
    const batches: string[][] = []
    for (let index = 0; index < wanted.length; index += FS_TREES_MAX_PATHS) {
      batches.push(wanted.slice(index, index + FS_TREES_MAX_PATHS))
    }
    // The route takes no signal: the GENERATION counter is the staleness guard
    // (a refresh tick or an unmount bumps it, so a late answer is dropped).
    // `retried` bounds the self-heal below to one extra request per call.
    let retried = false
    type BatchOutcome
      = | { batch: string[], ok: true, levels: FsLevel[] }
        | { batch: string[], ok: false, message: string }
    void Promise.all(batches.map(async (batch): Promise<BatchOutcome> => {
      try {
        return { batch, ok: true, levels: (await api.fsTrees({ sessionId, cwd }, batch, excludeKey === ''
          ? undefined
          : excludeKey.split('\0'))).levels }
      }
      catch (error: unknown) {
        return {
          batch,
          ok: false,
          message: error instanceof Error
            ? error.message
            : String(error),
        }
      }
    })).then((settled) => {
      if (generation !== generationRef.current) {
        // The DATA is stale and is dropped — but the `{}` placeholders this call
        // wrote are not stale at all: publishing them away is what keeps a
        // dropped answer from freezing the level on "Loading…" forever (see
        // pendingRef). Release what this call still owns and ask once more, so
        // the drop self-heals instead of waiting for another refresh tick.
        const released = releasePlaceholders(generation, wanted)
        if (released.length > 0 && !retried) {
          retried = true
          loadLevels(released)
        }
        return
      }
      for (const path of wanted) pendingRef.current.delete(path)
      setLoadError(null)
      let failure = ''
      let keptListing = false
      for (const outcome of settled) {
        if (outcome.ok) {
          for (const level of outcome.levels) {
            storeLevel(level.path, {
              entries: level.entries,
              truncated: level.truncated,
              ...(level.error !== undefined
                ? { error: level.error }
                : {}),
            })
          }
          continue
        }
        if (failure === '')
          failure = outcome.message
        for (const path of outcome.batch) {
          const level = dataRef.current[path]
          if (level?.entries !== undefined) {
            keptListing = true
            continue
          }
          storeLevel(path, { error: outcome.message })
        }
      }
      // Levels that had a listing keep it; the hint explains why they are not
      // fresher. With nothing to keep, the per-level rows already say it.
      if (failure !== '')
        setLoadError(keptListing ? failure : null)
    })
  }, [
    sessionId,
    cwd,
    excludeKey,
    storeLevel,
    releasePlaceholders,
  ])

  /**
   * Re-list one directory in place (a watch notice, or the parent of a landed
   * mutation).
   *
   * The re-list is FORCED but not preceded by dropping the level: a watch
   * notice usually lands while the directory is on screen with its rows, and
   * deleting the cached level first replaced every row with a "Loading…"
   * placeholder — the whole folder blinked and rebuilt on each disk change
   * (a build, a formatter, the model's own `bash`). The fresh listing simply
   * overwrites the old one when it arrives; a failed re-list keeps the rows it
   * has and adds the hint line.
   */
  const retryDir = useCallback((dir: string) => {
    loadLevels([dir], { force: true })
  }, [loadLevels])

  /** Re-list a SET of directories in ONE batch (the parked→visible re-arm). */
  const retryDirs = useCallback((dirs: readonly string[]) => {
    if (dirs.length > 0)
      loadLevels([...dirs], { force: true })
  }, [loadLevels])

  /**
   * Settle the tree after one rename/delete landed at `prefix`: drop every
   * cached level at or under the old path, collapse the now-stale expanded
   * directories below it, and reload the immediate parent so the new shape
   * shows without a full refresh tick.
   */
  const pruneTree = useCallback((prefix: string): void => {
    const parent = parentOf(prefix)
    const under = (key: string): boolean => key === prefix || key.startsWith(`${prefix}/`) || key.startsWith(`${prefix}\\`)
    for (const key of Object.keys(dataRef.current)) {
      if (under(key))
        delete dataRef.current[key]
    }
    if (parent !== prefix)
      delete dataRef.current[parent]
    setData({ ...dataRef.current })
    for (const dir of propsRef.current.expanded) {
      if (under(dir))
        propsRef.current.onToggle(dir)
    }
    if (parent !== prefix)
      retryDir(parent)
  }, [retryDir])

  /** Client-side twin of the server's name rule (the server re-validates). */
  const validName = (name: string): boolean =>
    name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\')

  /** Commit the inline rename: trim, no-op guard, then fs.rename + settle. */
  const commitRename = (path: string, raw: string): void => {
    setRenaming(null)
    const name = raw.trim()
    if (cwd === undefined || name === baseName(path) || !validName(name)) {
      if (name !== baseName(path) && !validName(name))
        setActionError(t('renameInvalid'))
      return
    }
    api.fsRename({ sessionId, cwd }, path, name)
      .then((result) => {
        setActionError(null)
        pruneTree(path)
        onPathRenamed?.(path, result.path)
      })
      .catch((error: unknown) => {
        setActionError(error instanceof Error
          ? error.message
          : String(error))
      })
  }

  // The caller's refresh tick invalidates every in-flight response (a slow
  // answer for the old generation can never land on top of the fresh listing)
  // and flags the next load as FORCED: the visible levels are re-listed in one
  // batch, but their current rows stay on screen until the answer arrives.
  // Declared BEFORE the load effect so that effect sees the flag.
  const lastTick = useRef(refreshTick)
  const forceNextLoad = useRef(false)
  useEffect(() => {
    if (lastTick.current === refreshTick)
      return
    lastTick.current = refreshTick
    // A parked tree drops the tick outright: the watcher's re-arm re-lists the
    // whole watched set when the tab comes back, so forcing a load here would
    // only duplicate that batch (and do it off screen).
    if (visibleRef.current === false)
      return
    generationRef.current += 1
    forceNextLoad.current = true
  }, [refreshTick])

  // The exclude patterns are applied HOST-side, so a changed list makes every
  // cached level stale (the old rows include entries the list now removes, and
  // miss entries it no longer hides): wipe the cache and let the load effect
  // below re-list the visible set in one batch. Declared BEFORE it so the wipe
  // lands first; the first pass only records the list.
  const lastExclude = useRef(excludeKey)
  useEffect(() => {
    if (lastExclude.current === excludeKey)
      return
    lastExclude.current = excludeKey
    generationRef.current += 1
    dataRef.current = {}
    setData({})
  }, [excludeKey])

  useEffect(() => {
    // Load the visible set in ONE batch request; already-loaded levels (kept
    // in the cache) are not refetched, so this asks only for what is new — a
    // refresh tick re-lists root + every expanded directory in one POST.
    //
    // A PARKED tree issues nothing: nobody can see the rows, and the watcher's
    // re-arm re-lists the whole watched set once on the way back. Visibility is
    // read through a ref, NOT a dependency — making it one would fire a second
    // batch alongside that re-arm.
    const root = cwd
    if (root === undefined || visibleRef.current === false)
      return
    const force = forceNextLoad.current
    forceNextLoad.current = false
    loadLevels([root, ...expanded], { force })
  }, [cwd, expanded, refreshTick, loadLevels])

  useEffect(() => {
    // A fold chain runs through COLLAPSED singleton directories, so their
    // levels are loaded ahead of any expansion (without them the breadcrumb
    // label would grow one segment at a time as the user clicks). Each arrival
    // can reveal the next link, hence the rescan on every cache update;
    // loadLevels skips what is already loaded, so this settles. The roots are
    // read LIVE through `propsRef`, keeping this effect's dependencies at
    // [cwd, data, loadLevels]: the level cache is the real trigger (an arrival
    // reveals the next link), and an expansion is always accompanied by the
    // visible-set effect above loading (or having loaded) that level. The walk
    // itself stops at the render cap, so a chain the row stopped folding at
    // MAX_COMPACT_DEPTH never keeps pulling deeper levels.
    //
    // A PARKED tree skips the walk too: an in-flight level can land after the
    // tab was hidden, and without this guard the preload would keep pulling
    // the next link off screen. Un-parking re-lists the root (watcher re-arm),
    // and that data change resumes the chain from the frontier.
    if (cwd === undefined || visibleRef.current === false)
      return
    loadLevels(compactLoadTargets(dataRef.current, [cwd, ...propsRef.current.expanded]))
  }, [cwd, data, loadLevels])

  // A torn-down tree must not write the answer of an in-flight batch into a
  // dead component: bumping the generation makes every late response stale.
  useEffect(() => () => { generationRef.current += 1 }, [])

  // Live refresh: the host watches the folders this tree has expanded and
  // names the one that changed, so exactly that level is dropped and
  // re-listed instead of the whole tree. Without it a folder listed once when
  // it was opened stayed stale for the rest of the session. A PARKED tree
  // (the host keeps every visited tab body mounted) closes the socket — and
  // with it the host's `fs.watch` handles — and re-lists the watched levels
  // once (ONE batch) when it comes back.
  useDirectoryWatch({
    sessionId,
    root: cwd,
    dirs: expanded,
    visible: visible !== false,
    onStale: retryDirs,
  })

  // Bring a "Show in folder" reveal into view: the ancestors expand above
  // (revealPaths), but the row may not be scrolled into sight — a reveal on
  // a long tree should surface the highlighted file. Re-runs when the tree
  // data or reveal set changes (the row appears after its level loads).
  // Scrolls ONLY this tree's body: scrollIntoView would scroll every
  // scrollable ancestor, and the clipping panel host
  // ([data-dsh-panel-host]) is still programmatically scrollable — a deep
  // reveal shifted the whole panel, tab bar included, out of the viewport.
  useEffect(() => {
    if (revealed.length === 0 || propsRef.current.hidden === true)
      return
    const body = bodyRef.current
    if (body === null)
      return
    const row = body.querySelector<HTMLElement>('[data-dsh-revealed]')
    if (row === null)
      return
    const bodyTop = body.getBoundingClientRect().top
    const rowRect = row.getBoundingClientRect()
    const target = body.scrollTop + (rowRect.top + rowRect.height / 2) - (bodyTop + body.clientHeight / 2)
    const max = Math.max(body.scrollHeight - body.clientHeight, 0)
    body.scrollTo({
      top: Math.min(Math.max(target, 0), max),
      behavior: 'smooth',
    })
  }, [revealed, data])

  /** Copy `text`; on success flip the row's copied label for a moment. */
  const copyPath = useCallback((text: string, path: string): void => {
    void writeClipboard(text).then((ok) => {
      if (!ok)
        return
      setCopiedPath(path)
      window.setTimeout(() => {
        setCopiedPath(current => current === path
          ? null
          : current)
      }, COPIED_MS)
    })
  }, [])

  // ── Multi-selection ────────────────────────────────────────────────────
  /** The selection's mirror for the stable callbacks (state itself re-renders). */
  const selectedRef = useRef(selected)
  /** Path → whether the row is a directory (the delete callback needs it). */
  const kindRef = useRef(new Map<string, boolean>())
  /** The visible rows in depth-first order: the Shift range's coordinate space. */
  const visibleRowsRef = useRef<{ path: string, isDir: boolean }[]>([])
  /** The expanded set for the stable callbacks. */
  const expandedSetRef = useRef<Set<string>>(new Set())

  const setSelection = useCallback((next: Set<string>): void => {
    selectedRef.current = next
    setSelected(next)
  }, [])

  /** Ctrl/Cmd+click: toggle one row and move the Shift anchor onto it. */
  const toggleSelect = useCallback((path: string, isDir: boolean): void => {
    const next = new Set(selectedRef.current)
    if (next.has(path)) {
      next.delete(path)
    }
    else {
      next.add(path)
      kindRef.current.set(path, isDir)
    }
    anchorRef.current = path
    setSelection(next)
  }, [setSelection])

  /** Shift+click: select the visible range between the anchor and the row. */
  const selectRange = useCallback((path: string, isDir: boolean): void => {
    const rows = visibleRowsRef.current
    const anchor = anchorRef.current
    const from = anchor === null
      ? -1
      : rows.findIndex(row => row.path === anchor)
    const to = rows.findIndex(row => row.path === path)
    // No usable anchor (or a row that scrolled out of the tree): behave like
    // a plain Ctrl click, which also re-seats the anchor.
    if (from === -1 || to === -1) {
      toggleSelect(path, isDir)
      return
    }
    const low = Math.min(from, to)
    const high = Math.max(from, to)
    const next = new Set(selectedRef.current)
    for (let index = low; index <= high; index += 1) {
      const row = rows[index]!
      next.add(row.path)
      kindRef.current.set(row.path, row.isDir)
    }
    // The anchor stays put: a second Shift+click re-ranges from the same start.
    setSelection(next)
  }, [setSelection, toggleSelect])

  const clearSelection = useCallback((): void => {
    if (selectedRef.current.size === 0)
      return
    anchorRef.current = null
    setSelection(new Set())
  }, [setSelection])

  /**
   * Bumped by the swap effect below, and the boundary it marks is shared: the
   * two asynchronous paths this component starts — the batch-delete walk and
   * the archive build — capture their OWN scope, so the requests they issue
   * stay correct across a swap, while everything they SETTLE (pruneTree, the
   * error strip, the selection, the busy flags, the archive job) is state of
   * the project on screen, which may no longer be the one they started in.
   * Work whose generation is stale goes quiet instead.
   */
  const scopeGenRef = useRef(0)

  /**
   * A session/cwd swap REUSES this component: the workbench keeps one mounted
   * instance per tab id, and tab ids restart per session. Every path-shaped
   * piece of state here therefore outlives the project it was picked in — and
   * the selection is the dangerous one, because "delete selected" sends THIS
   * session's scope with the PREVIOUS session's absolute paths, which the host
   * applies verbatim (containment was removed on purpose): it deleted another
   * project's files. The rest is the same leak in harmless clothing — a menu,
   * an inline editor, an armed confirmation aimed at a row that is no longer
   * on screen.
   */
  useEffect(() => {
    // The guarded clear spares a swap with nothing selected a re-render of the
    // whole tree. It returns early when the selection is already empty, so the
    // anchor is dropped here as well: deselecting the last row leaves an empty
    // selection still holding one.
    clearSelection()
    anchorRef.current = null
    kindRef.current.clear()
    setRowMenu(null)
    menuAnchorRef.current = null
    setApps(null)
    setCopiedPath(null)
    setRenaming(null)
    setNewFolder(null)
    // The ref is synced during render, so it still holds the previous session's
    // editor until the next one — long enough for a blur in this tick to mkdir
    // that dir under the new scope.
    newFolderRef.current = null
    setConfirmDelete(null)
    setConfirmDeleteSelected(null)
    // A batch walk of the PREVIOUS session may still be in flight: its flag
    // must not lock the new session's bar, and the bump below retires the
    // state it would otherwise settle here.
    setDeletingSelected(false)
    scopeGenRef.current += 1
    setActionError(null)
    setLoadError(null)
    pendingUploadDir.current = undefined
    resetDrop()
  }, [
    sessionId,
    cwd,
    resetDrop,
    clearSelection,
  ])

  const copySelectedPaths = useCallback((): void => {
    void writeClipboard([...selectedRef.current].join('\n'))
  }, [])

  /**
   * Run the confirmed single-row delete: fs.remove + settle + close tabs.
   *
   * The confirmation carries the scope it was armed under, and the request is
   * refused when that is no longer the scope on screen. Relying on the swap
   * effect alone is not enough: a click that lands before React flushes that
   * passive effect sends the NEW session's scope with the OLD project's
   * absolute path, which the host applies verbatim — it deleted another
   * project's file.
   * @param target - The row awaiting deletion, plus its armed scope.
   */
  const performDelete = (target: { path: string, isDir: boolean, scope: FsScope }): void => {
    if (!sameScope(target.scope, scopeOf(propsRef.current)))
      return
    const generation = scopeGenRef.current
    api.fsRemove(target.scope, target.path)
      .then(() => {
        // A swap mid-flight retires the settle: it is state of the project on
        // screen, which is no longer the one this request ran in.
        if (generation !== scopeGenRef.current)
          return
        setActionError(null)
        pruneTree(target.path)
        onPathDeleted?.(target.path, target.isDir)
        anchorRef.current = null
        setSelection(new Set())
      })
      .catch((error: unknown) => {
        if (generation !== scopeGenRef.current)
          return
        setActionError(error instanceof Error
          ? error.message
          : String(error))
      })
  }

  // ── Stable row actions ─────────────────────────────────────────────────
  const handleActivate = useCallback((event: ActivateModifiers, path: string, isDir: boolean, chain?: readonly FsEntry[]): void => {
    if (event.ctrlKey || event.metaKey) {
      toggleSelect(path, isDir)
      return
    }
    if (event.shiftKey) {
      selectRange(path, isDir)
      return
    }
    // Plain click: the original semantics, plus dropping any selection.
    clearSelection()
    if (!isDir) {
      propsRef.current.onOpenFile(path)
      return
    }
    // A folded row toggles the WHOLE chain: expanding every link is what makes
    // the tail's children render, and collapsing every link is the only way to
    // close a chain an earlier expansion (before the fold formed) left open.
    const links = chain !== undefined && chain.length > 0
      ? chain.map(link => link.path)
      : [path]
    const open = links.some(link => expandedSetRef.current.has(link))
    for (const link of links) {
      if (expandedSetRef.current.has(link) === open)
        propsRef.current.onToggle(link)
    }
  }, [clearSelection, selectRange, toggleSelect])

  /**
   * The ONE place that decides what "the row menu is open" means: a path, a
   * kind and a point. Right-click and long-press both come through here, so
   * the two entry points can never drift apart.
   */
  const openRowMenuAt = useCallback((path: string, isDir: boolean, x: number, y: number, anchor?: HTMLElement | null): void => {
    // VSCode semantics: right-clicking outside the selection collapses it
    // onto the row; right-clicking INSIDE it keeps the whole batch.
    if (!selectedRef.current.has(path)) {
      anchorRef.current = path
      kindRef.current.set(path, isDir)
      setSelection(new Set([path]))
    }
    menuAnchorRef.current = anchor ?? null
    // NOTE: the previous menu's app answer is deliberately KEPT — the render
    // only trusts it for the matching path, and dropping it here would cost an
    // extra render (and, on a reopen, a disabled "Loading…" frame).
    setRowMenu({ path, isDir, x, y })
  }, [setSelection])

  const handleContextMenu = useCallback((event: MouseEvent<HTMLElement>, path: string, isDir: boolean): void => {
    event.preventDefault()
    event.stopPropagation()
    openRowMenuAt(path, isDir, event.clientX, event.clientY, event.currentTarget)
  }, [openRowMenuAt])

  useEffect(() => {
    if (contextMenuRef === undefined)
      return
    contextMenuRef.current = handleContextMenu
    return () => {
      if (contextMenuRef.current === handleContextMenu)
        contextMenuRef.current = null
    }
  }, [contextMenuRef, handleContextMenu])

  /* ── Touch fallback: a held finger opens that same menu ──────────────────
   * A phone has no right-click, so the row menu (Copy path / Reference /
   * Download …) is otherwise unreachable on iOS Safari. React's onTouch*
   * handlers fire for touch and pen only — a mouse never reaches any line
   * below — and none of them calls preventDefault, so the tree still scrolls.
   */
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const longPressClickTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The point the watched press began at (undefined = no press watched). */
  const longPressPointRef = useRef<{ x: number, y: number } | undefined>(undefined)
  /** A press that fired swallows the click that follows it. */
  const longPressClickRef = useRef(false)

  const clearLongPress = useCallback((): void => {
    if (longPressTimerRef.current !== undefined) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = undefined
    }
    longPressPointRef.current = undefined
  }, [])

  // Unmount: the tree is remounted on every session / tab switch, so no press
  // timer may outlive the rows it was armed for.
  useEffect(() => () => {
    clearLongPress()
    if (longPressClickTimerRef.current !== undefined) {
      clearTimeout(longPressClickTimerRef.current)
      longPressClickTimerRef.current = undefined
    }
  }, [clearLongPress])

  const handleRowTouchStart = useCallback((event: TouchEvent<HTMLDivElement>, path: string, isDir: boolean): void => {
    // Deliberately NO preventDefault: it would break the list's touch scrolling.
    clearLongPress()
    if (longPressClickTimerRef.current !== undefined) {
      clearTimeout(longPressClickTimerRef.current)
      longPressClickTimerRef.current = undefined
    }
    longPressClickRef.current = false
    // A second finger or an already-open menu means this gesture is not a
    // plain press on one row: do not arm the timer at all.
    if (event.touches.length !== 1)
      return
    if (rowMenuRef.current !== null)
      return
    const touch = event.touches[0]
    if (touch === undefined)
      return
    longPressPointRef.current = { x: touch.clientX, y: touch.clientY }
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = undefined
      const point = longPressPointRef.current
      longPressPointRef.current = undefined
      if (point === undefined)
        return
      // Something else opened a menu while this press was building.
      if (rowMenuRef.current !== null)
        return
      longPressClickRef.current = true
      longPressClickTimerRef.current = setTimeout(() => {
        longPressClickTimerRef.current = undefined
        longPressClickRef.current = false
      }, LONG_PRESS_CLICK_MS)
      openRowMenuAt(path, isDir, point.x, point.y)
    }, LONG_PRESS_MS)
  }, [clearLongPress, openRowMenuAt])

  const handleRowTouchMove = useCallback((event: TouchEvent<HTMLDivElement>): void => {
    const start = longPressPointRef.current
    if (start === undefined)
      return
    const touch = event.touches[0]
    if (touch === undefined) {
      clearLongPress()
      return
    }
    // A finger sliding past the slop is a scroll (or a drag), not a press.
    if (Math.abs(touch.clientX - start.x) > LONG_PRESS_SLOP_PX || Math.abs(touch.clientY - start.y) > LONG_PRESS_SLOP_PX)
      clearLongPress()
  }, [clearLongPress])

  const handleRowTouchEnd = useCallback((): void => {
    clearLongPress()
  }, [clearLongPress])

  const takeLongPressClick = useCallback((): boolean => {
    if (longPressClickRef.current !== true)
      return false
    longPressClickRef.current = false
    return true
  }, [])

  const handleReference = useCallback((path: string, isDir: boolean): void => {
    propsRef.current.onReferenceFile(path, isDir)
  }, [])

  /**
   * Run one external file action. The registry is read LIVE rather than off
   * the rendered list: a plugin can register between the menu opening and the
   * click, and a disposed one must not run its stale closure.
   *
   * The failure policy is the strip's: a throw or a rejection lands as
   * `error.message`, a resolution reports nothing (the owner shows its own
   * outcome). Runs are guarded per (id, path), so a double press while the
   * first is still in flight cannot fire the work twice.
   */
  const handleFileAction = useCallback((id: string, path: string, isDir: boolean): void => {
    const current = propsRef.current
    const action = current.service?.getFileActions().find(candidate => candidate.id === id)
    if (action === undefined)
      return
    const key = `${id}\u0000${path}`
    if (runningFileActionsRef.current.has(key))
      return
    runningFileActionsRef.current.add(key)
    setActionError(null)
    const fail = (message: string): void => { setActionError(message) }
    try {
      const pending = action.run({
        path,
        root: current.cwd,
        sessionId: current.sessionId,
        isDir,
        fail,
      })
      void Promise.resolve(pending)
        .catch((error: unknown) => {
          fail(error instanceof Error
            ? error.message
            : String(error))
        })
        .finally(() => { runningFileActionsRef.current.delete(key) })
    }
    catch (error) {
      runningFileActionsRef.current.delete(key)
      fail(error instanceof Error
        ? error.message
        : String(error))
    }
  }, [])

  const actions = useMemo<RowActions>(() => ({
    activate: handleActivate,
    contextMenu: handleContextMenu,
    touchStart: handleRowTouchStart,
    touchMove: handleRowTouchMove,
    touchEnd: handleRowTouchEnd,
    takeLongPressClick,
    reference: handleReference,
    fileAction: handleFileAction,
    dragOver: handleRowDragOver,
    drop: handleDrop,
  }), [
    handleActivate,
    handleContextMenu,
    handleRowTouchStart,
    handleRowTouchMove,
    handleRowTouchEnd,
    takeLongPressClick,
    handleReference,
    handleFileAction,
    handleRowDragOver,
    handleDrop,
  ])

  // ── New folder ─────────────────────────────────────────────────────────
  const newFolderRef = useRef(newFolder)
  newFolderRef.current = newFolder

  /** Open the inline editor at the TOP of `dir`'s level (expanding it first). */
  const startNewFolder = (dir: string): void => {
    const live = propsRef.current
    if (live.cwd !== undefined && dir !== live.cwd && !expandedSetRef.current.has(dir))
      live.onToggle(dir)
    setNewFile(null)
    setNewFolder({ dir, value: '' })
  }

  /**
   * Commit the inline new-folder name: Enter, blur, or the editor's own
   * cancel path. The ref guard makes the commit idempotent — a blur that
   * lands after Enter must not fire a second mkdir.
   */
  const commitNewFolder = (dir: string, raw: string): void => {
    if (newFolderRef.current === null)
      return
    newFolderRef.current = null
    setNewFolder(null)
    const name = raw.trim()
    const live = propsRef.current
    if (live.cwd === undefined)
      return
    if (!validName(name)) {
      setActionError(t('newFolderInvalid'))
      return
    }
    api.fsMkdir({ sessionId: live.sessionId, cwd: live.cwd }, dir, name)
      .then(() => {
        setActionError(null)
        if (dir !== live.cwd && !expandedSetRef.current.has(dir))
          live.onToggle(dir)
        retryDir(dir)
      })
      .catch((error: unknown) => {
        setActionError(error instanceof Error
          ? error.message
          : String(error))
      })
  }

  const cancelNewFolder = (): void => {
    newFolderRef.current = null
    setNewFolder(null)
  }

  // ── New file ───────────────────────────────────────────────────────────
  const newFileRef = useRef(newFile)
  newFileRef.current = newFile

  /** Open the inline editor at the TOP of `dir`'s level (expanding it first). */
  const startNewFile = (dir: string): void => {
    const live = propsRef.current
    if (live.cwd !== undefined && dir !== live.cwd && !expandedSetRef.current.has(dir))
      live.onToggle(dir)
    setNewFolder(null)
    setNewFile({ dir, value: '' })
  }

  /**
   * Commit the inline new-file name: Enter, blur, or the editor's own cancel
   * path. The ref guard makes the commit idempotent — a blur that lands after
   * Enter must not fire a second create. Creates an EMPTY file through
   * `fs.createFile` (the server refuses a taken destination without truncating
   * it); a name the level already lists is refused here first, so the two
   * obvious mistakes never cost a round trip.
   */
  const commitNewFile = (dir: string, raw: string): void => {
    if (newFileRef.current === null)
      return
    newFileRef.current = null
    setNewFile(null)
    const name = raw.trim()
    const live = propsRef.current
    if (live.cwd === undefined)
      return
    if (!validName(name)) {
      setActionError(t('newFileInvalid'))
      return
    }
    if (nameTaken(dataRef.current[dir]?.entries, name)) {
      setActionError(t('newFileExists'))
      return
    }
    api.fsCreateFile({ sessionId: live.sessionId, cwd: live.cwd }, dir, name)
      .then(() => {
        setActionError(null)
        if (dir !== live.cwd && !expandedSetRef.current.has(dir))
          live.onToggle(dir)
        retryDir(dir)
      })
      .catch((error: unknown) => {
        setActionError(error instanceof Error
          ? error.message
          : String(error))
      })
  }

  const cancelNewFile = (): void => {
    newFileRef.current = null
    setNewFile(null)
  }

  // ── Batch delete ───────────────────────────────────────────────────────
  /**
   * Delete every selected row, ONE AT A TIME (the host refuses nothing here,
   * but a partial batch must be debuggable). The first failure stops the walk
   * and lands in the error strip; already-removed rows settle as they go.
   */
  const performBatchDelete = (armed: FsScope): void => {
    const live = propsRef.current
    if (live.cwd === undefined || deletingSelected)
      return
    // The selection was built in the scope the confirmation was armed under,
    // and the first fs.remove below is issued straight from the click handler —
    // so this call-site check, not the passive swap effect, is what keeps the
    // batch from pairing this session's scope with the previous session's
    // paths (see {@link sameScope}).
    if (!sameScope(armed, scopeOf(live))) {
      setConfirmDeleteSelected(null)
      return
    }
    const paths = [...selectedRef.current]
    setConfirmDeleteSelected(null)
    if (paths.length === 0)
      return
    const generation = scopeGenRef.current
    setDeletingSelected(true)
    void (async () => {
      const removed: string[] = []
      for (const path of paths) {
        try {
          await api.fsRemove(armed, path)
        }
        catch (error: unknown) {
          if (generation !== scopeGenRef.current)
            return
          setActionError(error instanceof Error
            ? error.message
            : String(error))
          // Keep the rows that were NOT removed selected, so a retry is one click.
          const next = new Set(selectedRef.current)
          for (const done of removed) next.delete(done)
          setSelection(next)
          setDeletingSelected(false)
          return
        }
        // Stale walk: the swap already released the busy flag.
        if (generation !== scopeGenRef.current)
          return
        setActionError(null)
        pruneTree(path)
        live.onPathDeleted?.(path, kindRef.current.get(path) ?? false)
        removed.push(path)
      }
      if (generation !== scopeGenRef.current)
        return
      setDeletingSelected(false)
      clearSelection()
    })()
  }

  // ── Open in app ────────────────────────────────────────────────────────
  /** Report one failed hand-off (open / reveal / app listing) in the strip. */
  const reportOpenFailure = useCallback((path: string): void => {
    setActionError(t('openInAppFailed', { path }))
  }, [])

  /**
   * Whether the host can hand paths to a native desktop — probed ONCE per
   * handle, on mount. The adapter starts in its `null` (unprobed) state, and
   * only the probe publishes the answer, so the menu reads this state instead
   * of the tri-state getter: reading `available()` alone left the whole
   * section permanently invisible (nothing ever probed).
   */
  const [appReady, setAppReady] = useState(() => openInApp?.available() === true)

  useEffect(() => {
    if (openInApp === undefined) {
      setAppReady(false)
      return
    }
    // An answer the handle already carries is authoritative; only the
    // unprobed (`null`) state needs the probe.
    const known = openInApp.available()
    if (known !== null) {
      setAppReady(known)
      return
    }
    let cancelled = false
    void openInApp.probe().then((ok) => {
      if (!cancelled)
        setAppReady(ok)
    }).catch(() => {
      if (!cancelled)
        setAppReady(false)
    })
    return () => { cancelled = true }
  }, [openInApp])

  /**
   * The host's application list, CACHED per path (the successful answers only;
   * a failed listing is retried on the next open). The list is a property of
   * the machine + the path, so reopening the same row's menu is instant: no
   * request, no disabled "Loading…" frame. A newly installed application shows
   * up on the next tree mount — the alternative (re-probing per open) is the
   * churn the menu was reported for. The cache is bounded (LRU): the host
   * keeps every visited tab body mounted, so an unbounded per-tree map of
   * paths would live for the life of the page.
   */
  const appsCacheRef = useRef(new Map<string, readonly OpenInAppEntry[]>())
  useEffect(() => {
    if (rowMenu === null || openInApp === undefined || !appReady)
      return
    const { path, isDir } = rowMenu
    const key = `${isDir ? 'd' : 'f'}\u0000${path}`
    const cached = appsCacheRef.current.get(key)
    if (cached !== undefined) {
      // Already answered for this path: publish it without a null frame (the
      // submenu never flashes its disabled "Loading…" row on a reopen).
      // Re-inserted so the LRU below evicts the least recently opened path.
      appsCacheRef.current.delete(key)
      appsCacheRef.current.set(key, cached)
      setApps({ path, entries: cached })
      return
    }
    let cancelled = false
    // The handler listing is verified through the same desktop path check as
    // open/reveal, so it takes the same session-absolute, canonical path.
    const listing = isDir
      ? openInApp.directoryApps()
      : api.fsRealpath({ sessionId: propsRef.current.sessionId }, resolveSidebarPath(propsRef.current.cwd, path))
          .then(real => openInApp.fileApps(real))
    void listing.then((entries) => {
      if (cancelled)
        return
      if (entries !== null) {
        appsCacheRef.current.set(key, entries)
        if (appsCacheRef.current.size > APPS_CACHE_MAX) {
          for (const oldest of appsCacheRef.current.keys()) {
            appsCacheRef.current.delete(oldest)
            break
          }
        }
      }
      setApps({ path, entries })
      if (entries === null)
        reportOpenFailure(path)
    }).catch(() => {
      if (cancelled)
        return
      setApps({ path, entries: null })
      reportOpenFailure(path)
    })
    return () => { cancelled = true }
  }, [
    rowMenu,
    openInApp,
    appReady,
    reportOpenFailure,
  ])

  const openWithApp = useCallback((path: string, application?: string): void => {
    const handle = propsRef.current.openInApp
    if (handle === undefined)
      return
    // The row carries a session-relative path, and the Host resolves whatever
    // it is given against ITS OWN cwd — so make it absolute here, then take the
    // Host's canonical spelling so a junction/symlink segment still verifies.
    void api.fsRealpath({ sessionId: propsRef.current.sessionId }, resolveSidebarPath(propsRef.current.cwd, path))
      .then(real => (application === undefined
        ? handle.open(real)
        : handle.open(real, application)))
      .then((ok) => {
        if (!ok)
          reportOpenFailure(path)
      })
      .catch(() => { reportOpenFailure(path) })
  }, [reportOpenFailure])

  const revealPath = useCallback((path: string): void => {
    const handle = propsRef.current.openInApp
    if (handle === undefined)
      return
    void api.fsRealpath({ sessionId: propsRef.current.sessionId }, resolveSidebarPath(propsRef.current.cwd, path))
      .then(real => handle.reveal(real))
      .then((ok) => {
        if (!ok)
          reportOpenFailure(path)
      })
      .catch(() => { reportOpenFailure(path) })
  }, [reportOpenFailure])

  /**
   * The menu label of one plugin open target: a locale key for the built-ins,
   *  the user's own name for custom editors, plus the SSH hint in remote mode.
   */
  const openWithLabelOf = (target: OpenWithTarget): string => {
    const name = target.nameKey !== undefined
      ? t(target.nameKey)
      : target.name
    return openWithSsh === true && !target.localOnly
      ? `${name}${t('openWithSshSuffix')}`
      : name
  }

  /**
   * The plugin's own open-with targets as SUBMENU rows: one row per target with
   * its brand mark, the SSH hint in remote mode, and the pin hot zone (main's
   * interaction). The built-in `explorer` target is dropped while the host is
   * ready — the host's own reveal row replaces it, and two identical "File
   * Manager" rows would be noise; without the host the target stays, so reveal
   * is never lost.
   *
   * Visibility (the user's "有本机检测到的关联应用时就不显示固定的 openwith
   * 项目"): when the host reports applications for THIS path, the plugin rows
   * only appear if the caller turned `openWithShowPluginTargets` on (the
   * `openWithPluginTargets` setting). An unavailable host, or an empty/failed
   * listing, keeps them — that is what makes a remote (SSH) session usable.
   */
  const pluginTargetRows = (hostHasApps: boolean): MenuItem[] => {
    if (openWithTargets === undefined || onOpenWith === undefined)
      return []
    if (hostHasApps && openWithShowPluginTargets !== true)
      return []
    const targets = appReady
      ? openWithTargets.filter(target => target.id !== 'explorer')
      : openWithTargets
    const pinnedIds = openWithPinned ?? []
    /**
     * Brand marks for the built-ins (monochrome silhouettes, currentColor);
     *  reveal gets the folder glyph, custom editors a generic code mark.
     *  The compact menu's icon slot is 14px, so every mark renders at 14.
     */
    const itemIcon = (target: OpenWithTarget): ReactNode => {
      if (target.kind === 'reveal')
        return <VscFolderOpened size={14} />
      if (target.id === 'vscode')
        return <IconVscode16 size={14} />
      if (target.id === 'cursor')
        return <SiCursor size={14} />
      if (target.id === 'zed')
        return <SiZedindustries size={14} />
      return <IconCodeOutlineRegular size={14} />
    }
    return targets.map<MenuItem>((target) => {
      const pinnedNow = pinnedIds.includes(target.id)
      return {
        id: `open-with:${target.id}`,
        label: (
          <span className={css.openWithLabel}>
            <span className={css.openWithName}>{openWithLabelOf(target)}</span>
            {/* The pushpin: a PLAIN span, deliberately not a control. The
                Menu renders the row itself as `<button role="menuitem">`, so a
                nested button/imitation-button would be invalid markup — and
                anything with `tabIndex` inside it is unreachable by keyboard
                anyway (the row button swallows focus). It is therefore an
                honest MOUSE hot zone: hovering the row reveals it, clicking it
                pins/unpins without selecting the row (stopPropagation), and it
                keeps a `title` so the affordance is still nameable on hover.
                Keyboard/AT users have a real, reachable path to the same list:
                the plugin settings panel's pinned-targets editor
                (OpenWithSettings). Do not re-add role/tabIndex here without
                also making the row itself non-interactive. */}
            <span
              className={clsx(css.openWithPin, pinnedNow && css.openWithPinActive)}
              title={pinnedNow
                ? t('unpinOpenWith')
                : t('pinOpenWith')}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onToggleOpenWithPin?.(target.id)
              }}
            >
              {pinnedNow
                ? <VscPinned size={12} />
                : <VscPin size={12} />}
            </span>
          </span>
        ),
        icon: itemIcon(target),
      }
    })
  }

  /** The host's application list for one path (undefined while it is unknown). */
  const hostEntries = (target: { path: string, isDir: boolean }): readonly OpenInAppEntry[] | null | undefined =>
    apps !== null && apps.path === target.path
      ? apps.entries
      : undefined

  /**
   * The submenu behind the "打开方式" row — this menu's ONE place for "open with
   * something else": the host's detected applications (the default handler is
   * hoisted to level 1 for files), then, per the visibility rule above, the
   * plugin's own fixed targets. A pending listing shows one disabled line; an
   * empty/failed listing the disabled `openInAppEmpty` line.
   *
   * Title: the frozen shape asked for a `t('openInApp')` label, but that key no
   * longer exists in the dictionaries (it was removed together with the
   * standalone section it used to head), and `openWithMenu` is the one
   * available synonym ("在应用中打开" / "Open with") — of the two near-duplicate
   * labels the task allowed keeping one, so this is it.
   */
  const openWithSubmenu = (target: { path: string, isDir: boolean }): MenuItem => {
    const entries = hostEntries(target)
    const hostHasApps = entries !== undefined && entries !== null && entries.length > 0
    const rows: MenuItem[] = []
    if (appReady) {
      if (entries === undefined) {
        rows.push({
          id: 'open-in-app-loading',
          label: t('loading'),
          disabled: true,
        })
      }
      else if (entries === null || entries.length === 0) {
        rows.push({
          id: 'open-in-app-empty',
          label: t('openInAppEmpty'),
          disabled: true,
        })
      }
      else {
        for (const entry of entries) {
          // The default handler is the level-1 row for files; directories have
          // no default concept, so every catalogue app stays here.
          if (!target.isDir && entry.isDefault)
            continue
          rows.push({ id: `open-in-app:${entry.id}`, label: entry.name, icon: <AppGlyph entry={entry} /> })
        }
      }
    }
    // The primitive submenu takes MenuItem rows only (no separators), so the
    // host and plugin groups are told apart by their icons.
    rows.push(...pluginTargetRows(hostHasApps))
    return {
      id: 'open-with-menu',
      // The primitive MenuRow paints the trailing chevron for every row with
      // `aria-haspopup="menu"` (0.3.0-rc.1: MenuRow.tsx), so the label stays
      // plain — painting our own arrow here renders it twice.
      label: t('openWithMenu'),
      icon: <VscLinkExternal size={14} />,
      submenu: rows,
    }
  }

  /**
   * The level-1 "default open" row for a file: the host's default handler, one
   * click away without opening a submenu. Absent while the listing is unknown,
   * when the host has no default, or for directories (no default concept).
   */
  const defaultAppRow = (target: { path: string, isDir: boolean }): MenuEntry | null => {
    if (!appReady || target.isDir)
      return null
    const entries = hostEntries(target)
    const fallback = entries?.find(entry => entry.isDefault)
    if (fallback === undefined)
      return null
    return {
      id: 'open-in-app:default',
      label: t('openInAppDefault'),
      icon: <AppGlyph entry={fallback} />,
    }
  }

  /**
   * The "打开方式" group of the ONE row menu: the host default, the submenu and
   *  (host permitting) reveal. Empty when neither half can offer anything.
   */
  const openWithSection = (target: { path: string, isDir: boolean }): MenuEntry[] => {
    const fallback = defaultAppRow(target)
    const entries = hostEntries(target)
    const hostHasApps = entries !== undefined && entries !== null && entries.length > 0
    const submenu = appReady || pluginTargetRows(hostHasApps).length > 0
      ? openWithSubmenu(target)
      : null
    if (fallback === null && submenu === null)
      return []
    const rows: MenuEntry[] = []
    if (fallback !== null)
      rows.push(fallback)
    if (submenu !== null)
      rows.push(submenu)
    if (appReady) {
      rows.push(
        { id: 'open-in-app-sep', type: 'separator' },
        {
          id: 'reveal-in-file-manager',
          label: t('revealInFileManager'),
          icon: <IconFolderOpenRegular size={14} />,
        },
      )
    }
    return rows
  }

  /**
   * The selection's ZIP row: two or more selected rows archive together, and a
   * LONE directory archives its own subtree. A lone FILE is skipped — it would
   * only duplicate the plain download row.
   */
  /**
   * External file actions as menu entries (feature `fileActions`), preceded by
   * a separator when any apply. The tree renders them after its open/download
   * rows and before the copy/mutation block it owns.
   */
  const fileActionEntries = (target: { path: string, isDir: boolean }): MenuEntry[] => {
    const applicable = applicableFileActions(
      propsRef.current.service?.getFileActions() ?? [],
      {
        path: target.path,
        root: propsRef.current.cwd,
        sessionId: propsRef.current.sessionId,
        isDir: target.isDir,
      },
      { hoverOnly: false },
    )
    if (applicable.length === 0)
      return []
    return [
      { id: 'file-action-sep', type: 'separator' } as MenuEntry,
      ...applicable.map((action): MenuItem => ({
        id: `file-action:${action.id}`,
        label: actionLabelOf(action),
        ...(action.icon === undefined
          ? {}
          : {
              icon: actionIconOf(action, 14),
            }),
      })),
    ]
  }

  const zipEntries = (target: { path: string, isDir: boolean }): MenuEntry[] => {
    const count = selected.size
    if (count >= 2) {
      return [
        {
          id: 'archive-selection',
          label: t('zipDownloadCount', { count }),
          icon: <IconArchiveOutlineRegular size={14} />,
        },
      ]
    }
    if (count === 1 && target.isDir) {
      return [
        {
          id: 'archive-selection',
          label: t('zipDownload'),
          icon: <IconArchiveOutlineRegular size={14} />,
        },
      ]
    }
    return []
  }

  /** Download a file through the host route (raw bytes, binary-safe). */
  const downloadFile = (path: string): void => {
    downloadOrShareFile(downloadUrl({ sessionId, cwd }, path))
  }

  /**
   * Zip the selection through the host's ASYNC archive route:
   *
   *   archiveBuild(scope, paths, stem) → { id, name }
   *   → poll archiveStatus(id) every 250ms (self-scheduling: one request in
   *     flight) while the system's zip/tar packs into a temp file; the strip
   *     shows a plain "packing" line, because a child process reports no
   *     per-entry progress
   *   → state 'ready' → a plain `<a download>` on the route URL, which the
   *     browser streams to disk (see saveArchive for why it is not a blob)
   *   → any failure (tool missing / build / status) → `zipFailed` in the strip.
   *
   * `archiveBusyRef` keeps a repeated pick from starting a second job — the
   * visible packing line is the feedback.
   */
  const [archiveBusy, setArchiveBusy] = useState(false)
  const archiveBusyRef = useRef(false)
  /** The job being polled (state so the poller starts/stops with it). */
  const [archiveJobId, setArchiveJobId] = useState<string | null>(null)
  const archiveJobRef = useRef<{ id: string, name: string } | null>(null)
  /**
   * Whether the CURRENT job's `ready` status was already handed to the
   *  download. The download route CONSUMES the task, so a second hand-off
   *  would either fetch a deleted id (404 → a bogus `zipFailed` strip next to
   *  a file that did land) or click the anchor twice.
   */
  const archiveHandedOffRef = useRef(false)

  /** End the job: drop the progress line and release the guard. */
  const settleArchive = useCallback((): void => {
    archiveBusyRef.current = false
    archiveJobRef.current = null
    archiveHandedOffRef.current = false
    setArchiveJobId(null)
    setArchiveBusy(false)
  }, [])

  // A session/cwd swap abandons the archive job with it — the progress strip
  // belongs to the project that started the zip, and a leftover `archiveJobId`
  // would keep the poller running in the new one, whose failures land as
  // `zipFailed` there. A build still starting up is retired by the swap effect
  // above (scopeGenRef), so it cannot pump its job back in after this.
  useEffect(() => {
    settleArchive()
  }, [sessionId, cwd, settleArchive])

  const failArchive = useCallback((message: string): void => {
    setActionError(t('zipFailed', { message }))
    settleArchive()
  }, [settleArchive])

  /**
   * Save the finished archive through a plain anchor on the route URL.
   *
   * Deliberately NOT `fetch → blob → objectURL` any more, which is what the
   * flow used to do: a Blob holds the whole archive in the TAB's memory, so a
   * multi-gigabyte selection would kill the page — the very thing the host
   * side was just changed to stop doing. A plain anchor hands the URL to the
   * browser's download machinery, which streams it to disk.
   *
   * The cost, stated plainly: the route's JSON error envelope can no longer be
   * inspected, so a failure at this point saves a JSON body under the archive's
   * name. Everything that realistically fails — no tool installed, an
   * unreadable selection, a tool that exited non-zero — is caught by the
   * `archive.status` poll BEFORE this runs, so what is left is an
   * already-consumed or expired task between the poll and the click.
   */
  const saveArchive = useCallback((id: string, name: string): void => {
    setActionError(null)
    const anchor = document.createElement('a')
    anchor.href = archiveDownloadUrl({ sessionId, cwd }, id)
    anchor.download = name
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    settleArchive()
  }, [cwd, sessionId, settleArchive])

  /**
   * The poller's callbacks, read through a ref so the polling TASK stays
   *  identity-stable (a churned task restarts the loop every render).
   */
  const archiveHandlersRef = useRef({ fail: failArchive, save: saveArchive })
  archiveHandlersRef.current = { fail: failArchive, save: saveArchive }

  usePolling(archiveJobId !== null, useCallback(async (signal: AbortSignal): Promise<void> => {
    const job = archiveJobRef.current
    if (job === null)
      return
    // The poller swallows a rejected task (it must keep the loop alive), so
    // every failure is caught HERE and turned into the strip's `zipFailed`.
    try {
      const status = await archiveStatus({ sessionId, cwd }, job.id)
      // The transport may deliver a response after teardown; the signal is the
      // only reliable staleness guard (the route call takes no signal).
      if (signal.aborted)
        return
      if (status.state === 'error') {
        archiveHandlersRef.current.fail(status.error ?? `HTTP ${status.state}`)
        return
      }
      if (status.state === 'ready') {
        // Hand the job over exactly ONCE, and stop polling BEFORE the download
        // starts: the GET releases the task, so the next tick would see 404 and
        // paint `zipFailed` over a download that actually succeeded (or, while
        // the first GET is still in flight, start a second one).
        if (archiveHandedOffRef.current)
          return
        archiveHandedOffRef.current = true
        setArchiveJobId(null)
        archiveHandlersRef.current.save(job.id, job.name)
      }
    }
    catch (error: unknown) {
      if (signal.aborted)
        return
      archiveHandlersRef.current.fail(error instanceof Error
        ? error.message
        : String(error))
    }
  }, [cwd, sessionId]), { intervalMs: 250, mode: 'self-scheduling', immediate: true })

  const downloadArchive = (paths: readonly string[]): void => {
    if (archiveBusyRef.current)
      return
    // The client names a STEM, not a file name: the host picks the extension
    // from the tool it actually has (a host with only `tar` produces a real
    // .tar.gz), and returns the final name with the build id.
    const stem = paths.length === 1
      ? baseName(paths[0]!)
      : 'archive'
    const generation = scopeGenRef.current
    archiveBusyRef.current = true
    archiveHandedOffRef.current = false
    setArchiveBusy(true)
    void archiveBuild({ sessionId, cwd }, paths, stem)
      .then(({ id, name }) => {
        if (generation !== scopeGenRef.current)
          return
        setActionError(null)
        archiveJobRef.current = { id, name }
        setArchiveJobId(id)
      })
      .catch((error: unknown) => {
        if (generation !== scopeGenRef.current)
          return
        // `unavailable` is its own sentence: "this machine has neither zip nor
        // tar" is something the user can act on, and the host's English wire
        // message is not the place to say it.
        if (error instanceof SidebarApiError && error.code === 'unavailable') {
          failArchive(t('archiveToolMissing'))
          return
        }
        failArchive(error instanceof Error
          ? error.message
          : String(error))
      })
  }

  const root = cwd

  // Membership is tested per rendered row (deep trees run this thousands of
  // times per render): includes() made every row O(expanded), the whole tree
  // O(rows × expanded). One Set per render keeps it O(1) per row.
  const expandedSet = useMemo(() => new Set(expanded), [expanded])
  const revealedSet = useMemo(() => new Set(revealed), [revealed])
  expandedSetRef.current = expandedSet

  /**
   * The tree's shared git status (the changes page reads the same snapshot);
   *  a parked tab unsubscribes from the poll.
   */
  const gitStatus = useGitStatus({ sessionId, cwd }, { visible: visible !== false })

  /**
   * Fold chains (VSCode "compact folders"): resolved ONCE per level-cache
   * revision and REUSED while it stands. {@link DirRow} is memoized on prop
   * identity, so handing it a freshly built array on every render would
   * re-render every directory row for a selection, a hover or a copy flash —
   * exactly what the row memoization exists to prevent.
   */
  const chainFor = useMemo(() => {
    const cache = new Map<string, readonly FsEntry[]>()
    return (entry: FsEntry): readonly FsEntry[] => {
      const cached = cache.get(entry.path)
      if (cached !== undefined)
        return cached
      const chain: readonly FsEntry[] = entry.compact === true
        ? compactChain(entry, path => data[path])
        : [entry]
      cache.set(entry.path, chain)
      return chain
    }
  }, [data])

  /**
   * One level's rows in the caller's chosen order, resolved ONCE per
   * level-cache revision and reused by both walkers below: `renderLevel` draws
   * them and {@link visibleRows} ranges over them, so re-sorting per render
   * would both repeat the comparison and hand the memoized rows a fresh array.
   * `sortEntries` copies (the level cache keeps the host's own order and is
   * never reordered in place).
   */
  const entriesFor = useMemo(() => {
    const cache = new Map<string, readonly FsEntry[]>()
    return (dir: string): readonly FsEntry[] => {
      const cached = cache.get(dir)
      if (cached !== undefined)
        return cached
      const sorted = sortEntries(data[dir]?.entries ?? [], sort)
      cache.set(dir, sorted)
      return sorted
    }
  }, [data, sort])

  // The Shift range walks the rows the user can actually see: the level's
  // rows in the SAME order `renderLevel` draws them (the sort choice), then
  // depth-first, expanded state decides. Recomputed with the level cache,
  // never rendered.
  const { rows: visibleRows, parentChains } = useMemo(() => {
    const parentChains = new Map<string, readonly FsEntry[]>()
    const rows: { path: string, isDir: boolean }[] = []
    const walk = (dir: string, parentChain?: readonly FsEntry[]): void => {
      const level = data[dir]
      if (level?.entries === undefined)
        return
      for (const entry of entriesFor(dir)) {
        // A folded row IS one row: its identity is the chain head (the level
        // entry the walk is on), and it descends into the chain TAIL — the
        // same shape `renderLevel` draws, so a Shift range covers what the
        // user sees.
        rows.push({ path: entry.path, isDir: entry.isDir })
        if (!entry.isDir)
          continue
        const chain = chainFor(entry)
        const tail = chain[chain.length - 1]!.path
        if (parentChain !== undefined)
          parentChains.set(tail, parentChain)
        if (chain.some(link => expandedSet.has(link.path)))
          walk(tail, chain)
      }
    }
    if (root !== undefined)
      walk(root)
    return { rows, parentChains }
  }, [
    chainFor,
    data,
    entriesFor,
    expandedSet,
    root,
  ])
  visibleRowsRef.current = visibleRows
  // A compact folder is one visible row. Collapse its whole parent chain,
  // not just a hidden intermediate directory; the workspace root stays open.
  const menuParentChain = rowMenu?.isDir === true
    ? parentChains.get(rowMenu.path)
    : undefined

  /**
   * Focus + select an inline editor once, on mount. The callback identity
   * must stay STABLE (useCallback []): an inline arrow re-runs on every
   * render (detach null → attach el), and focus()/select() mid-keystroke
   * would reselect the whole buffer while typing. TextInput forwards the native
   * ref so focus and selection stay attached to the actual field.
   */
  const renameInputRef = useCallback((el: HTMLInputElement | null): void => {
    if (el !== null) {
      el.focus()
      el.select()
    }
  }, [])

  /**
   * The inline rename editor replacing one row (dirs and files alike):
   *  same indent/icon/height for a seamless swap, Enter/blur commits,
   *  Escape cancels. Composition keys must not commit the name; this handler
   *  is a NON-intercepting early return (no stopPropagation), so it asks the
   *  conservative isLikelyImeKey — the document capture guard only swallows
   *  keys inside a live composition window by design (bare legacy 229
   *  keydowns pass it, #833), which is right for the guard and not enough
   *  here.
   */
  const renderRenameRow = (entry: FsEntry, depth: number): ReactNode => (
    <div
      key={entry.path}
      className={clsx(css.explorerRow, css.explorerRenaming)}
      style={{ paddingLeft: depth * 22 + 6 }}
    >
      {entry.isDir
        ? dirRowIcon(entry.path, expandedSet.has(entry.path))
        : service !== undefined
          ? service.fileIcon(entry.path, 14)
          : builtinFileIcon(entry.path, 14)}
      <TextInput
        ref={renameInputRef}
        className={css.explorerRenameInput}
        value={renaming?.value ?? ''}
        aria-label={t('rename')}
        spellCheck={false}
        onChange={(event) => {
          setRenaming(prev => prev === null
            ? prev
            : { ...prev, value: event.target.value })
        }}
        onKeyDown={(event) => {
          if (isLikelyImeKey(event))
            return
          if (event.key === 'Enter') {
            event.preventDefault()
            // A folded row renders at the chain HEAD while its menu addressed
            // the TAIL: commit the path the editor was opened for.
            commitRename(renaming?.path ?? entry.path, renaming?.value ?? '')
          }
          else if (event.key === 'Escape') {
            event.preventDefault()
            setRenaming(null)
          }
        }}
        onBlur={() => { commitRename(renaming?.path ?? entry.path, renaming?.value ?? '') }}
      />
    </div>
  )

  /**
   * The inline new-folder editor at the top of one level: the same
   *  interaction contract as the rename editor (Enter commits, Escape
   *  cancels, blur commits, conservatively IME-guarded).
   */
  const renderNewFolderRow = (dir: string, depth: number): ReactNode => (
    <div className={clsx(css.explorerRow, css.explorerRenaming)} style={{ paddingLeft: depth * 22 + 6 }}>
      {dirRowIcon(dir, true)}
      <TextInput
        ref={renameInputRef}
        className={css.explorerRenameInput}
        value={newFolder?.value ?? ''}
        placeholder={t('newFolderPlaceholder')}
        aria-label={t('newFolder')}
        spellCheck={false}
        onChange={(event) => {
          setNewFolder(prev => prev === null
            ? prev
            : { ...prev, value: event.target.value })
        }}
        onKeyDown={(event) => {
          if (isLikelyImeKey(event))
            return
          if (event.key === 'Enter') {
            event.preventDefault()
            commitNewFolder(dir, newFolder?.value ?? '')
          }
          else if (event.key === 'Escape') {
            event.preventDefault()
            cancelNewFolder()
          }
        }}
        onBlur={() => { commitNewFolder(dir, newFolder?.value ?? '') }}
      />
    </div>
  )

  /**
   * The inline new-file editor at the top of one level: the same interaction
   * contract as the new-folder editor (Enter commits, Escape cancels, blur
   * commits, conservatively IME-guarded). The glyph follows the typed name, so
   * the extension's icon updates while typing (an empty buffer probes with a
   * neutral carrier name).
   */
  const renderNewFileRow = (dir: string, depth: number): ReactNode => {
    const typed = newFile?.value.trim() ?? ''
    const probe = joinChild(dir, typed === ''
      ? 'untitled'
      : typed)
    return (
      <div className={clsx(css.explorerRow, css.explorerRenaming)} style={{ paddingLeft: depth * 22 + 6 }}>
        {service !== undefined
          ? service.fileIcon(probe, 14)
          : builtinFileIcon(probe, 14)}
        <TextInput
          ref={renameInputRef}
          className={css.explorerRenameInput}
          value={newFile?.value ?? ''}
          placeholder={t('newFilePlaceholder')}
          aria-label={t('newFile')}
          spellCheck={false}
          onChange={(event) => {
            setNewFile(prev => prev === null
              ? prev
              : { ...prev, value: event.target.value })
          }}
          onKeyDown={(event) => {
            if (isLikelyImeKey(event))
              return
            if (event.key === 'Enter') {
              event.preventDefault()
              commitNewFile(dir, newFile?.value ?? '')
            }
            else if (event.key === 'Escape') {
              event.preventDefault()
              cancelNewFile()
            }
          }}
          onBlur={() => { commitNewFile(dir, newFile?.value ?? '') }}
        />
      </div>
    )
  }

  const renderLevel = (dir: string, depth: number): ReactNode => {
    const level = data[dir]
    // Only ONE inline creator is open at a time (each start closes the other),
    // so the two are tested in a fixed order rather than merged.
    const head = newFolder?.dir === dir
      ? renderNewFolderRow(dir, depth)
      : newFile?.dir === dir
        ? renderNewFileRow(dir, depth)
        : null
    // Both the not-yet-requested level (`undefined`) and the in-flight marker
    // `loadLevels` stores (`{}` — no entries, no error yet) draw the loading
    // row. Without the second half the marker fell into `entries ?? []` and
    // rendered an EMPTY level (zero rows), so expanding a fresh folder flashed
    // "loading row → nothing under the folder (looks collapsed again) →
    // entries" for the whole request — and a fresh mount showed a blank body
    // under the root row. A settled level always carries `entries` (an
    // unreadable one carries `error` too), so this never misfires.
    if (level === undefined || (level.entries === undefined && level.error === undefined)) {
      return (
        <>
          {head}
          <div className={css.explorerRow} style={{ paddingLeft: depth * 22 + 6 }}>{t('loading')}</div>
        </>
      )
    }
    if (level.error !== undefined) {
      // A level the host could not read: the raw message on the level that
      // failed, never on its siblings (the batch reports errors per level).
      return (
        <>
          {head}
          <div className={clsx(css.explorerRow, css.explorerError)} style={{ paddingLeft: depth * 22 + 6 }}>
            {level.error}
          </div>
        </>
      )
    }
    // The ORDER is the caller's choice (the header's sort control).
    const entries = entriesFor(dir)
    /**
     * Is the row AFTER this one revealed too? Consecutive revealed rows merge
     * into one tinted block, and `+` only sees the PREVIOUS sibling — the
     * bottom edge therefore needs the next one. That used to be a
     * `.explorerRowRevealed:has(+ .explorerRowRevealed)` rule, which the style
     * engine re-evaluated on every tree update (issue #1365). Adjacency is
     * already known here: the next entry of this level.
     * @param index - The entry's index in this level's render order.
     */
    const nextIsRevealed = (index: number): boolean => {
      const next = entries[index + 1]
      // A directory renders inside its own wrapper div (see the chain branch
      // below) and that wrapper carries no reveal class, so a directory is
      // never a revealed next SIBLING.
      if (next === undefined || next.isDir)
        return false
      // A row being renamed renders as its editor, which is not tinted.
      if (renaming !== null && renaming.path === next.path)
        return false
      return revealedSet.has(next.path)
    }
    /**
     * Is the FIRST row of `child`'s level revealed? A directory row's next
     * sibling element is the first row it unfolds, so the merge can cross a
     * level boundary.
     * @param child - The directory whose level would render next.
     */
    const firstChildIsRevealed = (child: string): boolean => {
      // An inline creator owns the slot when open, and the loading / error
      // rows are never tinted — both are the level's first element.
      if (newFolder?.dir === child || newFile?.dir === child)
        return false
      const level = data[child]
      if (level?.entries === undefined || level.error !== undefined)
        return false
      const first = entriesFor(child)[0]
      if (first === undefined || first.isDir)
        return false
      if (renaming !== null && renaming.path === first.path)
        return false
      return revealedSet.has(first.path)
    }
    return (
      <>
        {head}
        {entries.map((entry, index) => {
          // Fold chains (VSCode "compact folders"): a chain of dirs holding
          // exactly one real dir child each renders as ONE `a/b/c` row; the
          // chain pauses at whatever the level cache has loaded. Resolved for
          // directories only, and through the per-revision cache so DirRow's
          // memoization survives an unrelated re-render.
          const chain = entry.isDir
            ? chainFor(entry)
            : undefined
          // The row being renamed renders as its editor (no button semantics:
          // an editor is not a click target — and a nested interactive inside
          // role="button" would be invalid anyway). A folded row's menu
          // addressed its TAIL, so any chain link puts the whole row here.
          if (renaming !== null && (renaming.path === entry.path || chain?.some(link => link.path === renaming.path) === true)) {
            return renderRenameRow(entry, depth)
          }
          if (chain !== undefined) {
            const tail = chain[chain.length - 1]!
            const isOpen = chain.some(link => expandedSet.has(link.path))
            return (
              <div key={entry.path}>
                <DirRow
                  entry={entry}
                  chain={chain}
                  depth={depth}
                  expanded={isOpen}
                  iconsVersion={iconsVersion}
                  service={service}
                  selected={selected.has(entry.path)}
                  // Reveal-anchor: a reveal names a specific directory, which
                  // may be a MID-chain link — mark the row that renders it.
                  revealed={chain.some(link => revealedSet.has(link.path))}
                  revealedNext={isOpen && firstChildIsRevealed(tail.path)}
                  dropTarget={dropTarget === tail.path}
                  gitChanged={gitStatus.dirHasChanges(entry.path)}
                  copied={copiedPath === entry.path}
                  actions={actions}
                />
                {isOpen && renderLevel(tail.path, depth + 1)}
              </div>
            )
          }
          const git = gitStatus.statusOf(entry.path)
          return (
            <FileRow
              key={entry.path}
              entry={entry}
              depth={depth}
              iconsVersion={iconsVersion}
              service={service}
              selected={selected.has(entry.path)}
              revealed={revealedSet.has(entry.path)}
              revealedNext={nextIsRevealed(index)}
              dropTarget={dropTarget === parentOf(entry.path)}
              gitTone={git?.tone}
              gitLetter={git?.letter}
              copied={copiedPath === entry.path}
              fileActions={fileActions}
              root={cwd}
              sessionId={sessionId}
              actions={actions}
            />
          )
        })}
        {/* The host capped this directory's listing: say so instead of
            silently showing a partial tree. */}
        {level.truncated === true && <Notice kind="hint">{t('filesTruncated')}</Notice>}
      </>
    )
  }

  return (
    <div
      ref={bodyRef}
      className={clsx(css.explorerBody, hidden === true && css.explorerHiddenPane)}
      hidden={hidden}
      onDragEnter={handleBodyDragEnter}
      onDragOver={handleBodyDragOver}
      onDragLeave={handleBodyDragLeave}
      onDrop={handleBodyDrop}
      onClick={(event) => {
        // A click on the body itself (below the last row) drops the selection.
        if (event.target === event.currentTarget)
          clearSelection()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape')
          clearSelection()
      }}
    >
      {root === undefined
        ? (
            <div className={css.explorerEmpty}>{t('noSession')}</div>
          )
        : (
            <>
              {/* The last mutation failure (rename/delete/mkdir/open-in-app):
              dismissable, raw server text — the same show-the-truth policy the
              fence notice uses. Any later action or a fresh attempt clears it. */}
              {actionError !== null && (
                <div className={css.explorerActionError} role="alert">
                  <span className={css.explorerActionErrorText}>{actionError}</span>
                  <IconButton
                    size="sm"
                    label={t('dismiss')}
                    icon={<IconCloseFillRegular size={14} />}
                    onClick={() => { setActionError(null) }}
                  />
                </div>
              )}
              {/* The archive is built host-side, in one pass, while the STATUS
              poll drives `done/total`: the line sits right under the error
              strip (the two CAN coexist — a stale error stays readable while a
              new attempt is in flight). `role="status"` makes it a polite live
              region, so progress is announced without stealing focus. */}
              {/* A refresh whose batch request failed: the rows above are the
              PREVIOUS listing, so the hint explains why nothing changed. */}
              {loadError !== null && (
                <Notice kind="warn" tone="inline">{loadError}</Notice>
              )}
              {archiveBusy && (
                <Notice kind="loading" tone="inline" role="status">{t('loading')}</Notice>
              )}
              <RootRow
                path={root}
                iconsVersion={iconsVersion}
                service={service}
                dropTarget={dropTarget === root}
                gitChanged={gitStatus.dirHasChanges(root)}
                copied={copiedPath === root}
                actions={actions}
              />
              {renderLevel(root, 1)}
              {/* The selection bar closes the scroll container (sticky bottom): it
              sits BELOW every row, never over them, and its appearance never
              shifts the tree the way a top bar did. */}
              {selected.size > 0 && (
                <div className={css.explorerSelectionBar} role="toolbar" aria-label={t('filesSelected', { count: selected.size })}>
                  <span className={css.explorerSelectionText}>{t('filesSelected', { count: selected.size })}</span>
                  <span className={css.explorerSelectionActions}>
                    <ActionButton size="sm" variant="ghost" onClick={copySelectedPaths}>{t('copyPaths')}</ActionButton>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const armed = scopeOf(propsRef.current)
                        if (armed !== undefined)
                          setConfirmDeleteSelected(armed)
                      }}
                    >
                      {t('deleteSelected')}
                    </ActionButton>
                    <ActionButton size="sm" variant="ghost" onClick={clearSelection}>{t('clearSelection')}</ActionButton>
                  </span>
                </div>
              )}
            </>
          )}
      {dropOver && dropRect !== null && createPortal(
        /*
         * The sidebar's drop surface, portaled to document.body at z-1001+ —
         * above DSH's own whole-page drop mask (z-1000, see InputBar's
         * document-level intake) so the two never compete. A LIGHT mask dims
         * the viewport: the dimmed conversation column still takes drops into
         * the chat natively (this layer is pointer-inert), while the 1px
         * frame marks the tree as the workspace-upload zone. Deliberate
         * exception to the "panel stays below the DSH float stack" rule:
         * transient, and the drop always lands on the element beneath. The
         * hint pill docks at the TOP edge of the zone — right under the
         * search row, the first thing the eye meets — keeping the rows
         * aimable.
         */
        <>
          <div className={css.uploadDropMask} />
          <div
            className={css.uploadDropZone}
            style={{
              top: dropRect.top + 2,
              left: dropRect.left + 2,
              width: dropRect.width - 4,
              height: dropRect.height - 4,
            }}
          >
            <div className={css.uploadDropHero}>

              <div className={css.uploadDropZonePill}>
                <IconUploadOutline16 size={14} />
                <span className={css.uploadDropZoneText}>
                  {dropTarget !== null
                    ? t('uploadTo', { dir: dropTarget })
                    : t('uploadDropHint')}
                </span>
              </div>
            </div>
          </div>
          {/* The left zone's invitation, centered in the space beside the
              tree; skipped when that space is too narrow to hold it. */}
          {dropRect.left >= 200 && (
            <div className={css.uploadDropChatHint} style={{ width: dropRect.left }}>
              <div className={css.uploadDropChatCard}>

                <span>{t('uploadDropChat')}</span>
              </div>
            </div>
          )}
        </>,
        document.body,
      )}
      {/*
        The one shared context menu, positioned at the right-click cursor
        (portal so the tree's overflow clip cannot crop it).
      */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const dir = pendingUploadDir.current ?? root
          pendingUploadDir.current = undefined
          if (dir !== undefined && !busy)
            onUploadRequest(dir, uploadItemsFromFiles(event.target.files ?? []))
          event.target.value = ''
        }}
      />
      {((node: ReactNode) => (hidden === true && rowMenu !== null
        ? createPortal(node, menuHost ?? document.body)
        : node))((
        <Menu
          open={rowMenu !== null}
          onClose={() => {
            setRowMenu(null)
            menuAnchorRef.current = null
          }}
          items={[
          // 1-3: the "打开方式" group heads the menu — the host's default
          // handler, the one submenu holding every application (host + the
          // plugin's own, per the visibility rule) and the host's reveal.
          ...(rowMenu === null
            ? []
            : openWithSection(rowMenu)),
          // 4: the explicit open escapes (files only).
          ...(rowMenu?.isDir === false && onOpenFileNewTab !== undefined
            ? [
                {
                  id: 'open-new-tab',
                  label: t('openFileNewTab'),
                  icon: <IconCodeOutlineRegular size={14} />,
                },
              ]
            : []),
          ...(rowMenu?.isDir === false && onOpenFileSide !== undefined
            ? [
                {
                  id: 'open-side',
                  label: t('openFileSide'),
                  icon: <IconFolderOpenRegular size={14} />,
                },
              ]
            : []),
          // Download applies to files only (the host route refuses directories).
          ...(rowMenu?.isDir === false
            ? [
                {
                  id: 'download',
                  label: t('download'),
                  icon: <IconDownloadOutlineRegular size={14} />,
                },
              ]
            : []),
          ...(menuParentChain !== undefined
            ? [
                {
                  id: 'collapse-to-parent',
                  label: t('collapseToParent'),
                  icon: <IconChevronUpOutlineRegular size={14} />,
                },
              ]
            : []),
          // Directory actions: upload into, and create inside (the workspace
          // root row included).
          ...(rowMenu?.isDir === true
            ? [
                {
                  id: 'upload-here',
                  label: t('uploadHere'),
                  icon: <IconUploadOutline16 size={14} />,
                },
              ]
            : []),
          ...(rowMenu?.isDir === true
            ? [
                {
                  id: 'new-folder',
                  label: t('newFolder'),
                  icon: <IconPlusOutlineRegular size={14} />,
                },
              ]
            : []),
          ...(rowMenu?.isDir === true
            ? [
                {
                  id: 'new-file',
                  label: t('newFile'),
                  icon: <IconCodeOutlineRegular size={14} />,
                },
              ]
            : []),
          // 4b: externally registered file actions (feature `fileActions`).
          ...(rowMenu === null
            ? []
            : fileActionEntries(rowMenu)),
          // 5: ZIP of the current selection (≥2 rows, or one lone directory).
          ...(rowMenu === null
            ? []
            : zipEntries(rowMenu)),
          // 6: path actions — add the absolute path to the conversation, then
          // copy it (the add row only exists when the caller wired it).
          ...(rowMenu === null || props.onAddToConversation === undefined
            ? []
            : [
                {
                  id: 'add-to-conversation',
                  label: t('addToConversation'),
                  icon: <IconSendOutlineRegular size={14} />,
                },
              ]),
          {
            id: 'relative',
            label: t('copyRelative'),
            icon: <IconCopyOutlineRegular size={14} />,
          },
          {
            id: 'absolute',
            label: t('copyAbsolute'),
            icon: <IconCopyOutlineRegular size={14} />,
          },
          ...(rowMenu !== null && rowMenu.path !== cwd
            ? [
                { id: 'mutate-sep', type: 'separator' } as MenuEntry,
                {
                  id: 'rename',
                  label: t('rename'),
                  icon: <IconEditOutlineRegular size={14} />,
                },
                {
                  id: 'delete',
                  label: t('delete'),
                  icon: <IconTrashOutlineRegular size={14} />,
                  danger: true,
                },
              ]
            : []),
        ]}
          onSelect={(id) => {
            const target = rowMenu
            if (target === null)
              return
            setRowMenu(null)
            menuAnchorRef.current = null
          if (id === 'open-new-tab') {
            onOpenFileNewTab?.(target.path)
            return
          }
          if (id === 'open-side') {
            onOpenFileSide?.(target.path)
            return
          }
          if (id === 'open-in-app:default') {
            openWithApp(target.path)
            return
          }
          if (id.startsWith('open-in-app:')) {
            openWithApp(target.path, id.slice('open-in-app:'.length))
            return
          }
          // The plugin's own targets share one id space (pinned rows and
          // submenu children alike), so the caller gets the target id + path.
          if (id.startsWith('file-action:')) {
            handleFileAction(id.slice('file-action:'.length), target.path, target.isDir)
            return
          }
          if (id.startsWith('open-with:')) {
            // The caller owns the launch and answers whether it was accepted;
            // a refusal (or a rejection) means nothing opened, so the failure
            // lands in the same strip as the host-backed rows instead of only
            // reaching the console (#412 was silence in this exact spot).
            const pending = onOpenWith?.(id.slice('open-with:'.length), target.path)
            void Promise.resolve(pending).then(
              (accepted) => {
                if (accepted === false)
                  reportOpenFailure(target.path)
              },
              () => { reportOpenFailure(target.path) },
            )
            return
          }
          if (id === 'reveal-in-file-manager') {
            revealPath(target.path)
            return
          }
          if (id === 'archive-selection') {
            downloadArchive([...selected])
            return
          }
          if (id === 'add-to-conversation') {
            propsRef.current.onAddToConversation?.(target.path, target.isDir)
            return
          }
          if (id === 'download') {
            downloadFile(target.path)
            return
          }
          if (id === 'upload-here') {
            pendingUploadDir.current = target.path
            fileInputRef.current?.click()
            return
          }
          if (id === 'collapse-to-parent') {
            if (menuParentChain === undefined)
              return
            clearSelection()
            for (const link of menuParentChain) {
              if (expandedSetRef.current.has(link.path))
                propsRef.current.onToggle(link.path)
            }
            return
          }
          if (id === 'new-folder') {
            if (hidden === true)
              onRevealDir?.(target.path)
            startNewFolder(target.path)
            return
          }
          if (id === 'new-file') {
            if (hidden === true)
              onRevealDir?.(target.path)
            startNewFile(target.path)
            return
          }
          if (id === 'rename') {
            if (hidden === true)
              onRevealDir?.(parentOf(target.path))
            setRenaming({
              path: target.path,
              value: baseName(target.path),
            })
            return
          }
          if (id === 'delete') {
            const armed = scopeOf(propsRef.current)
            if (armed === undefined)
              return
            setConfirmDelete({
              path: target.path,
              isDir: target.isDir,
              name: baseName(target.path),
              scope: armed,
            })
            return
          }
          copyPath(
            id === 'relative'
              ? relativeTo(cwd ?? '', target.path)
              : target.path,
            target.path,
          )
        }}
          portal
          compact
          contextual
          align="start"
          anchorPoint={rowMenu === null
          ? undefined
          : { x: rowMenu.x, y: rowMenu.y }}
          returnFocus={() => menuAnchorRef.current}
          anchor={<span />}
        />
      ))}

      {/* The single-row delete confirmation: destructive and permanent (no host
          trash), so it always lands here first — the shared kit dialog, the
          same shape the git lens uses for discard/revert/cherry-pick. */}
      <ConfirmDialog
        open={confirmDelete !== null}
        title={confirmDelete === null
          ? ''
          : t('deleteTitle', { name: confirmDelete.name })}
        description={confirmDelete === null
          ? ''
          : t(confirmDelete.isDir ? 'deleteDescDir' : 'deleteDescFile')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        danger
        onConfirm={() => {
          const pending = confirmDelete
          if (pending === null)
            return
          setConfirmDelete(null)
          performDelete(pending)
        }}
        onClose={() => { setConfirmDelete(null) }}
      />

      {/* The batch delete: one confirmation for the whole selection, then one
          sequential fs.remove per row (the first failure stops the walk). */}
      <ConfirmDialog
        open={confirmDeleteSelected !== null}
        title={t('deleteSelectedTitle', { count: selected.size })}
        description={t('deleteSelectedDesc')}
        confirmLabel={t('deleteSelected')}
        cancelLabel={t('cancel')}
        danger
        busy={deletingSelected}
        onConfirm={() => {
          const armed = confirmDeleteSelected
          if (armed === null)
            return
          performBatchDelete(armed)
        }}
        onClose={() => { setConfirmDeleteSelected(null) }}
      />
    </div>
  )
}

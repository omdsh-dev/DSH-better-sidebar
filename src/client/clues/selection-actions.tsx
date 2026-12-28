import type { KeyboardEvent, MouseEvent, MutableRefObject, ReactNode } from 'react'
import type { SelectionSettings } from '../../shared/selection-settings.ts'
import type { PendingReference } from '../sidechat/conversation-draft.ts'
import type { ClueClientResourceInput } from './api.ts'
import { Button, Input, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * UI19 selection actions: the ONE selection control shared by the shared text
 * editor and rendered clue surfaces.
 *
 * Two integration seams, deliberately separate:
 * - `ResourceSelectionActions` wraps a rendered body/comments surface with the
 *   metadata the menu needs and captures native selections inside it;
 * - `setClueSelectionActionContext` is the page-wide bridge the parent
 *   installs once to supply `onInsert` (and, when the wrapper is not in the
 *   tree, the workspace/resource target the text editor should use).
 *
 * The control never reads or mutates the composer draft. `insert` routes
 * through the bridge; translation and direct editing call their host routes.
 * CodeMirror editors supply `applyRewrite`, so Edit runs a direct one-shot
 * rewrite and shows a before/after diff that only changes the editor on
 * Accept. Other surfaces keep the agent-backed selection action.
 */
import {
  createContext,
  createElement,

  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { selectionPrompt, selectionSettingsOf } from '../../shared/selection-settings.ts'
import { diffLines } from '../diff/rows.ts'
import { t } from '../locales/index.ts'
import { call } from '../shell/api.ts'
import { useViewportSize } from '../shell/breakpoints.ts'
import { isLikelyImeKey } from '../shell/ime-guard.ts'
import { useSelectionPopup } from '../sidechat/selection-popup.ts'
import { Chip, LoadingIndicator, MenuSurface } from '../ui/index.ts'
import { categoryOf, clueErrorHint } from './copy.ts'
import css from './selection-actions.module.css'

/** Every menu entry, in visual order. */
export const CLUE_SELECTION_ACTIONS = [
  'insert',
  'explain',
  'rewrite',
  'expand',
  'humanize',
  'custom',
  'continue',
  'shorten',
  'translate',
] as const

/** One menu entry. */
export type ClueSelectionAction = (typeof CLUE_SELECTION_ACTIONS)[number]

/** One server-owned selection action (insert is local-only). */
type ClueSelectionServerAction = Exclude<ClueSelectionAction, 'insert'>

/** The exact request payload of `clues.actions.start`. */
export interface ClueSelectionActionRequest {
  readonly workspaceId: string
  readonly sessionId: string
  readonly resource: ClueClientResourceInput
  readonly action: ClueSelectionServerAction
  readonly target: 'main' | 'side'
  /** One user intent; retained when that same intent is explicitly retried. */
  readonly requestId: string
  readonly selection: string
  /**
   * Comment selections are read-only apart from insertion: the server rejects
   * every action except `explain` when this is true.
   */
  readonly comment?: boolean
  readonly instruction?: string
  readonly actionLabel?: string
  readonly prepareOnly?: boolean
}

/** The editor identity a bridge target must match before it can be used. */
export interface ClueSelectionActionScope {
  readonly sessionId?: string
  readonly path?: string
}

/** The transport seam (tests and integration may replace it). */
type ClueSelectionActionStarter = (request: ClueSelectionActionRequest) => Promise<unknown>

/** Core and lazy editor bundles inline this module independently; only the page owns bridge state. */
interface SelectionBridgeState {
  context: ClueSelectionActionContext | undefined
  starter: ClueSelectionActionStarter | undefined
  listeners: Set<() => void>
  settings: SelectionSettings
  language?: () => string
}
const SELECTION_BRIDGE_KEY = Symbol.for('dsh-better-sidebar.clue-selection-bridge')

function selectionBridge(): SelectionBridgeState {
  const page = globalThis as typeof globalThis & { [SELECTION_BRIDGE_KEY]?: SelectionBridgeState }
  return page[SELECTION_BRIDGE_KEY] ??= {
    context: undefined,
    starter: undefined,
    listeners: new Set(),
    settings: selectionSettingsOf({}),
  }
}

/**
 * Replace the default typed wire transport. Passing `undefined` restores it.
 * @internal
 */
export function setClueSelectionActionStarter(starter: ClueSelectionActionStarter | undefined): void {
  selectionBridge().starter = starter
}

/** The live document is page-owned so lazy editor and core never diverge. */
export function setSelectionMenuSettings(settings: SelectionSettings, language: () => string): void {
  const bridge = selectionBridge()
  bridge.settings = settings
  bridge.language = language
  for (const listener of [...bridge.listeners]) listener()
}
export function useSelectionMenuSettings(): SelectionSettings {
  return useSyncExternalStore(subscribeClueSelectionActionContext, () => selectionBridge().settings, () => selectionBridge().settings)
}

/** Send one selection action through `clues.actions.start`. */
export function startClueSelectionAction(request: ClueSelectionActionRequest): Promise<unknown> {
  const starter = selectionBridge().starter
  if (starter !== undefined)
    return starter(request)
  return call('clues.actions.start', { ...request })
}

/** One insert decision: the parent appends the payload to its composer draft. */
export interface ClueSelectionInsertInput {
  readonly target?: 'main' | 'side'
  readonly clueId?: string
  /** Present when the wrapper/bridge knows the owning clue target. */
  readonly workspaceId?: string
  readonly sessionId?: string
  readonly resource?: ClueClientResourceInput
  /** The RAW selected text (never the shortened insert projection). */
  readonly selection: string
  /** The formatted text a composer insert should append. */
  readonly insert: string
  /** Compact chip metadata; full text is expanded only on send. */
  readonly reference?: PendingReference
}

/** The parent-installed insert callback; `false` may mean "refused". */
export type ClueSelectionInsertHandler = (input: ClueSelectionInsertInput) => boolean | void | Promise<boolean | void>

/**
 * The page-wide bridge. It survives a component tree with no
 * `ResourceSelectionActions` wrapper (the shared TextEditor uses the target
 * fields; a bare bridge supplies `onInsert` only).
 */
interface ClueSelectionActionContext {
  readonly workspaceId?: string
  readonly sessionId?: string
  readonly resource?: ClueClientResourceInput
  readonly comment?: boolean
  /**
   * Exact editor file for a TextEditor bridge target. A target without this
   * must not be applied implicitly to whichever editor happens to render.
   */
  readonly path?: string
  readonly onInsert?: ClueSelectionInsertHandler
}

/** Install (or clear) the parent bridge, notifying subscribers from every bundle. */
export function setClueSelectionActionContext(context: ClueSelectionActionContext | null): void {
  const bridge = selectionBridge()
  bridge.context = context ?? undefined
  for (const listener of [...bridge.listeners]) listener()
}

/** The current page-owned bridge value (including event-time reads after HMR). */
export function getClueSelectionActionContext(): ClueSelectionActionContext | undefined {
  return selectionBridge().context
}

/** Subscribe across bundles; the idempotent disposer releases this listener. */
export function subscribeClueSelectionActionContext(listener: () => void): () => void {
  const listeners = selectionBridge().listeners
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** One resolved target the menu can address. */
export interface ClueSelectionActionTarget {
  readonly workspaceId: string
  readonly sessionId: string
  readonly resource: ClueClientResourceInput
  readonly comment?: boolean
  readonly writable?: boolean
  readonly onInsert?: ClueSelectionInsertHandler
}

// React Context identity stays local to each bundle; cross-bundle targets must be explicit props.
const TargetContext = createContext<ClueSelectionActionTarget | undefined>(undefined)

/** Subscribe to the module bridge (the editor's legacy insert fallback uses it). */
export function useClueSelectionActionContext(): ClueSelectionActionContext | undefined {
  return useSyncExternalStore(subscribeClueSelectionActionContext, getClueSelectionActionContext, getClueSelectionActionContext)
}

/** Typed selection labels from the integrated locale dictionaries. */
const CLUE_SELECTION_LOCALE_KEYS = {
  menu: 'clueSelectionMenu',
  insert: 'clueSelectionInsert',
  explain: 'clueSelectionExplain',
  rewrite: 'clueSelectionRewrite',
  expand: 'clueSelectionExpand',
  humanize: 'selectionHumanize',
  custom: 'selectionCustom',
  continue: 'clueSelectionContinue',
  target: 'clueSelectionTarget',
  main: 'clueSelectionTargetMain',
  side: 'clueSelectionTargetSide',
  shorten: 'clueSelectionShorten',
  translate: 'clueSelectionTranslate',
  failed: 'clueSelectionFailed',
} as const

type SelectionLabelKey = keyof typeof CLUE_SELECTION_LOCALE_KEYS
/** The localized label of one key, checked against the integrated dictionary. */
function clueSelectionLabel(key: SelectionLabelKey): string {
  return t(CLUE_SELECTION_LOCALE_KEYS[key])
}

/** The localized label of one menu action. */
function clueSelectionActionLabel(action: ClueSelectionAction): string {
  return clueSelectionLabel(action)
}

/** A failure that can be retried from the compact error line. */
interface SelectionFailure {
  readonly message: string
  readonly retry?: () => void
}

/** One quick-edit chip derived from the persisted rewrite action list. */
interface RewriteChip {
  readonly id: string
  readonly label: string
  readonly prompt: string
  readonly custom: boolean
}

type SelectionPanel = 'main' | 'edit' | 'translate' | 'diff'

/**
 * Request-safe resource: the server's `clues.actions.start` scope is exactly
 * `clueId` OR `sourceId+typeId+locator`; the session is its own field and a
 * paged read's `offset` is not an action target. Never forward UI-only keys.
 */
function requestResourceOf(resource: ClueClientResourceInput): ClueClientResourceInput {
  const { sessionId: _sessionId, offset: _offset, ...rest } = resource
  return rest as ClueClientResourceInput
}

function failureMessageOf(error: unknown): string {
  const raw = error instanceof Error
    ? error.message
    : String(error)
  return /another DSH instance/u.test(raw)
    ? t('clueSelectionWriterHeld')
    : clueErrorHint(categoryOf(error)) ?? raw
}

function rewriteChipsOf(settings: SelectionSettings): RewriteChip[] {
  const chips: RewriteChip[] = []
  for (const id of settings.rewriteOrder) {
    if (settings.disabled[id] === true)
      continue
    const custom = settings.customActions.find(action => action.id === id)
    const prompt = selectionPrompt(settings, id).trim()
    if (prompt === '')
      continue
    const label = custom?.name ?? (id === 'expand' || id === 'humanize' || id === 'shorten' || id === 'continue'
      ? clueSelectionActionLabel(id)
      : id)
    chips.push({
      id,
      label,
      prompt,
      custom: custom !== undefined,
    })
  }
  return chips
}

/** One menu anchor (viewport coordinates, like `SelectionPopup`). */
interface SelectionActionMenuProps {
  readonly workspaceId?: string
  readonly sessionId: string
  readonly resource?: ClueClientResourceInput
  readonly selection: string
  /** The formatted composer insert; never substituted for `selection`. */
  readonly insert: string
  readonly reference?: PendingReference
  readonly comment?: boolean
  readonly writable?: boolean
  readonly left: number
  readonly top: number
  /** Lower viewport edge of the selection band; prevents below-placement from covering multi-line selections. */
  readonly bottom?: number
  readonly onInsert?: ClueSelectionInsertHandler
  /**
   * Apply an accepted direct rewrite to the owning surface. Present on
   * CodeMirror editors; absent on rendered clue surfaces, which keep the
   * existing side-conversation edit pipeline.
   */
  readonly applyRewrite?: (text: string) => boolean
  /** Return focus to the owning editor when a result panel steps back. */
  readonly restoreFocus?: () => void
  /**
   * Focus the first action when the control mounts (rendered clue surfaces
   *  keep the menu keyboard contract; CodeMirror keeps focus in its editor so
   *  Backspace/Delete act on the selection).
   */
  readonly autoFocus?: boolean
  onClose?: () => void
  /** The hook's whole-surface ref, so its outside-click guard keeps the menu. */
  readonly containerRef?: MutableRefObject<HTMLElement | null>
}

/**
 * The presentational control. Both the wrapper and the shared TextEditor render
 * this same component in a portal, so dismissal and wire behavior cannot
 * drift between surfaces.
 */
export function SelectionActionMenu(props: SelectionActionMenuProps): ReactNode {
  const { workspaceId, sessionId, resource, selection, insert, left, top, bottom } = props
  const settings = useSelectionMenuSettings()
  const viewport = useViewportSize()
  const [panel, setPanel] = useState<SelectionPanel>('main')
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<SelectionFailure | null>(null)
  const [translation, setTranslation] = useState<string | null>(null)
  const [diff, setDiff] = useState<{ readonly before: string, readonly after: string } | null>(null)
  const [instruction, setInstruction] = useState('')
  const [selectedChip, setSelectedChip] = useState<string | null>(null)
  const [measuredWidth, setMeasuredWidth] = useState(0)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const busyRef = useRef(false)
  const controller = useRef<AbortController | null>(null)
  const lastRequest = useRef<{ key: string, id: string } | null>(null)
  const chips = useMemo(() => rewriteChipsOf(settings), [settings])
  const diffRows = useMemo(() => diff === null
    ? []
    : diffLines(diff.before, diff.after), [diff])

  useEffect(() => () => { controller.current?.abort() }, [])

  // Attach the portal surface ref the selection-popup hook's dismissal guards read.
  const attachRef = useCallback((element: HTMLDivElement | null): void => {
    surfaceRef.current = element
    if (props.containerRef !== undefined)
      props.containerRef.current = element
  }, [props.containerRef])

  // Focus the active surface once (never on an editor's initial selection,
  // where the document must keep focus for Backspace/Delete).
  useEffect(() => {
    const root = surfaceRef.current
    if (root === null)
      return
    if (panel === 'edit') {
      const input = inputRef.current ?? root.querySelector<HTMLInputElement>('input')
      input?.focus({ preventScroll: true })
      return
    }
    if (panel === 'translate' || panel === 'diff') {
      root.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
      return
    }
    if (props.autoFocus !== false) {
      root.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    }
  }, [panel, props.autoFocus])

  // Measure the compact pill so viewport clamping centers the real width; a
  // result panel uses the fixed 320px card width.
  useLayoutEffect(() => {
    if (panel !== 'main')
      return
    const bar = barRef.current
    if (bar === null)
      return
    const width = bar.getBoundingClientRect().width || bar.offsetWidth || 0
    if (width > 0 && Math.abs(width - measuredWidth) > 0.5)
      setMeasuredWidth(width)
  }, [
    panel,
    viewport.width,
    busy,
    measuredWidth,
    chips,
    settings,
  ])

  const selTop = Math.max(8, Math.min(top, viewport.height - 56))
  const selBottom = Math.max(selTop, Math.min(bottom ?? top, viewport.height - 8))
  const aboveHeight = Math.max(0, selTop - 16)
  const belowHeight = Math.max(0, viewport.height - selBottom - 16)
  const desiredHeight = panel === 'translate' || panel === 'diff'
    ? 320
    : panel === 'edit'
      ? 140
      : 40
  const fullViewportSelection = aboveHeight < 64 && belowHeight < 64
  const placeBelow = fullViewportSelection
    || (aboveHeight < desiredHeight && (belowHeight >= desiredHeight || belowHeight > aboveHeight))
  const menuTop = fullViewportSelection
    ? Math.max(8, viewport.height - Math.min(desiredHeight, viewport.height - 16) - 8)
    : placeBelow
      ? Math.min(selBottom, viewport.height - 56)
      : selTop
  const availableHeight = Math.max(
    48,
    fullViewportSelection
      ? viewport.height - menuTop - 16
      : placeBelow
        ? belowHeight
        : aboveHeight,
  )
  const panelWidth = panel === 'edit'
    ? Math.min(400, Math.max(0, viewport.width - 16))
    : Math.min(320, Math.max(0, viewport.width - 16))
  const widthForClamp = panel === 'main'
    ? Math.min(measuredWidth > 0
        ? measuredWidth
        : 260, Math.max(0, viewport.width - 16))
    : panelWidth
  const half = widthForClamp / 2
  const menuLeft = Math.min(
    Math.max(left, half + 8),
    Math.max(half + 8, viewport.width - half - 8),
  )

  const translateEnabled = !settings.disabled.translate
  const canDirectRewrite = props.applyRewrite !== undefined
  const canAgentRewrite = !props.comment && props.writable !== false && workspaceId !== undefined && resource !== undefined
  const editEnabled = !settings.disabled.rewrite && (canDirectRewrite || canAgentRewrite)
  const visibleActions = settings.menuOrder.filter(id =>
    !settings.disabled[id] && (id !== 'rewrite' || editEnabled),
  )
  if (!settings.enabled || visibleActions.length === 0)
    return null
  if (panel === 'edit' && !editEnabled)
    return null
  if (panel === 'translate' && (!translateEnabled || translation === null))
    return null

  const retryFailure = (): void => {
    const retry = failure?.retry
    setFailure(null)
    retry?.()
  }

  const runCopy = async (id: 'copy' | 'copyMain' | 'copySide'): Promise<void> => {
    if (busyRef.current)
      return
    busyRef.current = true
    setBusy(id)
    setFailure(null)
    // Both destinations receive the same formatted selection payload. Copy
    // that text directly without invoking either composer or the model.
    const text = id === 'copy'
      ? selection
      : props.reference?.text ?? insert
    try {
      if (await writeClipboard(text)) {
        props.onClose?.()
        return
      }
      setFailure({
        message: t('selectionCopyFailed'),
        retry: () => { void runCopy(id) },
      })
    }
    finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  const runInsert = async (id: 'insertMain' | 'insertSide'): Promise<void> => {
    if (busyRef.current)
      return
    busyRef.current = true
    setBusy(id)
    setFailure(null)
    try {
      const reference = props.reference ?? {
        label: selection.trim().split('\n')[0]!.slice(0, 80),
        text: insert,
      }
      const result = await props.onInsert?.({
        workspaceId,
        sessionId,
        resource,
        selection,
        insert,
        reference,
        target: id === 'insertSide'
          ? 'side'
          : 'main',
      })
      if (result === false || props.onInsert === undefined)
        throw new Error(t('clueInsertFailed'))
      props.onClose?.()
    }
    catch (error) {
      setFailure({
        message: failureMessageOf(error),
        retry: () => { void runInsert(id) },
      })
    }
    finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  const startTranslate = async (): Promise<void> => {
    if (busyRef.current)
      return
    busyRef.current = true
    setBusy('translate')
    setFailure(null)
    const abort = new AbortController()
    controller.current = abort
    try {
      const route = settings.translationModel
      const slash = route.indexOf('/')
      const result = await call<{ text: string }>('selection.translate', {
        sessionId,
        text: selection,
        language: settings.translationLanguage || selectionBridge().language?.() || navigator.language,
        ...(slash < 1
          ? {}
          : {
              model: {
                provider: route.slice(0, slash),
                model: route.slice(slash + 1),
              },
            }),
      }, abort.signal)
      if (!abort.signal.aborted) {
        setTranslation(result.text)
        setPanel('translate')
      }
    }
    catch (error) {
      if (!abort.signal.aborted) {
        setFailure({
          message: failureMessageOf(error),
          retry: () => { void startTranslate() },
        })
      }
    }
    finally {
      if (controller.current === abort)
        controller.current = null
      busyRef.current = false
      setBusy(null)
    }
  }

  const openEdit = (): void => {
    setFailure(null)
    setInstruction('')
    setSelectedChip(null)
    setPanel('edit')
  }

  const confirmEdit = async (): Promise<void> => {
    if (busyRef.current)
      return
    const typed = instruction.trim()
    const chip = selectedChip === null
      ? undefined
      : chips.find(item => item.id === selectedChip)
    if (selectedChip !== null && chip === undefined)
      return
    if (chip === undefined && typed === '')
      return
    const parts: string[] = []
    if (chip !== undefined)
      parts.push(chip.prompt)
    if (typed !== '')
      parts.push(typed)
    const prompt = parts.join('\n\n').slice(0, 8192)
    const actionLabel = (chip?.label ?? typed).slice(0, 100)
    busyRef.current = true
    setBusy('rewrite')
    setFailure(null)
    const abort = new AbortController()
    controller.current = abort
    try {
      if (props.applyRewrite !== undefined) {
        const result = await call<{ text: string }>('selection.rewrite', { sessionId, text: selection, instruction: prompt }, abort.signal)
        if (!abort.signal.aborted) {
          setDiff({ before: selection, after: result.text })
          setPanel('diff')
        }
        return
      }
      if (workspaceId === undefined || resource === undefined)
        throw new Error(t('selectionUnavailable'))
      const custom = chip?.custom === true
        ? settings.customActions.find(action => action.id === chip.id)
        : undefined
      const action: ClueSelectionServerAction = chip === undefined || custom !== undefined
        ? 'custom'
        : chip.id as ClueSelectionServerAction
      const payload = {
        workspaceId,
        sessionId,
        resource: requestResourceOf(resource),
        action,
        target: 'side' as const,
        selection,
        instruction: prompt,
        actionLabel,
        prepareOnly: !settings.autoRun,
        ...(props.comment === true
          ? { comment: true }
          : {}),
      }
      const key = JSON.stringify(payload)
      if (lastRequest.current?.key !== key) {
        lastRequest.current = {
          key,
          id: crypto.randomUUID(),
        }
      }
      await startClueSelectionAction({ ...payload, requestId: lastRequest.current!.id })
      props.onClose?.()
    }
    catch (error) {
      if (!abort.signal.aborted) {
        setFailure({
          message: failureMessageOf(error),
          retry: () => { void confirmEdit() },
        })
      }
    }
    finally {
      if (controller.current === abort)
        controller.current = null
      busyRef.current = false
      setBusy(null)
    }
  }

  const backToMain = (): void => {
    setPanel('main')
    setTranslation(null)
    setDiff(null)
    setFailure(null)
    props.restoreFocus?.()
  }

  const acceptDiff = (): void => {
    if (diff === null || props.applyRewrite === undefined || busyRef.current)
      return
    if (!props.applyRewrite(diff.after)) {
      setFailure({
        message: t('clueSelectionFailed'),
      })
      return
    }
    setDiff(null)
    props.onClose?.()
  }

  const rejectDiff = (): void => {
    setDiff(null)
    props.onClose?.()
  }

  const editKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || isLikelyImeKey(event.nativeEvent))
      return
    event.preventDefault()
    if (busy === null && (instruction.trim() !== '' || selectedChip !== null))
      void confirmEdit()
  }

  const errorNode = (className?: string): ReactNode => failure === null
    ? null
    : (
        <div className={clsx(css.error, className)} role="alert" data-clue-selection-error>
          <span className={css.errorText}>{failure.message}</span>
          {failure.retry === undefined
            ? null
            : (
                <Button variant="outline" size="sm" onClick={retryFailure} data-selection-retry>{t('retry')}</Button>
              )}
        </div>
      )

  const pillButton = (id: string, label: string, onClick: () => void): ReactNode => {
    if (busy === id) {
      return (
        <Button
          key={id}
          variant="ghost"
          size="sm"
          className={css.pillLoading}
          data-clue-selection-action={id}
          aria-busy={true}
          aria-disabled={true}
          onClick={onClick}
        >
          <LoadingIndicator inline size={12} label="" role="presentation" />
          <span>{label}</span>
        </Button>
      )
    }
    return (
      <button
        key={id}
        type="button"
        className={css.pillAction}
        data-clue-selection-action={id}
        disabled={busy !== null}
        onClick={onClick}
      >
        <span>{label}</span>
      </button>
    )
  }

  const editCanConfirm = (instruction.trim() !== '' || selectedChip !== null) && busy === null

  return (
    <div
      ref={attachRef}
      className={clsx(css.floating, placeBelow ? css.below : css.above)}
      style={{ left: menuLeft, top: menuTop }}
      data-clue-selection-menu=""
      data-selection-panel={panel}
      data-selection-placement={placeBelow ? 'below' : 'above'}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'Escape' || isLikelyImeKey(event.nativeEvent))
          return
        event.preventDefault()
        props.onClose?.()
      }}
      onMouseDown={(event: MouseEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement
        // Keep CodeMirror focused for Backspace/Delete when an action is
        // clicked; inputs still receive focus and result text stays selectable.
        if (target.closest('input') !== null)
          return
        if (target.closest('[data-selection-translation], [data-selection-diff]') !== null)
          return
        event.preventDefault()
      }}
    >
      {panel === 'main' && (
        <>
          <div ref={barRef} className={css.pillBar} role="toolbar" aria-label={clueSelectionLabel('menu')}>
            {visibleActions.map((id) => {
              switch (id) {
                case 'insertMain': return pillButton(id, t('selectionInsertMain'), () => { void runInsert(id) })
                case 'insertSide': return pillButton(id, t('selectionInsertSide'), () => { void runInsert(id) })
                case 'translate': return pillButton(id, clueSelectionLabel(id), () => { void startTranslate() })
                case 'rewrite': return pillButton(id, clueSelectionLabel(id), openEdit)
                case 'copy': return pillButton(id, t('copy'), () => { void runCopy(id) })
                case 'copyMain': return pillButton(id, t('selectionCopyMain'), () => { void runCopy(id) })
                case 'copySide': return pillButton(id, t('selectionCopySide'), () => { void runCopy(id) })
              }
            })}
          </div>
          {errorNode(css.errorCard)}
        </>
      )}
      {panel === 'edit' && (
        <MenuSurface
          role="dialog"
          aria-label={clueSelectionLabel('rewrite')}
          className={clsx(css.panel, css.editPanel)}
          style={{ width: panelWidth, maxHeight: availableHeight, borderRadius: 'var(--dsw-radius-lg)' }}
          data-selection-edit=""
        >
          <div className={css.editRow}>
            <Input
              ref={inputRef}
              className={css.editInput}
              value={instruction}
              onChange={(event) => {
                setInstruction(event.target.value); if (failure !== null)
                  setFailure(null)
              }}
              onKeyDown={editKeyDown}
              placeholder={t('selectionEditPlaceholder')}
              aria-label={t('selectionEditPlaceholder')}
              disabled={busy !== null}
              maxLength={8192}
              data-selection-edit-input=""
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!editCanConfirm}
              aria-busy={busy === 'rewrite'
                ? true
                : undefined}
              onClick={() => { void confirmEdit() }}
              data-selection-edit-confirm=""
            >
              {busy === 'rewrite' && <LoadingIndicator inline size={12} label="" role="presentation" />}
              {t('selectionConfirm')}
            </Button>
          </div>
          {chips.length > 0 && (
            <div className={css.chips} role="group" aria-label={clueSelectionLabel('menu')}>
              {chips.map(chip => (
                <Chip
                  key={chip.id}
                  active={selectedChip === chip.id}
                  disabled={busy !== null}
                  title={chip.label}
                  data-selection-edit-chip={chip.id}
                  onClick={() => {
                    setSelectedChip(current => current === chip.id
                      ? null
                      : chip.id)
                    if (failure !== null)
                      setFailure(null)
                  }}
                >
                  {chip.label}
                </Chip>
              ))}
            </div>
          )}
          {errorNode()}
        </MenuSurface>
      )}
      {panel === 'translate' && translation !== null && (
        <MenuSurface
          role="dialog"
          aria-label={clueSelectionLabel('translate')}
          className={clsx(css.panel, css.resultView)}
          style={{ width: panelWidth, maxHeight: availableHeight, borderRadius: 'var(--dsw-radius-lg)' }}
          data-selection-translation-view=""
        >
          <div className={css.translation} data-selection-translation tabIndex={0}>{translation}</div>
          <div className={css.resultFooter} data-selection-translation-footer>
            <Button variant="outline" size="sm" onClick={backToMain} data-selection-translation-back="">{t('selectionBack')}</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(translation).catch((error) => {
                  setFailure({
                    message: failureMessageOf(error),
                  })
                })
              }}
              data-selection-translation-copy=""
            >
              {t('copy')}
            </Button>
          </div>
          {errorNode()}
        </MenuSurface>
      )}
      {panel === 'diff' && diff !== null && (
        <MenuSurface
          role="dialog"
          aria-label={clueSelectionLabel('rewrite')}
          className={clsx(css.panel, css.resultView)}
          style={{ width: panelWidth, maxHeight: availableHeight, borderRadius: 'var(--dsw-radius-lg)' }}
          data-selection-diff-view=""
        >
          <div className={css.diff} data-selection-diff tabIndex={0}>
            {diffRows.map((row, index) => {
              const kind = row.kind === 'context'
                ? 'context'
                : row.kind === 'add' || (row.kind === 'mod' && row.oldLine === undefined)
                  ? 'add'
                  : 'del'
              return (
                <div key={index} className={clsx(css.diffRow, kind === 'del' && css.diffDel, kind === 'add' && css.diffAdd, kind === 'context' && css.diffContext)} data-diff-kind={kind}>
                  <span className={css.diffSign} aria-hidden="true">
                    {kind === 'del'
                      ? '-'
                      : kind === 'add'
                        ? '+'
                        : ' '}
                  </span>
                  <span className={css.diffText}>{row.text}</span>
                </div>
              )
            })}
          </div>
          <div className={css.resultFooter} data-selection-diff-footer>
            <Button variant="outline" size="sm" onClick={rejectDiff} data-selection-diff-reject="">{t('selectionReject')}</Button>
            <Button variant="primary" size="sm" onClick={acceptDiff} data-selection-diff-accept="">{t('selectionAccept')}</Button>
          </div>
          {errorNode()}
        </MenuSurface>
      )}
    </div>
  )
}

/** Props of the wrapper surface. */
interface ResourceSelectionActionsProps {
  readonly onInsert?: ClueSelectionInsertHandler
  readonly workspaceId: string
  readonly sessionId: string
  readonly resource: ClueClientResourceInput
  readonly children?: ReactNode
  readonly writable?: boolean
  /** Comments offer only translation and insertion, never source edits. */
  readonly comment?: boolean
}

/**
 * Wrap a rendered clue body/comments surface with the selection menu. The
 * wrapper is layout-neutral (`display: contents`); the first element child is
 * the observer surface, so a tab switch/collapse still dismisses the menu.
 */
export function ResourceSelectionActions(props: ResourceSelectionActionsProps): ReactNode {
  const { workspaceId, sessionId, resource, children, comment } = props
  const wrapperRef = useRef<HTMLDivElement>(null)
  const bridge = useClueSelectionActionContext()
  const onInsert = props.onInsert ?? bridge?.onInsert
  const target: ClueSelectionActionTarget = {
    workspaceId,
    sessionId,
    resource,
    ...(props.writable === undefined
      ? {}
      : { writable: props.writable }),
    ...(comment === undefined
      ? {}
      : { comment }),
    ...(onInsert === undefined
      ? {}
      : { onInsert }),
  }
  const popup = useSelectionPopup({
    onCommit: () => undefined,
    getSurface: () => {
      const wrapper = wrapperRef.current
      const first = wrapper?.firstElementChild
      return first instanceof HTMLElement
        ? first
        : wrapper
    },
  })

  const settings = useSelectionMenuSettings()
  const capture = (point?: MouseEvent<HTMLDivElement>): boolean => {
    if (!settings.enabled)
      return false
    const wrapper = wrapperRef.current
    const selection = window.getSelection()
    if (wrapper === null || selection === null || selection.isCollapsed
      || selection.anchorNode === null || selection.focusNode === null) {
      if (point === undefined)
        popup.hide()
      return false
    }
    if (!wrapper.contains(selection.anchorNode) || !wrapper.contains(selection.focusNode)) {
      if (point === undefined)
        popup.hide()
      return false
    }
    const text = selection.toString()
    if (text.trim() === '') {
      if (point === undefined)
        popup.hide()
      return false
    }
    const range = selection.getRangeAt(0)
    const rect = typeof range.getBoundingClientRect === 'function'
      ? range.getBoundingClientRect()
      : { left: 0, top: 0, bottom: 0, width: 0 }
    if (point !== undefined && point.button !== 0 && !Array.from(range.getClientRects()).some(box =>
      point.clientX >= box.left && point.clientX <= box.right && point.clientY >= box.top && point.clientY <= box.bottom)) {
      return false
    }
    const anchorTop = point?.clientY ?? rect.top
    const anchorBottom = point?.clientY ?? rect.bottom
    popup.show(text, point?.clientX ?? rect.left + rect.width / 2, anchorTop, text, anchorBottom)
    return true
  }

  return createElement(
    TargetContext.Provider,
    { value: target },
    createElement(
      'div',
      {
        'ref': wrapperRef,
        'className': css.surface,
        'data-clue-selection-surface': '',
        'onMouseUp': (event: MouseEvent<HTMLDivElement>) => {
          if (event.button === 0)
            capture()
        },
        'onKeyUp': () => { capture() },
        'onContextMenu': (event: MouseEvent<HTMLDivElement>) => {
          if (!capture(event))
            return
          event.preventDefault()
          event.stopPropagation()
        },
      },
      children,
    ),
    popup.popup === null
      ? null
      : createPortal(
          createElement(SelectionActionMenu, {
            workspaceId,
            sessionId,
            resource,
            writable: props.writable,
            selection: popup.popup.selection,
            insert: popup.popup.insert,
            ...(comment === undefined
              ? {}
              : { comment }),
            left: popup.popup.left,
            top: popup.popup.top,
            bottom: popup.popup.bottom,
            ...(onInsert === undefined
              ? {}
              : { onInsert }),
            onClose: () => { popup.hide() },
            containerRef: popup.popupRef,
          }),
          document.body,
        ),
  )
}

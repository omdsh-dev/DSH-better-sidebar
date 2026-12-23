import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react'
import { FileTypeIcon, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * The plugin's GLOBAL UI atoms — the one place the files page, the changes
 * page, the tasks page and every future page take their row chrome, badges,
 * state lines and confirmations from.
 *
 * Why they exist: the repo carried 14 duplicated empty/error/hint classes
 * across four stylesheets (two of them byte-identical), two copies of the
 * Cancel/Confirm modal, five icon-button recipes (including a class-NAME
 * collision: `.iconButton` was a 28px circle in one sheet and a 24px square
 * in another) and five chip/toggle recipes. These components own those
 * pictures ONCE, cut to the plugin's native scale (see
 * `docs/plans/2026-09-27-files-changes-uiux.md` §1): 12px body, 11px meta,
 * 28px controls/rows, 2/3/4/8px radii, one accent.
 *
 * Skin contract: every paint comes from `kit.module.css` and resolves to a
 * `--dsw-*` / `--ds-*` token (`tests/theme.spec.ts` scans the sheet).
 */
import { forwardRef } from 'react'
import design from './design.module.css'
import css from './kit.module.css'
import { LoadingIndicator } from './loading-indicator.tsx'

interface DataAttributes { readonly [key: `data-${string}`]: string | number | boolean | undefined }

/** Props of {@link IconButton}. */
export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'size'> & DataAttributes & {
  icon: ReactNode
  /** Accessible name; also the default hover title. */
  label: string
  title?: string
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  size?: 'xs' | 'sm' | 'md'
  active?: boolean
  disabled?: boolean
  danger?: boolean
  className?: string | undefined
}

/**
 * A 32px (`md`), 26px (`sm`), or 20px (`xs`) square glyph button — the ONE
 * icon button of the plugin. Callers that need a pressed state pass `active`;
 * the danger tone only recolors the glyph/hover, never the geometry.
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>((props, ref): ReactNode => {
  const { icon, label, title, onClick, size = 'md', active, disabled, danger, className, ...nativeProps } = props
  return (
    <button
      {...nativeProps}
      ref={ref}
      type="button"
      data-size={size}
      className={clsx(
        css.iconButton,
        size === 'xs'
          ? css.iconButtonXs
          : size === 'sm'
            ? css.iconButtonSm
            : css.iconButtonMd,
        active === true && css.iconButtonActive,
        danger === true && css.iconButtonDanger,
        className,
      )}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      aria-pressed={active ?? nativeProps['aria-pressed']}
      onClick={(event) => { onClick(event) }}
    >
      {icon}
    </button>
  )
})

/** Props of {@link ActionButton}. */
export type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & DataAttributes & {
  variant?: 'outline' | 'primary' | 'ghost' | 'link'
  busy?: boolean
  size?: 'xs' | 'sm' | 'md'
  danger?: boolean
}

/** A shared text action. Busy actions keep their label and width while waiting. */
export const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(({
  variant = 'outline',
  busy,
  disabled,
  className,
  children,
  type = 'button',
  size = 'md',
  danger,
  ...props
}, ref): ReactNode => {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      data-variant={variant}
      data-size={size}
      className={clsx(
        css.button,
        variant === 'primary' && css.buttonPrimary,
        variant === 'ghost' && css.buttonGhost,
        variant === 'link' && css.buttonLink,
        size === 'xs' && css.buttonXs,
        size === 'sm' && css.buttonSm,
        danger && css.confirmDanger,
        className,
      )}
    >
      {busy && <span className={css.buttonSpinner} aria-hidden={true}><LoadingIndicator inline size={14} label="" role="presentation" /></span>}
      <span className={css.buttonLabel}>{children}</span>
    </button>
  )
})

/**
 * A small toggle chip (filters, list switches). `count` renders as a trailing
 * figure in the meta rung; the chip's rest / hover / selected states are three
 * different pictures (a bare fill swap reads as hover).
 */
export function Chip(props: {
  children: ReactNode
  active?: boolean
  count?: number
  title?: string
  disabled?: boolean
  onClick: () => void
  className?: string | undefined
} & DataAttributes): ReactNode {
  const { children, active, count, title, disabled, onClick, className, ...data } = props
  return (
    <button
      {...data}
      type="button"
      className={clsx(css.chip, active === true && css.chipActive, className)}
      data-active={active === true
        ? 'true'
        : undefined}
      aria-pressed={active === true}
      title={title}
      disabled={disabled}
      onClick={() => { onClick() }}
    >
      <span className={css.chipLabel}>{children}</span>
      {count !== undefined && <span className={css.chipCount}>{count}</span>}
    </button>
  )
}

/**
 * Props of {@link FileAttachmentChip}.
 */
export interface FileAttachmentChipProps {
  /** File name shown as the chip's title. */
  readonly name: string
  /** Human-readable size ("312 KB"); omitted when the host cannot know it. */
  readonly size?: string
  /** Path that picks the host's file-type glyph; defaults to `name`. */
  readonly path?: string
  /** Native tooltip, typically the attachment's full path. */
  readonly title?: string
  /** The message still names the attachment but it can no longer be resolved. */
  readonly unavailable?: boolean
  readonly className?: string | undefined
}

/**
 * The ONE static file attachment: the host's file-type glyph, the name and the
 * size on the same 22px band as {@link Chip}. It is a picture, not a control —
 * there is no button, no hover, no focus — because an attachment inside a
 * message is data the reader reads, unlike the filter chips that act.
 */
export function FileAttachmentChip(props: FileAttachmentChipProps): ReactNode {
  const { name, size, path, title, unavailable, className } = props
  return (
    <span
      className={clsx(css.fileChip, className)}
      title={title}
      {...(unavailable === true
        ? { 'data-unavailable': 'true' }
        : {})}
    >
      <span className={css.fileChipIcon} aria-hidden="true"><FileTypeIcon path={path ?? name} size={16} /></span>
      <span className={css.fileChipName}>{name}</span>
      {size !== undefined && <span className={css.fileChipSize}>{size}</span>}
    </span>
  )
}

/**
 * The ONE download affix: a real anchor carrying `download`, so the file goes
 * to disk instead of opening a tab. `button` is the bordered pill a fallback
 * pane offers as its way out; `inline` is the underlined escape hatch a notice
 * bar puts beside its sentence. Four surfaces cut this recipe by hand before
 * (binary download, media fallback, PDF toolbar, large-file notice).
 *
 * One branch lives here rather than at the five call sites: an INSTALLED
 * client (the home-screen PWA, mostly iPhone) has no download manager, so
 * the anchor navigation below gets eaten by the system's file page
 * (WebKit Bug 290847) or does nothing at all — the dsh page is gone either
 * way. There the bytes go to the OS share sheet instead (Save to Files /
 * AirDrop / any app) and the page stays put. Every other display — browser
 * tab, desktop — keeps this exact anchor navigation: the click event is not
 * even touched.
 */
export function DownloadLink(props: {
  href: string
  children: ReactNode
  variant?: 'button' | 'inline'
  className?: string | undefined
}): ReactNode {
  const { href, children, variant = 'button', className } = props
  return (
    <a
      className={clsx(css.downloadLink, variant === 'inline' && css.downloadLinkInline, className)}
      href={href}
      download
      onClick={(event) => {
        // Not installed: do not touch the event — the browser's own download
        // stays byte-for-byte what it was.
        if (!isStandaloneClient())
          return
        // Installed: block the navigation that iOS eats, and hand the bytes
        // to the share sheet INSTEAD (the handler starts the chain
        // synchronously, so the sheet keeps the tap's activation).
        event.preventDefault()
        void shareFileFromUrl(href)
      }}
    >
      {children}
    </a>
  )
}

/**
 * Whether this is an INSTALLED (standalone) client. Two signals, one is
 * enough: `display-mode: standalone` (Android / desktop installs) and the
 * iOS-only `navigator.standalone`. Deliberately NOT guessed from the UA:
 * the UA does not carry the install state at all (iPadOS desktop mode and
 * wrapped browsers get it wrong both ways), and guessing wrong in EITHER
 * direction changes a working download into a possibly blocked share. A
 * missing or throwing `matchMedia` means "not installed" — the old anchor.
 */
function isStandaloneClient(): boolean {
  if (typeof window.matchMedia !== 'function')
    return false
  try {
    const nav = window.navigator as Navigator & { standalone?: boolean }
    return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
  }
  catch {
    return false
  }
}

/** The file name the shared File carries: the download route's `path` param. */
function downloadNameOf(url: string): string {
  try {
    const raw = new URL(url).searchParams.get('path') ?? new URL(url).pathname
    const at = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'))
    return at === -1
      ? raw
      : raw.slice(at + 1)
  }
  catch {
    return 'download'
  }
}

/** The original exit, kept byte-for-byte: click a hidden anchor, remove it. */
function downloadThroughAnchor(url: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

/**
 * fetch → File → the OS share sheet. Three rules, each learned on a real
 * iPhone:
 *  - when the sheet cannot be produced (no `canShare` capability, a failed
 *    fetch, a throwing `share`) fall back to the SAME anchor download —
 *    `fallbackOnce` lands it EXACTLY once, so nothing ever downloads twice;
 *  - the user closing the sheet (AbortError) is a normal gesture: stay
 *    silent — no fallback, no error, no notice;
 *  - only `fetch` and the body read are awaited, so the sheet still keeps
 *    the tap's transient activation (any extra await hides the sheet).
 */
async function shareFileFromUrl(url: string): Promise<void> {
  let fellBack = false
  const fallbackOnce = (): void => {
    if (fellBack)
      return
    fellBack = true
    downloadThroughAnchor(url)
  }
  try {
    // Ask the capability BEFORE spending the fetch: a platform that cannot
    // hand a File to its sheet (older iOS, some desktop browsers) goes
    // straight back to the anchor, in silence.
    if (typeof navigator.canShare !== 'function'
      || !navigator.canShare({
        files: [
          new File([
            new Blob([]),
          ], 'probe.bin'),
        ],
      })) {
      fallbackOnce()
      return
    }
    const response = await fetch(url)
    if (!response.ok) {
      fallbackOnce()
      return
    }
    const blob = await response.blob()
    const file = new File([blob], downloadNameOf(url), { type: blob.type || 'application/octet-stream' })
    // Re-check with the REAL file: platforms narrow the answer once the
    // name and type are known.
    if (!navigator.canShare({
        files: [file],
      })) {
      fallbackOnce()
      return
    }
    await navigator.share({
      files: [file],
    })
  }
  catch (error) {
    if ((error as { name?: string } | undefined)?.name === 'AbortError')
      return
    fallbackOnce()
  }
}

/**
 * The single-file download entry every surface shares: not installed → the
 * anchor navigation, untouched; installed → the share chain above, whose
 * fallback IS that anchor. Callers pass a `downloadUrl(...)` href.
 */
export function downloadOrShareFile(url: string): void {
  if (!isStandaloneClient()) {
    downloadThroughAnchor(url)
    return
  }
  void shareFileFromUrl(url)
}

/**
 * A 28px section band: a label (with an optional count) that may carry ONE
 * trailing action. The hairline under it is the page's only section divider.
 */
export function SectionHeader(props: {
  label: ReactNode
  count?: number
  action?: ReactNode
  className?: string | undefined
  children?: ReactNode
}): ReactNode {
  return (
    <div className={clsx(css.sectionHeader, props.className)}>
      <span className={css.sectionLabel}>{props.label}</span>
      {props.count !== undefined && <span className={css.sectionCount}>{props.count}</span>}
      {props.children}
      {props.action !== undefined && <span className={css.sectionAction}>{props.action}</span>}
    </div>
  )
}

/**
 * The plugin's state lines: empty / loading / error / warn / hint.
 * `tone` picks the geometry (`page` = centered 16px block, `well` = the
 * compact 4/12/8 line inside a list, `inline` = 10px micro copy).
 */
export function Notice(props: {
  kind: 'empty' | 'loading' | 'error' | 'warn' | 'hint'
  tone?: 'page' | 'well' | 'inline'
  role?: string
  className?: string | undefined
  children: ReactNode
}): ReactNode {
  const tone = props.tone ?? 'well'
  if (props.kind === 'loading') {
    return (
      <LoadingIndicator
        label={props.children}
        inline={tone === 'inline'}
        centered={tone === 'page'}
        role={props.role}
        className={clsx(css.notice, tone === 'page'
          ? css.noticePage
          : tone === 'inline'
            ? css.noticeInline
            : css.noticeWell, css.noticeHint, props.className)}
      />
    )
  }
  return (
    <div
      className={clsx(css.notice, tone === 'page'
        ? css.noticePage
        : tone === 'inline'
          ? css.noticeInline
          : css.noticeWell, props.kind === 'error' && css.noticeError, props.kind === 'warn' && css.noticeWarn, props.kind === 'hint' && css.noticeHint, props.className)}
      data-kind={props.kind}
      role={props.role ?? (props.kind === 'error'
        ? 'alert'
        : undefined)}
    >
      {props.children}
    </div>
  )
}

/** Props of {@link Dialog}. */
export interface DialogProps {
  readonly open: boolean
  readonly title: string
  readonly description?: string
  readonly closeLabel: string
  readonly busy?: boolean
  readonly size?: 'sm' | 'md' | 'lg'
  readonly tone?: 'warning'
  readonly header?: ReactNode
  readonly footer?: ReactNode
  readonly className?: string | undefined
  readonly contentClassName?: string | undefined
  readonly onClose: () => void
  readonly children?: ReactNode
}

/**
 * The ONE flat Linear modal shell of Better Sidebar: shares the exact token
 * chrome, 1px hairline border, gutter spacing and footer separator of
 * {@link ConfirmDialog}, without requiring raw host `Modal` + ad-hoc styles.
 */
export function Dialog({
  open,
  title,
  description,
  closeLabel,
  busy,
  size,
  tone,
  header,
  footer,
  className,
  contentClassName,
  onClose,
  children,
}: DialogProps): ReactNode {
  return (
    <Modal
      open={open}
      onClose={() => {
        if (busy !== true)
          onClose()
      }}
      backdropBlur={false}
      title={title}
      tone={tone}
      className={clsx(
        design.surface,
        css.confirmDialog,
        size === 'sm' && css.dialogSm,
        size === 'md' && css.dialogMd,
        size === 'lg' && css.dialogLg,
        className,
      )}
      contentClassName={clsx(css.confirmContent, contentClassName)}
      closeLabel={closeLabel}
      footer={footer}
    >
      <div className={css.dialogBody}>
        {header}
        {description !== undefined && <p className={css.confirmDesc}>{description}</p>}
        {children}
      </div>
    </Modal>
  )
}

/**
 * The ONE confirmation dialog: a quiet single-question body and a
 * Cancel/Confirm footer, with `busy` locking both actions while the action
 * runs. Destructive callers pass `danger` so the primary button reads as one.
 */
export function ConfirmDialog(props: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}): ReactNode {
  return (
    <Modal
      open={props.open}
      onClose={() => {
        if (!props.busy)
          props.onClose()
      }}
      backdropBlur={false}
      title={props.title}
      className={clsx(design.surface, css.confirmDialog)}
      contentClassName={css.confirmContent}
      closeLabel={props.cancelLabel}
      footer={(
        <>
          <ActionButton className={css.confirmAction} disabled={props.busy} onClick={props.onClose}>{props.cancelLabel}</ActionButton>
          <ActionButton className={css.confirmAction} danger={props.danger} variant="primary" busy={props.busy} onClick={props.onConfirm}>{props.confirmLabel}</ActionButton>
        </>
      )}
    >
      <p className={css.confirmDesc}>{props.description}</p>
    </Modal>
  )
}

/**
 * The status vocabulary shared by git rows, session-op rows, diff kinds, and
 * semantic badges (`business` / `success` / `warn` / `error`).
 * `neutral` is the fallback for a kind the caller has no tone for.
 */
export type StatusTone
  = | 'modified' | 'added' | 'deleted' | 'untracked' | 'renamed'
    | 'conflict' | 'read' | 'write' | 'edit' | 'neutral'
    | 'business' | 'success' | 'warn' | 'error'

/** A compact status badge: a git letter, an op kind, a diff tag, or a soft semantic status pill. */
export function StatusBadge(props: {
  tone: StatusTone
  /** `plain` (default) is bare colored text; `soft` adds a quiet tinted badge fill. */
  surface?: 'plain' | 'soft'
  leading?: ReactNode
  title?: string
  className?: string | undefined
  children: ReactNode
}): ReactNode {
  return (
    <span
      className={clsx(css.statusBadge, props.surface === 'soft' && css.statusBadgeSoft, props.className)}
      data-tone={props.tone}
      title={props.title}
    >
      {props.leading !== undefined && <span className={css.statusBadgeLeading} aria-hidden="true">{props.leading}</span>}
      {props.children}
    </span>
  )
}

/**
 * DS Bot desktop primitive shims.
 *
 * The DSH Web client receives these atoms from the host's frozen module table
 * (`@deepseek-ai/dsh-client-ui-primitives/client`). DS Bot's own UI does not
 * mount that module table for `dsBot.ui` plugins, so the desktop bundle aliases
 * the package to this module. Icons keep the host artwork; the few composite
 * widgets provide self-contained DOM behavior on the desktop runtime.
 */
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactElement, ReactNode, RefObject } from 'react'
import clsx from 'clsx'
import { cloneElement, forwardRef, Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { writeClipboard } from './clipboard.ts'
import { MarkdownDelegateProvider, MarkdownText } from './markdown-text.tsx'
import css from './primitives.module.css'

export * from './icons.generated.tsx'
export { MarkdownDelegateProvider, MarkdownText, writeClipboard }

export interface IconProps {
  size?: number | undefined
  className?: string | undefined
}

export function Tooltip({ label, children, disabled }: {
  label: string | (() => string)
  children: ReactElement<{ title?: string }>
  disabled?: boolean
  side?: string
  align?: string
  delayMs?: number
  focusDelayMs?: number
  gap?: number
  portal?: boolean
  maxWidth?: number
  openOnClick?: boolean
  onlyWhenClipped?: boolean
  shortcutKeys?: readonly string[]
}): ReactNode {
  if (disabled === true || children === null || typeof children !== 'object')
    return children ?? null
  let resolved: string
  if (typeof label === 'function')
    resolved = label()
  else
    resolved = label
  if (!resolved)
    return children
  try {
    if (children.props.title !== undefined)
      return children
    return cloneElement(children, { title: resolved })
  }
  catch {
    return <span title={resolved}>{children}</span>
  }
}

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'outline' | 'toolbar'
  size?: 'md' | 'sm'
  icon?: ReactNode
}>(({ variant = 'ghost', size = 'md', icon, className, children, type = 'button', ...rest }, ref) => {
  let variantClass = css.button_ghost
  if (variant === 'primary')
    variantClass = css.button_primary
  else if (variant === 'outline')
    variantClass = css.button_outline
  else if (variant === 'toolbar')
    variantClass = css.button_toolbar
  let sizeClass = css.button_md
  if (size === 'sm')
    sizeClass = css.button_sm
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      data-control="button"
      data-variant={variant}
      data-size={size}
      className={clsx(css.button, variantClass, sizeClass, className)}
    >
      {icon === null || icon === undefined
        ? null
        : <span className={css.buttonIcon}>{icon}</span>}
      {children}
    </button>
  )
})

export function FileTypeIcon(props: { path?: string, kind?: string, size?: number, className?: string }): ReactNode {
  const size = props.size ?? 16
  const isFolder = props.kind === 'folder'
    || (props.kind === undefined && typeof props.path === 'string' && /[\\/]$/.test(props.path))
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={clsx(css.fileTypeIcon, props.className)}
      aria-hidden="true"
    >
      {isFolder
        ? <path d="M1.5 4.2c0-.6.5-1.1 1.1-1.1h3.2l1.4 1.6h6.2c.6 0 1.1.5 1.1 1.1v5.8c0 .6-.5 1.1-1.1 1.1H2.6c-.6 0-1.1-.5-1.1-1.1V4.2Z" />
        : (
            <>
              <path d="M3.5 1.8h5.2l3.3 3.3v9.1h-8.5V1.8Z" />
              <path d="M8.7 1.8v3.3h3.3" />
            </>
          )}
    </svg>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { noDrag?: boolean }>(({ className, ...rest }, ref) => {
  return <input {...rest} ref={ref} data-control="input" className={clsx(css.input, className)} />
})

export function StateDot({ state, size, className, appearance = 'dot' }: {
  state: 'done' | 'warning' | 'ongoing' | 'error' | 'idle'
  size?: number | undefined
  className?: string | undefined
  appearance?: 'dot' | 'step'
}): ReactNode {
  let edge = size ?? 10
  if (size === undefined && state === 'ongoing')
    edge = 14
  if (state === 'ongoing') {
    return (
      <span
        className={clsx(css.stateSpinner, className)}
        style={{ width: edge, height: edge }}
        data-state="ongoing"
        aria-hidden="true"
      />
    )
  }
  let baseClass = css.stateDot
  if (appearance === 'step')
    baseClass = css.stateStep
  return (
    <span
      className={clsx(baseClass, css[`state_${state}`], className)}
      style={{ width: edge, height: edge }}
      data-state={state}
      aria-hidden="true"
    />
  )
}

export function Tag({ tone = 'outline', className, children }: {
  tone?: string
  className?: string
  children?: ReactNode
}): ReactNode {
  return <span className={clsx(css.tag, className)} data-tone={tone}>{children}</span>
}

export function Pill({ active = false, className, children, onClick, ...rest }: {
  active?: boolean
  className?: string | undefined
  children?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>): ReactNode {
  if (onClick === undefined) {
    return <span className={clsx(css.pill, active && css.pillActive, className)}>{children}</span>
  }
  let type: ButtonHTMLAttributes<HTMLButtonElement>['type'] = 'button'
  if (rest.type !== undefined)
    type = rest.type
  return (
    <button
      {...rest}
      type={type}
      className={clsx(css.pill, css.pillInteractive, active && css.pillActive, className)}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function MenuSurface({ className, role = 'menu', children, ref: _ref, ...rest }: HTMLAttributes<HTMLDivElement> & {
  compact?: boolean
  component?: unknown
  ref?: unknown
}): ReactNode {
  return <div {...rest} role={role} className={clsx(css.menuSurface, className)}>{children}</div>
}

interface MenuItemLike {
  id: string
  label?: ReactNode
  disabled?: boolean
  icon?: ReactNode
  danger?: boolean
  type?: 'separator' | 'label'
  text?: string
  shortcut?: { keys: readonly string[], aria?: string | undefined }
  submenu?: readonly MenuItemLike[]
}

export function Menu({
  open,
  anchor,
  items = [],
  children,
  selectedId,
  selectedIds,
  onSelect,
  onClose,
  align = 'start',
  side = 'bottom',
  portal = false,
  compact = false,
  autoFocus: _autoFocus = false,
  anchorRef,
  anchorPoint,
  className,
  listClassName,
}: {
  open: boolean
  anchor?: ReactNode
  items?: readonly MenuItemLike[]
  children?: ReactNode
  selectedId?: string
  selectedIds?: readonly string[]
  onSelect?: (id: string) => void
  onClose?: () => void
  align?: 'start' | 'end'
  side?: 'top' | 'bottom'
  portal?: boolean
  compact?: boolean
  autoFocus?: boolean
  dense?: boolean
  anchorRef?: RefObject<HTMLElement | null>
  anchorPoint?: { x: number, y: number }
  minWidthFromAnchor?: boolean
  selected?: boolean
  className?: string
  listClassName?: string
  [key: string]: unknown
}): ReactNode {
  const ownRef = useRef<HTMLSpanElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number, top: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !portal)
      return
    const compute = (): void => {
      if (anchorPoint !== undefined) {
        setPosition({ left: anchorPoint.x, top: anchorPoint.y })
        return
      }
      const target = anchorRef?.current ?? ownRef.current?.querySelector<HTMLElement>('button, [role="button"], *') ?? ownRef.current
      const rect = target?.getBoundingClientRect()
      if (rect === undefined) {
        setPosition({ left: 8, top: 8 })
        return
      }
      const width = listRef.current?.offsetWidth ?? 200
      let left = rect.left
      if (align === 'end')
        left = Math.max(8, rect.right - width)
      let top = rect.bottom + 4
      if (side === 'top')
        top = Math.max(8, rect.top - (listRef.current?.offsetHeight ?? 160) - 4)
      setPosition({ left, top })
    }
    compute()
    window.addEventListener('resize', compute)
    return () => window.removeEventListener('resize', compute)
  }, [
    open,
    portal,
    anchorPoint?.x,
    anchorPoint?.y,
    align,
    side,
    anchorRef,
  ])

  useEffect(() => {
    if (!open)
      return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node))
        return
      if (listRef.current?.contains(target) === true || ownRef.current?.contains(target) === true)
        return
      onClose?.()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape')
        onClose?.()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onClose])

  const selectedSet = new Set<string>()
  if (selectedId !== undefined)
    selectedSet.add(selectedId)
  for (const id of selectedIds ?? []) selectedSet.add(id)

  const list = (
    <div
      ref={listRef}
      className={clsx(css.menuList, compact && css.menuCompact, listClassName)}
      role="menu"
    >
      {items.map((entry) => {
        if (entry.type === 'separator')
          return <div key={entry.id} className={css.menuSeparator} role="separator" />
        if (entry.type === 'label')
          return <div key={entry.id} className={css.menuLabel}>{entry.text ?? entry.label}</div>
        const selected = selectedSet.has(entry.id)
        const row = (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={clsx(css.menuItem, entry.danger && css.menuItemDanger, selected && css.menuItemSelected)}
            disabled={entry.disabled === true}
            aria-checked={selected || undefined}
            onClick={() => {
              if (entry.disabled === true)
                return
              onSelect?.(entry.id)
            }}
          >
            {entry.icon === undefined
              ? null
              : <span className={css.menuItemIcon}>{entry.icon}</span>}
            <span className={css.menuItemLabel}>{entry.label}</span>
            {entry.shortcut === undefined
              ? null
              : <span className={css.menuShortcut}>{entry.shortcut.keys.join('+')}</span>}
          </button>
        )
        if (entry.submenu === undefined || entry.submenu.length === 0)
          return row
        return (
          <Fragment key={entry.id}>
            {row}
            {entry.submenu.map(sub => (
              <button
                key={`${entry.id}:${sub.id}`}
                type="button"
                role="menuitem"
                className={clsx(css.menuItem, css.menuSubItem)}
                disabled={sub.disabled === true}
                onClick={() => {
                  if (sub.disabled !== true)
                    onSelect?.(sub.id)
                }}
              >
                {sub.icon === undefined
                  ? null
                  : <span className={css.menuItemIcon}>{sub.icon}</span>}
                <span className={css.menuItemLabel}>{sub.label}</span>
              </button>
            ))}
          </Fragment>
        )
      })}
      {children}
    </div>
  )

  if (!open) {
    return <span ref={ownRef} className={clsx(css.menuAnchor, className)}>{anchor}</span>
  }
  if (portal) {
    let left = -9999
    let top = -9999
    if (position !== null) {
      left = position.left
      top = position.top
    }
    return (
      <>
        <span ref={ownRef} className={clsx(css.menuAnchor, className)}>{anchor}</span>
        {createPortal(
          <div
            className={css.menuPortal}
            style={{ left, top }}
            onMouseDown={(event) => {
              event.stopPropagation()
            }}
          >
            {list}
          </div>,
          document.body,
        )}
      </>
    )
  }
  let popoverClass = css.menuPopoverBottom
  if (side === 'top')
    popoverClass = css.menuPopoverTop
  let alignClass = css.menuPopoverStart
  if (align === 'end')
    alignClass = css.menuPopoverEnd
  return (
    <span
      ref={ownRef}
      className={clsx(css.menuAnchor, className)}
      style={{ position: 'relative', display: 'inline-flex' }}
    >
      {anchor}
      <div className={clsx(css.menuPopover, popoverClass, alignClass)}>{list}</div>
    </span>
  )
}

export function Modal({
  open,
  onClose,
  title,
  tone,
  description,
  children,
  footer,
  className,
  contentClassName,
  closeLabel,
  headless = false,
}: {
  open: boolean
  onClose: () => void
  title: string
  tone?: 'warning'
  description?: string
  children?: ReactNode
  footer?: ReactNode
  className?: string
  contentClassName?: string
  closeLabel?: string
  headless?: boolean
  backdropBlur?: boolean
  shortcutModal?: string
  onKeyDownCapture?: (event: unknown) => void
}): ReactNode {
  useEffect(() => {
    if (!open)
      return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape')
        onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])
  if (!open || typeof document === 'undefined')
    return null
  let dialogClass = css.modalDialog
  if (tone === 'warning')
    dialogClass = clsx(css.modalDialog, css.modalWarning)
  return createPortal(
    <div className={css.modalRoot} role="presentation">
      <div className={css.modalMask} aria-hidden="true" onClick={onClose} />
      <div
        className={clsx(dialogClass, className)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        {headless
          ? children
          : (
              <>
                <div className={clsx(css.modalContent, contentClassName)}>
                  <div className={css.modalHeader}>
                    <h2 className={css.modalTitle}>{title}</h2>
                    <button
                      type="button"
                      className={css.modalClose}
                      aria-label={closeLabel ?? 'Close'}
                      onClick={onClose}
                    >
                      ×
                    </button>
                  </div>
                  {description !== undefined && description !== ''
                    ? <p className={css.modalDescription}>{description}</p>
                    : null}
                  {children !== undefined
                    ? <div className={css.modalBody}>{children}</div>
                    : null}
                </div>
                {footer !== undefined
                  ? <div className={css.modalFooter}>{footer}</div>
                  : null}
              </>
            )}
      </div>
    </div>,
    document.body,
  )
}

export function JsonTree({ data, label, className }: {
  data: unknown
  label?: string
  labels?: unknown
  copyable?: boolean
  expandTopLevel?: boolean
  className?: string
}): ReactNode {
  let text: string
  try {
    text = JSON.stringify(data, null, 2) ?? String(data)
  }
  catch {
    text = String(data)
  }
  return <pre className={clsx(css.jsonTree, className)} aria-label={label}>{text}</pre>
}

export function TerminalBlock({ command, output, running, className }: {
  command?: string
  cwd?: string
  home?: string
  output?: string
  exitCode?: number | null
  signal?: string
  running?: boolean
  background?: boolean
  maxLines?: number
  copyText?: string
  runStateDot?: boolean
  className?: string
  labels?: unknown
}): ReactNode {
  const hasCommand = command !== undefined
  const hasOutput = output !== undefined && output !== ''
  return (
    <div className={clsx(css.terminalBlock, className)} data-running={running === true || undefined}>
      {hasCommand
        ? (
            <div className={css.terminalCommand}>
              {`$ ${command ?? ''}`}
            </div>
          )
        : null}
      {hasOutput
        ? <pre className={css.terminalOutput}>{output}</pre>
        : null}
    </div>
  )
}

export function useDismissOnOutsidePointer(
  root: RefObject<HTMLElement | null>,
  open: boolean,
  setOpen: (open: boolean) => void,
  portal?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open)
      return
    const closeOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node
        && root.current?.contains(event.target) !== true
        && portal?.current?.contains(event.target) !== true) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [root, open, setOpen, portal])
}

/** Expose a stable id helper for shim consumers that need one. */
export function useStableId(prefix = 'dsh'): string {
  const id = useId()
  return `${prefix}-${id.replace(/[^\w-]/g, '')}`
}

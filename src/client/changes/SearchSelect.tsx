/**
 * A dropdown you can type into.
 *
 * The closed control shows the current choice exactly like a select does;
 * focusing it opens the SAME option list plus a query, and every keystroke
 * narrows that list instead of making the reader scroll a long menu (branches,
 * author identities and repository roots all grow without bound). The list is
 * still a list — every option is one click away — so this is the select
 * contract plus filtering, not a replacement for it.
 *
 * The open list is PORTALLED to the document body and positioned in viewport
 * coordinates. Inside the side panel an in-flow dropdown inherits the host's
 * clipped, composited and reflowing ancestors: the rows paint in the right
 * place but real pointer input keeps hit-testing whatever sits at that point in
 * the host layer, so a press landed on the input wrapper instead of the row
 * (reproduced end-to-end in the mount lane, invisible to `elementFromPoint`).
 * A body-level fixed list is hit-tested against the viewport, the same reason
 * the host renders its own menus through a portal.
 *
 * Typing never commits a free-form value: only a listed option can be chosen,
 * because the callers pass these values straight to git (a branch ref, a
 * commit identity, a repository root) where an invented string is an error
 * rather than a filter. Deleting the query back to empty is the one edit that
 * has a listed destination: when the caller offers the empty row, the filter
 * itself is cleared (the menu stays open for a fresh search). Without that,
 * the old choice stayed applied while its label reappeared as the placeholder,
 * which read as the text being restored.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { t } from '../locales.ts'
import css from './search-select.module.css'

/** One row of the dropdown; `label` is what the reader sees and searches. */
export interface SearchSelectOption {
  readonly value: string
  readonly label: string
  readonly disabled?: boolean
  /** Tooltip for the row and for the closed control (repo roots use it). */
  readonly title?: string
}

export interface SearchSelectProps {
  /** The committed option value; '' is the caller's "everything" row. */
  readonly value: string
  readonly options: readonly SearchSelectOption[]
  readonly onChange: (value: string) => void
  readonly ariaLabel: string
  /** Label of the `''` row; without it the empty value is not offered. */
  readonly emptyLabel?: string
  readonly disabled?: boolean
  /** Sizing class for the WRAPPER (callers keep their own row layout). */
  readonly className?: string
}

/** Where the portalled list goes, in viewport coordinates. */
interface Anchor {
  readonly left: number
  readonly top: number
  readonly width: number
}

/**
 * Render the filtering dropdown.
 * @param props - committed value, option list and the caller's change callback.
 * @returns the combobox and, while open, its filtered listbox.
 */
export function SearchSelect({ value, options, onChange, ariaLabel, emptyLabel, disabled, className }: SearchSelectProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const listId = useId()

  const rows: readonly SearchSelectOption[] = emptyLabel === undefined
    ? options
    : [{ value: '', label: emptyLabel }, ...options]
  const selected = rows.find(row => row.value === value)
  const display = selected?.label ?? value

  // Filtering matches BOTH the label and the raw value: a branch reads
  // "topic" in the list but its value is "refs/heads/topic", and an author's
  // value carries the address the reader may type instead of the name.
  const needle = query.trim().toLowerCase()
  const shown = needle === ''
    ? rows
    : rows.filter(row => row.label.toLowerCase().includes(needle) || row.value.toLowerCase().includes(needle))

  useEffect(() => {
    // A locked control must not keep a stale menu open.
    if (disabled === true) setOpen(false)
  }, [disabled])

  // The list is fixed to the viewport, so a scroll that MOVES this control
  // (or a resize) invalidates the anchor; closing is honest, re-measuring on
  // every frame is not. Scrolling inside the list is the reader browsing a
  // long branch / author / root list, and scrolling an unrelated pane (the
  // conversation auto-scrolling while the agent runs a command, the diff
  // view, …) leaves the input exactly where it was. Those must not close the
  // menu: the capture listener on `document` sees every scroll, so only the
  // page or an ancestor of the host can move the anchor.
  useEffect(() => {
    if (!open) return
    const dismiss = (): void => { setOpen(false); setQuery('') }
    const onScroll = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Node)) { dismiss(); return }
      if (list.current?.contains(target) === true || host.current?.contains(target) === true) return
      if (host.current === null || target.contains(host.current) === false) return
      dismiss()
    }
    window.addEventListener('resize', dismiss)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', dismiss)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  // A press anywhere else closes the menu; a press on a row is left to the
  // row's own handler, which commits before any focus shift can unmount it.
  useEffect(() => {
    if (!open) return
    const onPress = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (target !== null && (host.current?.contains(target) === true || list.current?.contains(target) === true)) return
      setOpen(false)
      setQuery('')
    }
    document.addEventListener('mousedown', onPress, true)
    return () => document.removeEventListener('mousedown', onPress, true)
  }, [open])

  const openMenu = (): void => {
    if (disabled === true) return
    const box = input.current?.getBoundingClientRect()
    if (box !== undefined) setAnchor({ left: box.left, top: box.bottom + 2, width: box.width })
    setQuery('')
    setActive(Math.max(0, rows.findIndex(row => row.value === value)))
    setOpen(true)
  }
  const closeMenu = (): void => {
    setOpen(false)
    setQuery('')
  }
  const commit = (row: SearchSelectOption): void => {
    if (row.disabled === true) return
    closeMenu()
    input.current?.focus()
    if (row.value !== value) onChange(row.value)
  }
  const step = (delta: number): void => {
    if (shown.length === 0) return
    setActive(current => {
      const next = current + delta
      if (next < 0) return 0
      return next >= shown.length ? shown.length - 1 : next
    })
  }

  return (
    <div ref={host} className={clsx(css.root, className)} data-search-select
      data-open={open ? 'true' : undefined}
      onBlur={event => {
        // Focus moving to a row (or out of the control entirely) both end here.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) closeMenu()
      }}>
      <input ref={input} type="text" role="combobox" className={css.input}
        aria-label={ariaLabel} aria-expanded={open} aria-controls={listId}
        aria-autocomplete="list" autoComplete="off" spellCheck={false}
        aria-activedescendant={open && shown.length > 0 ? `${listId}-${active}` : undefined}
        disabled={disabled} title={selected?.title ?? display}
        // An open field is a SEARCH, not a second copy of the choice. Using the
        // choice as its placeholder made a cleared query look like the old
        // value had come back — the reader cleared the text and the branch
        // name reappeared under the caret. The prompt is the control's own
        // (translated) label instead; the selected row still shows in the list.
        placeholder={open ? ariaLabel : undefined}
        // The closed control IS the current choice; opening swaps in the query
        // so the reader can start typing without deleting the selection first.
        value={open ? query : display}
        onFocus={openMenu}
        onClick={() => { if (!open) openMenu() }}
        onChange={event => {
          if (!open) openMenu()
          const next = event.target.value
          setQuery(next)
          setActive(0)
          // Empty is not a free-form value: the caller's `''` row is the
          // "everything" choice, so clearing the search clears the filter.
          if (next === '' && value !== '' && emptyLabel !== undefined) onChange('')
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!open) { openMenu(); return }
            step(event.key === 'ArrowDown' ? 1 : -1)
            return
          }
          if (event.key === 'Enter' && open) {
            event.preventDefault()
            const row = shown[active]
            if (row !== undefined) commit(row)
            return
          }
          if (event.key === 'Escape' && open) {
            event.preventDefault()
            event.stopPropagation()
            closeMenu()
          }
        }} />
      {open && anchor !== null && createPortal(
        <ul id={listId} ref={list} className={css.list} role="listbox" aria-label={ariaLabel}
          style={{ left: anchor.left, top: anchor.top, width: anchor.width }}>
          {shown.length === 0 && <li className={css.none} role="presentation">{t('filterNoMatch')}</li>}
          {shown.map((row, index) => (
            <li key={row.value} id={`${listId}-${index}`} role="option" className={css.option}
              data-active={index === active ? 'true' : undefined}
              aria-selected={row.value === value}
              aria-disabled={row.disabled === true ? 'true' : undefined}
              title={row.title ?? row.label}
              // Commit on the PRESS, not the click: the host pane may move
              // focus on mousedown (it does), and our blur handler would then
              // drop the list before a click could land. Pressing first also
              // keeps focus in the query field while the pointer is down.
              onMouseDown={event => { event.preventDefault(); commit(row) }}
              onMouseEnter={() => { setActive(index) }}
              onClick={() => { if (open) commit(row) }}>
              {row.label}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  )
}

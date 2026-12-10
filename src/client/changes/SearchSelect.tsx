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
 * Typing never commits a free-form value: only a listed option can be chosen,
 * because the callers pass these values straight to git (a branch ref, a
 * commit identity, a repository root) where an invented string is an error
 * rather than a filter.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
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

/**
 * Render the filtering dropdown.
 * @param props - committed value, option list and the caller's change callback.
 * @returns the combobox and, while open, its filtered listbox.
 */
export function SearchSelect({ value, options, onChange, ariaLabel, emptyLabel, disabled, className }: SearchSelectProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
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

  const openMenu = (): void => {
    if (disabled === true) return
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
        placeholder={open ? display : undefined}
        // The closed control IS the current choice; opening swaps in the query
        // so the reader can start typing without deleting the selection first.
        value={open ? query : display}
        onFocus={openMenu}
        onClick={() => { if (!open) openMenu() }}
        onChange={event => {
          if (!open) openMenu()
          setQuery(event.target.value)
          setActive(0)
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
      {open && (
        <ul id={listId} className={css.list} role="listbox" aria-label={ariaLabel}>
          {shown.length === 0 && <li className={css.none} role="presentation">{t('filterNoMatch')}</li>}
          {shown.map((row, index) => (
            <li key={row.value} id={`${listId}-${index}`} role="option" className={css.option}
              data-active={index === active ? 'true' : undefined}
              aria-selected={row.value === value}
              aria-disabled={row.disabled === true ? 'true' : undefined}
              title={row.title ?? row.label}
              // Keep focus in the query field so typing survives the click.
              onMouseDown={event => { event.preventDefault() }}
              onMouseEnter={() => { setActive(index) }}
              onClick={() => { commit(row) }}>
              {row.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

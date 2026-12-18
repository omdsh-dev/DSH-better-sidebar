/** Shared single and multiple choice control with host placement and keyboard behavior. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Menu } from './Menu.tsx'
import css from './select-menu.module.css'

export interface SelectOption {
  readonly value: string
  readonly label: ReactNode
  readonly disabled?: boolean
  readonly icon?: ReactNode
  readonly description?: ReactNode
  readonly title?: string
}
interface SelectCommonProps {
  readonly options: readonly SelectOption[]
  readonly ariaLabel: string
  readonly disabled?: boolean
  readonly className?: string
  readonly title?: string
  readonly placeholder?: ReactNode
  /** 'sm' = 26px height for dense toolbars; 'md' (default) = 32px standard height. */
  readonly size?: 'sm' | 'md'
  /** Dropdown alignment against the trigger anchor (default 'start'). */
  readonly align?: 'start' | 'end'
  /** Adds the host Menu's search field above the option list. The owner
   *  supplies the localized labels; options are matched by value, title and
   *  textual label/description. */
  readonly searchable?: boolean
  readonly searchLabel?: string
  /** Localized empty-state copy shown when the query has no matches. */
  readonly searchEmptyLabel?: string
}
export type SelectMenuProps = SelectCommonProps & ({
  readonly value: string
  onChange(value: string): void
  readonly values?: never
  readonly onValuesChange?: never
} | {
  readonly values: readonly string[]
  onValuesChange(values: string[]): void
  readonly value?: never
  readonly onChange?: never
})

export function SelectMenu(props: SelectMenuProps): ReactNode {
  const { options, ariaLabel, disabled, className, title, placeholder, size = 'md', align = 'start', searchable = false, searchLabel, searchEmptyLabel } = props
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // The host menu positions from an anchor POINT (rc.2 replaced the rect
  // callback), so the trigger's frame is sampled when the menu opens rather
  // than read during render.
  const [point, setPoint] = useState<{ x: number; y: number } | undefined>(undefined)
  const trigger = useRef<HTMLButtonElement>(null)
  const anchorAtTrigger = (): void => {
    const rect = trigger.current?.getBoundingClientRect()
    setPoint(rect === undefined ? undefined : { x: align === 'end' ? rect.right : rect.x, y: rect.bottom })
  }
  const valueId = useId()
  const multiple = props.values !== undefined
  const selectedValues = props.values ?? [props.value]
  const selected = options.filter(option => selectedValues.includes(option.value))
  const selectedLabel = selected.length === 0 ? placeholder ?? props.value ?? ariaLabel
    : multiple ? selected.map(option => option.label).reduce<ReactNode[]>((labels, label, index) => index ? [...labels, ', ', label] : [label], [])
      : selected[0]!.label
  const locked = disabled === true || options.length === 0
  useEffect(() => { if (locked) { setOpen(false); setQuery('') } }, [locked])
  const needle = searchable ? query.trim().toLowerCase() : ''
  const searchTextOf = (option: SelectOption): string => [
    option.value,
    option.title,
    typeof option.label === 'string' || typeof option.label === 'number' ? String(option.label) : '',
    typeof option.description === 'string' || typeof option.description === 'number' ? String(option.description) : '',
  ].filter(Boolean).join(' ').toLowerCase()
  const shownOptions = needle === '' ? options : options.filter(option => searchTextOf(option).includes(needle))
  const openMenu = (): void => { setQuery(''); anchorAtTrigger(); setOpen(true) }
  const closeMenu = (): void => { setOpen(false); setQuery('') }
  // The host menu is mounted only while open. Its rc.2 placement needs a DOM,
  // so an always-mounted (closed) menu would break the server-rendered
  // settings surfaces that render this control.
  return (
    <div className={css.root}>
      <button ref={trigger} type="button" data-size={size} className={clsx(css.trigger, size === 'sm' && css.triggerSm, className)}
        aria-label={ariaLabel} aria-describedby={valueId} aria-haspopup="menu" aria-expanded={open && !locked}
        title={title ?? selected[0]?.title ?? (typeof selectedLabel === 'string' ? selectedLabel : ariaLabel)}
        disabled={locked} onClick={() => { if (open) closeMenu(); else openMenu() }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (open) setOpen(true); else openMenu()
          }
        }}>
        {!multiple && selected[0]?.icon}<span id={valueId} className={css.label}>{selectedLabel}</span><IconChevronDownOutlineRegular size={14} />
      </button>
      {open && !locked && (
        <Menu open onClose={closeMenu} portal compact autoFocus align={align}
          listClassName={css.list}
          anchorPoint={point} anchor={<span />}
          search={searchable ? { label: searchLabel ?? ariaLabel, value: query, onChange: setQuery, emptyMessage: searchEmptyLabel } : undefined}
          items={shownOptions.map(option => ({ id: option.value, disabled: option.disabled, icon: option.icon,
            label: option.description ? <span className={css.optionCopy}><span>{option.label}</span><span className={css.optionDescription}>{option.description}</span></span> : option.label }))}
          selectedId={multiple ? undefined : props.value} selectedIds={multiple ? props.values : undefined}
          onSelect={next => {
            if (locked || !options.some(option => option.value === next && !option.disabled)) return
            if (props.values !== undefined) {
              const values = new Set(props.values)
              if (values.has(next)) values.delete(next); else values.add(next)
              props.onValuesChange(options.filter(option => values.has(option.value)).map(option => option.value))
            } else {
              closeMenu()
              // The host menu unmounts with the portal; return focus to the
              // trigger explicitly so keyboard users are not dropped on <body>.
              trigger.current?.focus()
              if (next !== props.value) props.onChange(next)
            }
          }} />
      )}
    </div>
  )
}

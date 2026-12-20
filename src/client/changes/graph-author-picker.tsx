import type { ReactNode } from 'react'
import type { GitGraphAuthor } from '../shell/api.ts'
import { IconUserOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * The graph's author picker: the section header's control beside the branch
 * picker. It lists every commit identity of the current branch scope, opens a
 * searchable panel and applies on confirm. An empty value means every author;
 * picking an author never checks anything out.
 */
import { useMemo, useState } from 'react'
import { t } from '../locales/index.ts'
import { AnchoredPopover } from '../shell/anchored-popover.tsx'
import { ActionButton, Checkbox, SearchField } from '../ui/index.ts'
import css from './graph-branch-picker.module.css'

export interface GraphAuthorPickerProps {
  authors: readonly GitGraphAuthor[]
  /** The selected `Name <email>` identity; `''` is every author. */
  value: string
  onChange: (author: string) => void
}

const identityOf = (author: GitGraphAuthor): string => `${author.name} <${author.email}>`

/** The header-right author picker. */
export function GraphAuthorPicker(props: GraphAuthorPickerProps): ReactNode {
  const { authors, value, onChange } = props
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [query, setQuery] = useState('')
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const selected = authors.find(author => identityOf(author) === value)
  const label = value === ''
    ? t('graphAllAuthors')
    : selected !== undefined
      ? selected.name
      : value
  const options = useMemo(() => {
    const identities = authors.map(identityOf)
    // A selected identity survives a narrowed branch scope whose inventory no
    // longer lists it, so the trigger never falls back to a blank label.
    return value !== '' && !identities.includes(value)
      ? [...identities, value]
      : identities
  }, [authors, value])
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '')
      return options
    return options.filter(identity => identity.toLowerCase().includes(needle))
  }, [options, query])
  const openPicker = (): void => {
    setDraft(value)
    setQuery('')
    setOpen(true)
  }
  return (
    <>
      <span className={css.anchor} ref={setAnchor}>
        <ActionButton
          variant="ghost"
          className={css.trigger}
          data-graph-author-trigger
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={t('graphAuthorFilter')}
          title={value === ''
            ? t('graphAuthorFilter')
            : value}
          onClick={openPicker}
        >
          <IconUserOutlineRegular size={12} />
          <span className={css.triggerLabel}>{label}</span>
        </ActionButton>
      </span>
      {open && (
        <AnchoredPopover anchor={anchor} onClose={() => { setOpen(false) }} width={320}>
          <div className={css.panel} role="dialog" aria-label={t('graphAuthorFilter')}>
            <SearchField
              className={css.search}
              value={query}
              autoFocus
              placeholder={t('graphAuthorSearch')}
              aria-label={t('graphAuthorSearch')}
              onChange={(event) => { setQuery(event.currentTarget.value) }}
            />
            <div className={css.list}>
              <label className={css.option}>
                <Checkbox checked={draft === ''} onChange={() => { setDraft('') }} />
                <span className={css.optionName}>{t('graphAllAuthors')}</span>
              </label>
              {filtered.map(identity => (
                <label key={identity} className={css.option} title={identity}>
                  <Checkbox checked={draft === identity} onChange={() => { setDraft(identity) }} />
                  <span className={css.optionName}>{identity}</span>
                </label>
              ))}
              {filtered.length === 0 && <div className={css.empty}>{t('filterNoMatch')}</div>}
            </div>
            <div className={css.footer}>
              <span className={css.count}>{t('graphSelectedCount', { count: 1 })}</span>
              <ActionButton variant="primary" onClick={() => { onChange(draft); setOpen(false) }}>{t('confirm')}</ActionButton>
            </div>
          </div>
        </AnchoredPopover>
      )}
    </>
  )
}

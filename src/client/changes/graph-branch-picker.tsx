import type { ReactNode } from 'react'
import type { GitGraphBranch } from '../shell/api.ts'
import { IconBranchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * The graph's branch picker (#1370 follow-up): the section header's right-side
 * control. It replaces the native select that used to live in the graph
 * toolbar, opens a searchable panel and applies on confirm.
 *
 * AUTO is the default: the current branch. ALL clears the filter, and the
 * branch list picks one full ref. (Multi-select needs the host graph route to
 * take several refs; that is a separate contract change.)
 */
import { useMemo, useState } from 'react'
import { t } from '../locales/index.ts'
import { AnchoredPopover } from '../shell/anchored-popover.tsx'
import { ActionButton, Checkbox, SearchField } from '../ui/index.ts'
import css from './graph-branch-picker.module.css'

/** What the graph should show: the current branch, every branch, or one ref. */
export interface GraphBranchValue {
  mode: 'auto' | 'all' | 'ref'
  ref: string
}

export interface GraphBranchPickerProps {
  branches: readonly GitGraphBranch[]
  /** The checked-out branch's short name, when the repo has one. */
  currentBranch?: string
  value: GraphBranchValue
  onChange: (value: GraphBranchValue) => void
}

/** The header-right branch picker. */
export function GraphBranchPicker(props: GraphBranchPickerProps): ReactNode {
  const { branches, currentBranch, value, onChange } = props
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<GraphBranchValue>(value)
  const [query, setQuery] = useState('')
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const selectedName = value.mode === 'ref'
    ? branches.find(branch => branch.ref === value.ref)?.name ?? value.ref
    : ''
  const label = value.mode === 'all'
    ? t('graphAllBranches')
    : value.mode === 'ref'
      ? selectedName
      : t('graphAuto')
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '')
      return branches
    return branches.filter(branch => branch.name.toLowerCase().includes(needle) || branch.ref.toLowerCase().includes(needle))
  }, [branches, query])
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
          data-graph-branch-trigger
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={t('graphBranchFilter')}
          title={t('graphBranchFilter')}
          onClick={openPicker}
        >
          <IconBranchOutlineRegular size={12} />
          <span className={css.triggerLabel}>{label}</span>
        </ActionButton>
      </span>
      {open && (
        <AnchoredPopover anchor={anchor} onClose={() => { setOpen(false) }} width={320}>
          <div className={css.panel} role="dialog" aria-label={t('graphBranchFilter')}>
            <SearchField
              className={css.search}
              value={query}
              autoFocus
              placeholder={t('graphBranchSearch')}
              aria-label={t('graphBranchSearch')}
              onChange={(event) => { setQuery(event.currentTarget.value) }}
            />
            <div className={css.list}>
              <label className={css.option}>
                <Checkbox checked={draft.mode === 'all'} onChange={() => { setDraft({ mode: 'all', ref: '' }) }} />
                <span className={css.optionName}>{t('graphAllBranches')}</span>
              </label>
              <label className={css.option}>
                <Checkbox checked={draft.mode === 'auto'} onChange={() => { setDraft({ mode: 'auto', ref: '' }) }} />
                <span className={css.optionName}>{t('graphAuto')}</span>
                {currentBranch !== undefined && <span className={css.hint}>{currentBranch}</span>}
              </label>
              <div className={css.caption}>{t('branch')}</div>
              {filtered.map(branch => (
                <label key={branch.ref} className={css.option}>
                  <Checkbox
                    checked={draft.mode === 'ref' && draft.ref === branch.ref}
                    onChange={() => { setDraft({ mode: 'ref', ref: branch.ref }) }}
                  />
                  <span className={css.optionName}>{branch.name}</span>
                  <span className={css.hash}>{branch.hashFull.slice(0, 7)}</span>
                </label>
              ))}
              {filtered.length === 0 && <div className={css.empty}>{t('gitBranchesUnavailable')}</div>}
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

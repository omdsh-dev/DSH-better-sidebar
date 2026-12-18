/**
 * Markdown font-size stepper (issue #1153): sits between the path input and
 * the preview/edit controls, shows the active surface's px and steps ±1 inside
 * the 10–32 band. Preview and edit (live included) keep independent sizes in
 * the shared settings store; the component is shared by the host header and
 * the viewer's own header so both render the same control.
 */
import type { ReactNode } from 'react'
import { clsx } from 'clsx'
import { IconButton } from '../ui/index.ts'
import { t } from '../locales/index.ts'
import type { SidebarStore } from '../shell/state.ts'
import {
  MARKDOWN_FONT_MAX,
  MARKDOWN_FONT_MIN,
  setMarkdownFontSize,
  useMarkdownFontSize,
  type MarkdownFontSurface,
} from './markdown-font.ts'
import css from './editor.module.css'

export function MarkdownFontStepper(props: {
  store: SidebarStore
  surface: MarkdownFontSurface
  className?: string | undefined
}): ReactNode {
  const { store, surface, className } = props
  const size = useMarkdownFontSize(store, surface)
  return (
    <div
      className={clsx(css.fontStepper, className)}
      role="group"
      aria-label={t('markdownFontSize')}
      data-md-font-stepper={surface}
    >
      <IconButton
        size="xs"
        className={css.fontStepButton}
        label={t('markdownFontDecrease')}
        icon={<span className={css.fontStepSign} aria-hidden="true">−</span>}
        disabled={size <= MARKDOWN_FONT_MIN}
        data-md-font-action="decrease"
        onClick={() => { setMarkdownFontSize(store, surface, size - 1) }}
      />
      <span className={css.fontStepperValue} title={t('markdownFontSize')} data-md-font-value>{size}px</span>
      <IconButton
        size="xs"
        className={css.fontStepButton}
        label={t('markdownFontIncrease')}
        icon={<span className={css.fontStepSign} aria-hidden="true">+</span>}
        disabled={size >= MARKDOWN_FONT_MAX}
        data-md-font-action="increase"
        onClick={() => { setMarkdownFontSize(store, surface, size + 1) }}
      />
    </div>
  )
}

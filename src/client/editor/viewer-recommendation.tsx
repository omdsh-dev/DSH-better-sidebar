/**
 * The lower-left recommendation card shown while an unsupported file (no
 * viewer can render its bytes) is open: matching viewer plugins from the
 * catalog with a one-click Install action through the host plugin manager.
 *
 * Positioned inside the editor host's main pane (see `.editorMain`), this is
 * deliberately an in-pane recommendation rather than a modal, toast or
 * settings redirect. Each row follows VS Code's extension list footer: name,
 * a single-line ellipsized description, and a footer whose action sits on the
 * last line at the right. No generic icon is shown in this compact card. A
 * close button in the top-right corner dismisses the prompt. When this Host
 * has no plugin manager Remote, the same card degrades honestly to the
 * copyable terminal command.
 */
import type { Context } from '../../shared/context-types.ts'
import type { PluginEntry } from '../shell/plugins-shared.ts'
import { Button, IconCloseOutlineRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { t } from '../locales/index.ts'
import { ensureViewerPlugin, viewerPluginInstallAvailable } from './viewer-plugin-install.ts'
import css from './viewer-recommendation.module.css'
import { viewerRecommendationsFor } from './viewer-recommendations.ts'

/** How long the copy-command button shows "Copied". */
const COPIED_FEEDBACK_MS = 1500

/** Resolve an i18n-friendly catalog string. */
function textOf(value: string | (() => string)): string {
  return typeof value === 'function'
    ? value()
    : value
}

type RecommendationState
  = | { kind: 'idle' }
    | { kind: 'installing' }
    | { kind: 'reload-required' }
    | { kind: 'restart-required' }
    | { kind: 'unavailable' }
    | { kind: 'failed', message: string }

/** One catalog row with its own install/enable state. */
function RecommendationRow(props: { ctx: Context, entry: PluginEntry, onReload: () => void }) {
  const { ctx, entry, onReload } = props
  const [state, setState] = useState<RecommendationState>({ kind: 'idle' })
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => {
    if (copyTimerRef.current !== undefined)
      window.clearTimeout(copyTimerRef.current)
  }, [])

  const name = textOf(entry.name)
  const description = textOf(entry.description)
  const available = viewerPluginInstallAvailable(ctx, entry) && state.kind !== 'unavailable'
  const installing = state.kind === 'installing'
  const settled = state.kind === 'reload-required' || state.kind === 'restart-required'

  const install = (): void => {
    if (installing)
      return
    setState({ kind: 'installing' })
    void ensureViewerPlugin(ctx, entry).then((result) => {
      switch (result.kind) {
        case 'failed':
          setState({ kind: 'failed', message: result.message })
          return
        case 'unavailable':
          setState({ kind: 'unavailable' })
          return
        case 'restart-required':
          setState({ kind: 'restart-required' })
          return
        case 'reload-required':
          setState({ kind: 'reload-required' })
      }
    })
  }

  const copy = async (): Promise<void> => {
    const written = await writeClipboard(entry.install)
    if (!written)
      return
    setCopied(true)
    if (copyTimerRef.current !== undefined)
      window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false)
    }, COPIED_FEEDBACK_MS)
  }

  const installLabel = installing
    ? t('viewerRecommendInstalling')
    : state.kind === 'failed'
      ? t('retry')
      : t('viewerRecommendInstall')

  return (
    <div className={css.entry} data-viewer-recommendation-entry={entry.id}>
      <div className={css.entryName}>{name}</div>
      <div
        className={css.entryDesc}
        title={description}
        data-viewer-recommendation-desc=""
      >
        {description}
      </div>
      {!available && (
        <div className={css.fallback}>
          <div className={css.unavailable}>{t('viewerRecommendUnavailable')}</div>
          <code className={css.command}>{entry.install}</code>
        </div>
      )}
      <div className={css.footer} data-viewer-recommendation-footer="">
        {state.kind === 'reload-required'
          ? (
              <div className={css.footerCopy} role="status" data-viewer-recommendation-status="reload-required">
                <span className={css.statusText}>{t('viewerRecommendInstalledReload')}</span>
              </div>
            )
          : state.kind === 'restart-required'
            ? (
                <div className={css.footerCopy} role="status" data-viewer-recommendation-status="restart-required">
                  <span className={css.statusText}>{t('viewerRecommendRestart')}</span>
                </div>
              )
            : state.kind === 'failed'
              ? (
                  <div className={clsx(css.footerCopy, css.entryError)} role="alert" data-viewer-recommendation-status="failed">
                    {t('viewerRecommendFailed', { message: state.message })}
                  </div>
                )
              : <div className={css.footerCopy}>{t('viewerRecommendMeta')}</div>}
        <div className={css.actions}>
          {available && !settled && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={installing}
              aria-busy={installing || undefined}
              aria-label={`${installLabel}: ${name}`}
              data-viewer-recommend-action={entry.id}
              onClick={install}
            >
              {installLabel}
            </Button>
          )}
          {state.kind === 'reload-required' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-viewer-recommend-reload=""
              onClick={onReload}
            >
              {t('viewerRecommendReloadPage')}
            </Button>
          )}
          {!available && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-viewer-recommend-copy={entry.id}
              onClick={() => { void copy() }}
            >
              {copied
                ? t('copied')
                : t('copyInstall')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Props of {@link ViewerRecommendationCard}. */
export interface ViewerRecommendationCardProps {
  readonly ctx: Context
  readonly path: string
  /** Test seam for the post-install reload action; defaults to a page reload. */
  readonly onReload?: () => void
}

/**
 * Matching viewer recommendations for one unsupported file path, or nothing
 * when the catalog has no viewer for its type.
 */
export function ViewerRecommendationCard(props: ViewerRecommendationCardProps) {
  const { ctx, path } = props
  const [dismissed, setDismissed] = useState(false)
  const recommendations = viewerRecommendationsFor(path)
  if (dismissed || recommendations.length === 0)
    return null
  const onReload = props.onReload ?? (() => { window.location.reload() })
  return (
    <section
      className={css.card}
      aria-label={t('viewerRecommendTitle')}
      data-viewer-recommendation=""
    >
      <div className={css.headingRow}>
        <div className={css.heading}>{t('viewerRecommendTitle')}</div>
        <button
          type="button"
          className={css.closeButton}
          aria-label={t('close')}
          data-viewer-recommend-dismiss=""
          onClick={() => { setDismissed(true) }}
        >
          <IconCloseOutlineRegular size={12} />
        </button>
      </div>
      <div className={css.list}>
        {recommendations.map(entry => (
          <RecommendationRow
            key={entry.id}
            ctx={ctx}
            entry={entry}
            onReload={onReload}
          />
        ))}
      </div>
    </section>
  )
}

/**
 * The lower-left recommendation card shown while an unsupported file (no
 * viewer can render its bytes) is open: matching viewer plugins from the
 * catalog with a one-click Install action through the host plugin manager.
 *
 * Positioned inside the editor host's main pane (see `.editorMain`), this is
 * deliberately an in-pane recommendation rather than a modal, toast or
 * settings redirect. Each matching plugin offers its own Install button; when
 * this Host has no plugin manager Remote, the same card degrades honestly to
 * the copyable terminal command.
 */
import type { Context } from '../../shared/context-types.ts'
import type { PluginEntry } from '../shell/plugins-shared.ts'
import { IconPluginPinwheelOutlineRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { t } from '../locales/index.ts'
import { ActionButton } from '../ui/index.ts'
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
      <div className={css.entryHead}>
        <div className={css.entryCopy}>
          <div className={css.entryName}>{name}</div>
          <div className={css.entryDesc}>{description}</div>
        </div>
        {available && !settled && (
          <ActionButton
            type="button"
            variant="primary"
            size="sm"
            busy={installing}
            className={css.entryAction}
            aria-label={`${installLabel}: ${name}`}
            data-viewer-recommend-action={entry.id}
            onClick={install}
          >
            {installLabel}
          </ActionButton>
        )}
      </div>
      {state.kind === 'reload-required' && (
        <div className={css.entryStatus} role="status" data-viewer-recommendation-status="reload-required">
          <span>{t('viewerRecommendInstalledReload')}</span>
          <ActionButton
            type="button"
            variant="outline"
            size="xs"
            data-viewer-recommend-reload=""
            onClick={onReload}
          >
            {t('viewerRecommendReloadPage')}
          </ActionButton>
        </div>
      )}
      {state.kind === 'restart-required' && (
        <div className={css.entryStatus} role="status" data-viewer-recommendation-status="restart-required">
          {t('viewerRecommendRestart')}
        </div>
      )}
      {state.kind === 'failed' && (
        <div className={clsx(css.entryStatus, css.entryError)} role="alert" data-viewer-recommendation-status="failed">
          {t('viewerRecommendFailed', { message: state.message })}
        </div>
      )}
      {!available && (
        <div className={css.fallback}>
          <div className={css.unavailable}>{t('viewerRecommendUnavailable')}</div>
          <code className={css.command}>{entry.install}</code>
          <div className={css.fallbackActions}>
            <ActionButton
              type="button"
              variant="outline"
              size="xs"
              data-viewer-recommend-copy={entry.id}
              onClick={() => { void copy() }}
            >
              {copied
                ? t('copied')
                : t('copyInstall')}
            </ActionButton>
          </div>
        </div>
      )}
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
  const recommendations = viewerRecommendationsFor(path)
  if (recommendations.length === 0)
    return null
  const onReload = props.onReload ?? (() => { window.location.reload() })
  return (
    <section
      className={css.card}
      aria-label={t('viewerRecommendTitle')}
      data-viewer-recommendation=""
    >
      <div className={css.head}>
        <span className={css.headIcon} aria-hidden="true">
          <IconPluginPinwheelOutlineRegular size={16} />
        </span>
        <div className={css.headCopy}>
          <div className={css.title}>{t('viewerRecommendTitle')}</div>
          <div className={css.subtitle}>{t('viewerRecommendDesc')}</div>
        </div>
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

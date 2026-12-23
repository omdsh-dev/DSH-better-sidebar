import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEffect, useState } from 'react'
import { selectionTranslationOptions } from '../clues/selection-actions.tsx'
import { t } from '../locales/index.ts'
import { call } from '../shell/api.ts'
import { ActionButton } from '../ui/index.ts'
import css from './editor.module.css'
import { translationChunks } from './translation-chunks.ts'

interface FileTranslationProps {
  sessionId: string
  source: string
  onClose: () => void
}

// A fully loaded editor can still hold several MB. Avoid launching hundreds
// of paid requests on an accidental click.
const AUTO_START_PARTS = 8

/** Translate the snapshot sequentially. A retry resumes at the first missing part. */
export function FileTranslation({ sessionId, source, onClose }: FileTranslationProps) {
  const [chunks] = useState(() => translationChunks(source))
  const [options] = useState(() => ({
    sessionId,
    ...selectionTranslationOptions(),
  }))
  const [confirmed, setConfirmed] = useState(chunks.length <= AUTO_START_PARTS)
  const [job, setJob] = useState({ next: 0, output: '' })
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<boolean | null>(null)
  const part = chunks[job.next]
  const running = confirmed && part !== undefined && error === null

  useEffect(() => {
    if (!running || part === undefined)
      return
    const { prefix, text, separator } = part
    const controller = new AbortController()
    const { signal } = controller
    void call<{ text: string }>('selection.translate', { text, ...options }, signal)
      .then((result) => {
        if (!signal.aborted) {
          setJob(previous => ({
            next: previous.next + 1,
            output: previous.output + prefix + result.text + separator,
          }))
        }
      })
      .catch((reason: unknown) => {
        if (!signal.aborted) {
          setError(reason instanceof Error
            ? reason.message
            : String(reason))
        }
      })
    return () => { controller.abort() }
  }, [running, part, options])

  const total = chunks.length
  const done = total > 0 && part === undefined
  return (
    <section data-file-translation className={css.fileTranslation} aria-label={t('editorTranslation')}>
      <div className={css.editorHeader}>
        <span role="status">
          {total === 0 && t('editorTranslationEmpty')}
          {!confirmed && t('editorTranslationConfirm', { total })}
          {running && t('editorTranslating', { current: job.next + 1, total })}
          {done && t('editorTranslation')}
        </span>
        {!confirmed && <ActionButton size="sm" onClick={() => { setConfirmed(true) }}>{t('confirm')}</ActionButton>}
        {error !== null && (
          <>
            <span role="alert" className={css.editorStatusError}>{error}</span>
            <ActionButton size="sm" onClick={() => { setError(null) }}>{t('retry')}</ActionButton>
          </>
        )}
        {done && (
          <ActionButton size="sm" onClick={() => { void writeClipboard(job.output).then(setCopied, () => { setCopied(false) }) }}>
            {copied === true
              ? t('copied')
              : t('copy')}
          </ActionButton>
        )}
        {copied === false && <span role="alert" className={css.editorStatusError}>{t('editorTranslationCopyFailed')}</span>}
        <ActionButton size="sm" onClick={onClose}>
          {running
            ? t('cancel')
            : t('close')}
        </ActionButton>
      </div>
      {done && <pre>{job.output}</pre>}
    </section>
  )
}

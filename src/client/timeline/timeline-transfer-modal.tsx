import type { ReactNode } from 'react'
import type { Context } from '../../shared/context-types.ts'
import type { CheckpointPreview, TimelineProgressPrecision, TimelineTree, TimelineView } from './model.ts'
import { IconDownloadOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * Import / Delete modal for Timeline `.timeline.json` checkpoints.
 * Uses Sidebar's unified `Dialog`, `ActionButton`, `FactList`, `Field`, `Checkbox`, and `Notice`.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { t } from '../locales/index.ts'
import { ActionButton, Checkbox, Dialog, FactList, Notice } from '../ui/index.ts'
import { exportTree, importTree, newRequestId, removeTree } from './actions.ts'
import {
  CHECKPOINT_BYTES,

  formatProgress,

  validateCheckpointPreview,
} from './model.ts'
import css from './timeline-overlays.module.css'

export interface TimelineTransferModalProps {
  ctx: Context
  sessionId: string
  mode: 'import' | 'remove' | null
  tree: TimelineTree | undefined
  view: TimelineView
  running: boolean
  decimals: TimelineProgressPrecision
  onClose: () => void
  onImported: (treeId: string, warning: boolean) => void
  onRemoved: (treeId: string, warning: boolean) => void
}

export function TimelineTransferModal({
  ctx,
  sessionId,
  mode,
  tree,
  view,
  running,
  decimals,
  onClose,
  onImported,
  onRemoved,
}: TimelineTransferModalProps): ReactNode {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const versionRef = useRef(0)
  const requestIdRef = useRef(newRequestId())
  const savingRef = useRef(false)
  const proceedId = useId()
  const copyId = useId()
  const [selectedFile, setSelectedFile] = useState<{ name: string, content: string, preview: CheckpointPreview } | null>(null)
  const [proceed, setProceed] = useState(false)
  const [copy, setCopy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => () => { versionRef.current += 1 }, [])

  const readFile = async (file: File): Promise<void> => {
    const current = ++versionRef.current
    setBusy(true)
    setSelectedFile(null)
    setError(null)
    try {
      if (file.size > CHECKPOINT_BYTES)
        throw new Error('Timeline checkpoint exceeds 2 MiB')
      const content = await file.text()
      if (versionRef.current !== current)
        return
      const preview = validateCheckpointPreview(content)
      setSelectedFile({ name: file.name, content, preview })
      requestIdRef.current = newRequestId()
    }
    catch (err: unknown) {
      if (versionRef.current === current) {
        setError(err instanceof Error
          ? err.message.slice(0, 1000)
          : t('timelineTransferFailed'))
      }
    }
    finally {
      if (versionRef.current === current)
        setBusy(false)
    }
  }

  const isRemove = mode === 'remove' && tree !== undefined
  const canSubmit = isRemove || (mode === 'import' && selectedFile !== null)

  const submit = async (): Promise<void> => {
    if (savingRef.current || !canSubmit)
      return
    savingRef.current = true
    setBusy(true)
    setError(null)
    try {
      if (isRemove) {
        const result = await removeTree(ctx, sessionId, tree.id)
        onRemoved(tree.id, result.removed && !result.notified && !result.draft)
      }
      else if (selectedFile !== null) {
        const result = await importTree(ctx, sessionId, {
          id: requestIdRef.current,
          content: selectedFile.content,
          copy,
          continue: proceed,
        })
        onImported(result.tree, proceed && !result.notified)
      }
      onClose()
    }
    catch (err: unknown) {
      setError(err instanceof Error
        ? err.message.slice(0, 1000)
        : t('timelineTransferFailed'))
    }
    finally {
      savingRef.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={mode !== null}
      busy={busy}
      onClose={onClose}
      title={t(mode === 'remove'
        ? 'timelineDeleteTree'
        : 'timelineImportTree')}
      closeLabel={t('cancel')}
      description={isRemove
        ? t('timelineDeleteTreeHint', { title: tree.title })
        : t('timelineCheckpointHint')}
      footer={(
        <>
          {isRemove && (
            <ActionButton
              variant="ghost"
              disabled={busy}
              onClick={() => {
                try {
                  exportTree(tree, view.annotations, sessionId)
                }
                catch (err: unknown) {
                  setError(err instanceof Error
                    ? err.message
                    : t('timelineTransferFailed'))
                }
              }}
            >
              <IconDownloadOutlineRegular size={14} />
              <span>{t('timelineExportTree')}</span>
            </ActionButton>
          )}
          <ActionButton disabled={busy} onClick={onClose}>{t('cancel')}</ActionButton>
          <ActionButton
            variant="primary"
            danger={mode === 'remove'}
            busy={busy}
            disabled={running || !canSubmit}
            onClick={() => { void submit() }}
          >
            {t(mode === 'remove'
              ? 'timelineDeleteTree'
              : 'timelineImportTree')}
          </ActionButton>
        </>
      )}
    >
      {mode === 'import' && (
        <div className={css.transferBody}>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              aria-label={t('timelineChooseCheckpoint')}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file !== undefined)
                  void readFile(file)
              }}
            />
            <ActionButton
              variant="outline"
              disabled={busy}
              data-modal-autofocus=""
              onClick={() => { fileInputRef.current?.click() }}
            >
              <IconPlusOutlineRegular size={14} />
              <span>
                {selectedFile === null
                  ? t('timelineChooseCheckpoint')
                  : selectedFile.name}
              </span>
            </ActionButton>
          </div>

          {selectedFile !== null && (
            <div className={css.detailCard}>
              <FactList
                facts={[
                  {
                    key: 'title',
                    label: t('timelinePlanTarget'),
                    value: selectedFile.preview.title,
                  },
                  {
                    key: 'tasks',
                    label: t('timelineTasksSection'),
                    value: t('timelineTaskCount', { count: selectedFile.preview.taskCount }),
                    mono: true,
                  },
                  {
                    key: 'progress',
                    label: t('timelineProgress'),
                    value: `${formatProgress(selectedFile.preview.progress, decimals)}%`,
                    mono: true,
                  },
                ]}
              />
            </div>
          )}

          <div className={css.transferOptions}>
            <label htmlFor={proceedId} className={css.transferCheckbox}>
              <Checkbox
                id={proceedId}
                disabled={busy}
                checked={proceed}
                onChange={(event) => {
                  setProceed(event.currentTarget.checked)
                  requestIdRef.current = newRequestId()
                }}
              />
              <span>{t('timelineContinueCheckpoint')}</span>
            </label>
            <label htmlFor={copyId} className={css.transferCheckbox}>
              <Checkbox
                id={copyId}
                disabled={busy}
                checked={copy}
                onChange={(event) => {
                  setCopy(event.currentTarget.checked)
                  requestIdRef.current = newRequestId()
                }}
              />
              <span>{t('timelineCopyCheckpoint')}</span>
            </label>
          </div>
        </div>
      )}
      {running && <Notice kind="warn" tone="inline">{t('timelineIdleRequired')}</Notice>}
      {error !== null && <Notice kind="error" tone="inline">{error}</Notice>}
    </Dialog>
  )
}

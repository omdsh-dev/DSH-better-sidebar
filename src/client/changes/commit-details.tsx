import type { GitCommitInfo } from '../../shared/git-types.ts'
/**
 * The bottom pane's `details` tab: the commit card the graph lens used to
 * render under its own list (title, author, date, full hash + copy, parents,
 * refs, message), lifted out of {@link GitGraphSection} so selecting a commit no
 * longer stacks a second pane below the shared diff preview — the two views are
 * now tabs of ONE pane (see `ChangesTab` / `DiffPane`).
 *
 * Frameless by design: the pane frame, the tab strip and the height belong to
 * the shared bottom region, so this fills whatever body it is given and scrolls
 * itself — there is no inner height cap and no nested scroller any more, and
 * the message is rendered through the same `MarkdownText` the rest of the
 * plugin uses instead of a `<pre>`.
 */
import {
  IconClockOutlineRegular,
  IconCopyOutlineRegular,
  IconUserOutlineRegular,
  MarkdownText,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { markdownTextProps } from '../editor/markdown-labels.tsx'
import { relativeTime, t } from '../locales/index.ts'
import { IconButton } from '../ui/index.ts'
import { RefPill, refPills } from './git-graph-section.tsx'
import css from './graph.module.css'

/**
 * The commit metadata the card renders: a graph entry is one of these, and a
 *  history row fetches the same shape from the host — one type, so the two
 *  sources cannot drift.
 */
export type CommitInfo = GitCommitInfo

/**
 * One file the commit touched, in patch order (the diff pane's own parse, so
 *  the list and the patch can never disagree about what changed).
 */
export interface CommitFileChange {
  path: string
  additions: number
  deletions: number
  /** The diff carried no line counts (a binary file). */
  binary: boolean
  /** The commit removed the file (`/dev/null` on the new side). */
  deleted: boolean
}

/**
 * How many file rows the card lists before summarizing the rest. A commit
 *  that rewrites a vendor tree must not mount thousands of rows in the pane.
 */
const DETAIL_FILE_LIMIT = 30

export interface CommitDetailsProps {
  /** The selected commit's metadata. */
  entry: CommitInfo
  /**
   * The graph's remote ref names, so `origin/main`-style pills read muted;
   *  only the lens holds the branch inventory this set is derived from.
   */
  remotes?: ReadonlySet<string>
  /**
   * The palette slot of the commit's lane, so the card's pills wear the same
   *  colour as the graph row the commit sits on.
   */
  slot?: number
  /** The files the commit changed (absent while the patch is still loading). */
  files?: readonly CommitFileChange[]
  /**
   * Open one file at this revision: the pane's content tab answers "what is
   *  in it" for the commit, next to the patch.
   */
  onOpenFile?: (path: string) => void
  /** The file the content tab currently shows, highlighted in the list. */
  selectedPath?: string
}

/**
 * `git log %B` is the RAW body: its first line is the very subject the card
 * already shows as its title, so the markdown block renders only what follows
 * (the split GitHub's commit page makes). When the first line is not the
 * subject — a hand-written message whose `%s` was folded differently — the
 * whole body renders rather than silently dropping a line.
 */
export function messageBodyOf(entry: CommitInfo): string {
  const lines = entry.message.replace(/\r\n/g, '\n').split('\n')
  const head = (lines[0] ?? '').trim()
  const rest = head === entry.subject.trim()
    ? lines.slice(1)
    : lines
  return rest.join('\n').trim()
}

export function CommitDetails({ entry, remotes = new Set<string>(), slot, files, onOpenFile, selectedPath }: CommitDetailsProps) {
  const body = messageBodyOf(entry)
  /**
   * The commit's line totals: the header row's `+n −m` and nothing invented
   *  for a binary-only commit (both stay 0 and the pair is not drawn).
   */
  const totals = (files ?? []).reduce(
    (sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }),
    { additions: 0, deletions: 0 },
  )
  // The host renderer falls back to hardcoded Chinese when the nested chrome
  // labels are omitted, so the code-card labels ride the plugin dictionary.
  const labels = {
    copyLabel: t('copy'),
    copiedLabel: t('copied'),
    codeLabel: t('codeBlockTitle'),
    wrapLabel: t('codeBlockWrap'),
    unwrapLabel: t('codeBlockUnwrap'),
  }
  // No section band here: the pane's tab already says "commit details", so the
  // card opens with the commit's own title instead of repeating that label.
  // The section keeps the label for assistive tech only (aria-label, not text).
  return (
    <section className={css.details} aria-label={t('graphDetails')}>
      <strong className={css.detailSubject}>{entry.subject}</strong>
      <div className={css.metaRow}>
        <span className={css.metaGlyph} aria-hidden="true"><IconUserOutlineRegular size={12} /></span>
        <span className={css.metaValue}>{entry.author}</span>
      </div>
      <div className={css.metaRow}>
        <span className={css.metaGlyph} aria-hidden="true"><IconClockOutlineRegular size={12} /></span>
        <time className={css.metaValue} dateTime={entry.date} title={relativeTime(entry.date)}>{entry.date}</time>
      </div>
      <div className={css.metaRow}>
        <code className={css.hashChip}>{entry.hashFull}</code>
        <IconButton
          size="sm"
          icon={<IconCopyOutlineRegular size={14} />}
          label={t('copyFullHash')}
          onClick={() => { void writeClipboard(entry.hashFull) }}
        />
      </div>
      <div className={css.metaRow}>
        <span className={css.metaLabel}>{t('graphParents')}</span>
        <span className={css.parents}>
          {entry.parents.length === 0
            ? <span className={css.dash}>—</span>
            : entry.parents.map(parent => (
                <code
                  key={parent}
                  className={css.parentChip}
                  title={parent}
                >
                  {parent.slice(0, 7)}
                </code>
              ))}
        </span>
      </div>
      {entry.refs.length > 0 && (
        <div className={css.detailRefs}>
          {refPills(entry.refs, remotes).map(pill => <RefPill key={pill.name} pill={pill} slot={slot} />)}
        </div>
      )}
      {body !== '' && (
        <div className={css.messageBody}>
          <MarkdownText {...markdownTextProps(body, labels)} />
        </div>
      )}
      {files !== undefined && files.length > 0 && (
        <div className={css.detailFiles}>
          <div className={css.detailFilesHead}>
            <span className={css.metaLabel}>{t('commitFiles', { count: files.length })}</span>
            <span className={css.detailFileTotals}>
              {totals.additions > 0 && (
                <span className={css.fileAdd}>
                  +
                  {String(totals.additions)}
                </span>
              )}
              {totals.deletions > 0 && (
                <span className={css.fileDel}>
                  −
                  {String(totals.deletions)}
                </span>
              )}
            </span>
          </div>
          <ul className={css.detailFileList}>
            {files.slice(0, DETAIL_FILE_LIMIT).map(file => (
              <li key={file.path} className={css.detailFileItem}>
                {onOpenFile === undefined
                  ? (
                      <span className={css.detailFileRow}>
                        <FileRow file={file} />
                      </span>
                    )
                  : (
                      <button
                        type="button"
                        className={css.detailFileRow}
                        aria-current={file.path === selectedPath
                          ? 'true'
                          : undefined}
                        title={file.path}
                        onClick={() => { onOpenFile(file.path) }}
                      >
                        <FileRow file={file} />
                      </button>
                    )}
              </li>
            ))}
          </ul>
          {files.length > DETAIL_FILE_LIMIT && (
            <span className={css.detailFileMore}>{t('commitFilesMore', { count: files.length - DETAIL_FILE_LIMIT })}</span>
          )}
        </div>
      )}
    </section>
  )
}

/**
 * One file row's inner text: the path, its badge and its counts. Shared by
 *  the actionable (button) and read-only (span) shapes so one row's text can
 *  never depend on whether clicking is available.
 */
function FileRow({ file }: { file: CommitFileChange }) {
  return (
    <>
      <span className={css.detailFilePath}>{file.path}</span>
      {file.deleted && <span className={css.detailFileTag}>{t('diffDeleted')}</span>}
      {file.binary && <span className={css.detailFileTag}>{t('diffBinary')}</span>}
      {!file.binary && (
        <span className={css.detailFileStats}>
          {file.additions > 0 && (
            <span className={css.fileAdd}>
              +
              {String(file.additions)}
            </span>
          )}
          {file.deletions > 0 && (
            <span className={css.fileDel}>
              −
              {String(file.deletions)}
            </span>
          )}
        </span>
      )}
    </>
  )
}

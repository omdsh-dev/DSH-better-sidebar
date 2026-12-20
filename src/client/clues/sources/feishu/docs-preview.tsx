import type { ReactNode } from 'react'
import type { FeishuDocEditBlock, FeishuDocEditData, FeishuDocReadData } from '../../../../clues/sources/feishu/format.ts'
import type { ClueFormatRendererProps, JsonValue } from '../../../../clues/types.ts'
import type { FeishuClientLabels } from './labels.ts'
/**
 * Feishu document renderer (`feishu.docs.xml` / `feishu.docs.markdown`).
 *
 * Two payload shapes share the format:
 * - a READ result (`FeishuDocReadData`): immutable XML/Markdown projection,
 *   rendered as escaped text (never HTML) with freshness/source metadata;
 * - an EDIT load (`FeishuDocEditData`): a controlled block editor whose save
 *   callback stays with S6/the source's `saveEdit`. Only text blocks are
 *   editable; complex containers are shown read-only. Markdown is never a
 *   write input.
 *
 * The text is React-escaped, links/commands inside the document remain
 * untrusted source data, and the component never calls the CLI itself.
 * When `onSave` is supplied this renderer owns the ONE Save control (the S6
 * host forwards the callback but renders no action button); S9 must not add a
 * second save action for the same document.
 */
import { createElement, useId, useMemo, useState } from 'react'
import {
  FEISHU_FORMATS,

  parseDocEditData,
  parseDocReadData,
} from '../../../../clues/sources/feishu/format.ts'
import { MdToc } from '../../../editor/md-toc.tsx'
import { t } from '../../../locales/index.ts'
import { ActionButton, ActionFooter, Disclosure, Field, TextArea, TextInput } from '../../../ui/index.ts'
import { DocumentImage, TextDocumentContent } from '../../../windows/format-content.tsx'
import css from './feishu.module.css'
import { appDateTime } from './time.ts'

/** Rendering bound: the host already pages the source; never freeze the DOM. */
const MAX_PREVIEW_CHARS = 40_000

/** Props of {@link FeishuDocsPreview}. */
interface FeishuDocsPreviewProps extends ClueFormatRendererProps {
  readonly labels: FeishuClientLabels
  /** App-locale date/time formatter (S9 supplies it; fallback is the browser locale). */
  readonly formatDateTime?: (value: string) => string
  /**
   * The host's detail chrome already shows the title, freshness/source stamp
   * and source link. Embedded previews keep the readable body + the collapsed
   * raw XML only; standalone mounts keep the full metadata projection.
   */
  readonly embedded?: boolean
}

/** The read-only fallback when the payload is not a Feishu document. */
function InvalidDocument(props: { readonly labels: FeishuClientLabels }): ReactNode {
  return (
    <section className={css.panel} data-feishu-docs-invalid="" role="note">
      <p className={css.hint}>{props.labels.invalidDocument}</p>
    </section>
  )
}

/** Human-readable freshness stamp; never invent a time when absent. */
function stampOf(
  value: string | undefined,
  formatDateTime: ((value: string) => string) | undefined,
): string | undefined {
  if (value === undefined || value === '')
    return undefined
  if (formatDateTime !== undefined)
    return formatDateTime(value)
  return appDateTime(value)
}

/** The localized freshness word, falling back to the raw S1 value. */
function freshnessLabel(value: string, labels: FeishuClientLabels): string {
  if (value === 'live')
    return labels.freshnessLive
  if (value === 'snapshot')
    return labels.freshnessSnapshot
  return value
}

/** The "open original source" entry, only for a real http(s) URL. */
function SourceLink(props: { readonly url?: string, readonly labels: FeishuClientLabels }): ReactNode {
  const { url, labels } = props
  if (url === undefined || !/^https?:\/\//i.test(url))
    return null
  return (
    <a
      className={css.linkButton}
      href={url}
      target="_blank"
      rel="noreferrer"
      data-feishu-docs-source-link=""
    >
      {labels.sourceLink}
    </a>
  )
}

/** One readable top-level block projected from the documented XML vocabulary. */
interface ProjectedBlock {
  readonly tag: string
  readonly text: string
}

/** Reject entity/DOCTYPE input that has no business in a display projection. */
function safeXmlSource(xml: string): boolean {
  return !/<!DOCTYPE|<!ENTITY/i.test(xml)
}

const XML_TAGS = new Set([
  'p',
  'blockquote',
  'pre',
  'code',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'span',
  'hr',
  'br',
  'ul',
  'ol',
  'li',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
])

/** Construct a small React projection; never insert provider XML into the live DOM. */
function projectXml(xml: string, limit: number, sourceUrl: string | undefined): ReactNode[] {
  if (typeof DOMParser === 'undefined' || !safeXmlSource(xml))
    return []
  const parsed = new DOMParser().parseFromString(`<clue-root>${xml.replace(/^\s*<\?xml[^>]*\?>/i, '')}</clue-root>`, 'application/xml')
  if (parsed.querySelector('parsererror') !== null)
    return []
  let budget = limit
  const original = sourceUrl?.startsWith('https://') === true
    ? sourceUrl
    : undefined
  function project(node: Node, key: number, depth: number): ReactNode {
    if (budget <= 0 || depth > 32)
      return null
    if (node.nodeType === 3 || node.nodeType === 4) {
      const text = (node.nodeValue ?? '').slice(0, budget)
      budget -= text.length
      return text
    }
    if (node.nodeType !== 1)
      return null
    budget--
    const element = node as Element
    const tag = element.localName.toLowerCase()
    if (tag === 'title' || tag === 'script' || tag === 'style')
      return null
    if (tag === 'img' || tag === 'image') {
      const url = ['src', 'url', 'href'].map(attribute => element.getAttribute(attribute)).find(value => value?.startsWith('https://'))
      return <DocumentImage key={key} url={url ?? undefined} alt={element.getAttribute('alt') ?? ''} original={original} />
    }
    const tableChildren: Record<string, string> = {
      table: 'caption thead tbody tfoot tr',
      thead: 'tr',
      tbody: 'tr',
      tfoot: 'tr',
      tr: 'td th',
    }
    const allowed = tableChildren[tag]
    const nodes = allowed === undefined
      ? Array.from(node.childNodes)
      : Array.from(element.children).filter(child => allowed.split(' ').includes(child.localName))
    const children = nodes.map((child, index) => project(child, index, depth + 1))
    const block = { 'data-feishu-docs-block-tag': tag }
    if (/^h[1-9]$/.test(tag)) {
      const level = Number(tag.slice(1))
      return createElement(level <= 6
        ? tag
        : 'div', {
        key,
        ...block,
        className: css.docHeading,
        ...(level <= 6
          ? {}
          : { 'role': 'heading', 'aria-level': level }),
      }, children)
    }
    if (tag === 'a') {
      const url = element.getAttribute('href')
      return url?.startsWith('https://') === true
        ? <a key={key} href={url} target="_blank" rel="noreferrer">{children}</a>
        : <span key={key}>{children}</span>
    }
    if (tag === 'table') {
      const rows = Array.from(element.children).every(child => child.localName === 'tr')
      return (
        <div key={key} className={css.docTable} data-feishu-docs-block-tag={tag}>
          <table>
            {rows
              ? <tbody>{children}</tbody>
              : children}
          </table>
        </div>
      )
    }
    if (tag === 'quote' || tag === 'callout')
      return <blockquote {...block} key={key} className={css.docQuote}>{children}</blockquote>
    if (tag === 'checkbox') {
      return (
        <p {...block} key={key} className={css.docTodo}>
          {element.getAttribute('checked') === 'true'
            ? '☑ '
            : '☐ '}
          {children}
        </p>
      )
    }
    if (XML_TAGS.has(tag)) {
      const className = tag === 'pre'
        ? css.docCode
        : tag === 'blockquote'
          ? css.docQuote
          : undefined
      return createElement(tag, { key, ...block, className }, tag === 'br' || tag === 'hr'
        ? undefined
        : children)
    }
    if (tag === 'mention')
      return <span key={key}>{children}</span>
    if (tag === 'div' || tag === 'section' || tag === 'grid' || tag === 'column')
      return <div key={key}>{children}</div>
    return (
      <div className={css.blockFallback} key={key} data-feishu-docs-block-tag={tag}>
        {children.some(child => child !== null)
          ? children
          : t('cluePreviewBlockUnavailable')}
        {original !== undefined && <a href={original} target="_blank" rel="noreferrer">{t('clueDetailOpenSource')}</a>}
      </div>
    )
  }
  return Array.from(parsed.documentElement.childNodes, (node, index) => project(node, index, 0))
}

/** Project one editable block's inner XML (plain blocks are already text). */
function projectEditBlock(block: FeishuDocEditBlock): ProjectedBlock {
  if (block.kind === 'plain')
    return { tag: block.tag, text: block.text }
  if (typeof DOMParser === 'undefined'
    || !/^[a-z][a-z0-9-]*$/i.test(block.tag)
    || !safeXmlSource(block.text)) {
    return { tag: block.tag, text: block.text }
  }
  try {
    const parsed = new DOMParser().parseFromString(
      `<clue-root><${block.tag}>${block.text}</${block.tag}></clue-root>`,
      'application/xml',
    )
    if (parsed.querySelector('parsererror') !== null)
      return { tag: block.tag, text: block.text }
    const element = parsed.documentElement.firstElementChild
    return {
      tag: block.tag,
      text: (element?.textContent ?? block.text).trim(),
    }
  }
  catch {
    return { tag: block.tag, text: block.text }
  }
}

function ProjectedBlockRow({ block }: { block: ProjectedBlock }): ReactNode {
  const { tag, text } = block
  const info = { 'data-feishu-docs-block-tag': tag }
  if (/^h[1-6]$/.test(tag))
    return createElement(tag, { ...info, className: css.docHeading }, text)
  if (tag === 'pre' || tag === 'code')
    return <pre {...info} className={css.docCode}>{text}</pre>
  if (tag === 'blockquote')
    return <blockquote {...info} className={css.docQuote}>{text}</blockquote>
  return <p {...info}>{text}</p>
}

/** Revision + freshness metadata of one read. */
function ReadMeta(props: {
  readonly data: FeishuDocReadData
  readonly limited: boolean
  readonly fetchedAt?: string
  readonly freshness?: string
  readonly labels: FeishuClientLabels
  readonly formatDateTime?: (value: string) => string
}): ReactNode {
  const { data, limited, fetchedAt, freshness, labels, formatDateTime } = props
  const stamp = stampOf(fetchedAt, formatDateTime)
  return (
    <div className={css.meta}>
      <span className={css.badge} data-feishu-docs-format={data.projection}>
        {data.projection === 'markdown'
          ? labels.markdown
          : labels.xml}
      </span>
      <span className={css.badge} data-feishu-docs-read-only="">
        {labels.readOnly}
      </span>
      {data.revisionId !== undefined && (
        <span className={css.badge}>
          {labels.revision}
          {' '}
          {data.revisionId}
        </span>
      )}
      {freshness !== undefined && (
        <span className={css.badge} data-feishu-docs-freshness={freshness}>
          {labels.freshness}
          :
          {freshnessLabel(freshness, labels)}
        </span>
      )}
      {stamp !== undefined && (
        <span className={css.badge} data-feishu-docs-fetched-at="">
          {labels.fetchedAt}
          {' '}
          {stamp}
        </span>
      )}
      {limited && (
        <span className={css.badge} data-feishu-docs-limited="">
          {labels.limitedFragment}
        </span>
      )}
    </div>
  )
}

/**
 * The read-only XML/Markdown preview.
 *
 * XML is projected through {@link projectXml} into readable blocks; the raw
 * source stays available in a COLLAPSED `<details>` (never the primary view).
 * Markdown uses the shared native renderer, so both projections are readable
 * without a second Markdown implementation.
 * @param props - the rendered read payload.
 */
function ReadPreview(props: {
  readonly read: FeishuDocReadData
  readonly document: ClueFormatRendererProps['document']
  readonly labels: FeishuClientLabels
  readonly formatDateTime?: (value: string) => string
  readonly embedded?: boolean
}): ReactNode {
  const { read, document, labels, formatDateTime, embedded } = props
  const prefix = useId()
  const limited = 'limited' in document && document.limited === true
  // The cap is a rendering bound, not a source read bound. When the source
  // returned the whole content, the user must be able to expand it; claiming
  // the full document is only "available through the source" was misleading.
  const [expanded, setExpanded] = useState(false)
  const collapsible = read.content.length > MAX_PREVIEW_CHARS
  const content = collapsible && !expanded
    ? read.content.slice(0, MAX_PREVIEW_CHARS)
    : read.content
  const xmlBlocks = useMemo(() => read.projection === 'xml'
    ? projectXml(read.content, collapsible && !expanded
        ? MAX_PREVIEW_CHARS
        : Number.POSITIVE_INFINITY, read.sourceUrl)
    : [], [
    read.content,
    read.projection,
    read.sourceUrl,
    collapsible,
    expanded,
  ])
  const fetchedAt = 'fetchedAt' in document && typeof document.fetchedAt === 'string'
    ? document.fetchedAt
    : undefined
  const freshness = 'freshness' in document && typeof document.freshness === 'string'
    ? document.freshness
    : undefined
  const fragmentNote = read.fragment === 'blocks'
    ? labels.fragmentBlocks
    : read.fragment === 'bytes'
      ? labels.fragmentBytes
      : undefined
  return (
    <section className={css.panel} data-feishu-docs-preview="" data-feishu-docs-kind={read.kind}>
      {embedded !== true && (
        <ReadMeta
          data={read}
          limited={limited}
          {...(fetchedAt === undefined
            ? {}
            : { fetchedAt })}
          {...(freshness === undefined
            ? {}
            : { freshness })}
          labels={labels}
          {...(formatDateTime === undefined
            ? {}
            : { formatDateTime })}
        />
      )}
      {embedded !== true && read.title !== '' && <h3 className={css.title}>{read.title}</h3>}
      {embedded !== true && <MdToc scopeSelector="[data-feishu-docs-readable]" />}
      <div data-feishu-docs-readable>
        {content === ''
          ? (
              <p className={css.hint}>{labels.emptyContent}</p>
            )
          : read.projection === 'markdown'
            ? (
                <div className={css.markdownBody} data-feishu-docs-markdown="">
                  <TextDocumentContent text={content} readOnly markdown onChange={() => {}} />
                </div>
              )
            : (
                <div className={css.docBlocks} data-feishu-docs-blocks="">
                  {xmlBlocks.length === 0
                    ? (
                        <p className={css.hint}>
                          {t('cluePreviewBlockUnavailable')}
                          {' '}
                          <SourceLink url={read.sourceUrl} labels={labels} />
                        </p>
                      )
                    : xmlBlocks}
                </div>
              )}
      </div>
      {content !== '' && (
        <Disclosure className={css.rawDetails} data-feishu-docs-raw="" summary={t('clueResourceDetails')}>
          <pre className={css.pre} id={`${prefix}-content`} data-feishu-docs-content="">
            {content}
          </pre>
        </Disclosure>
      )}
      {collapsible && (
        <p className={css.hint} data-feishu-docs-truncated="">
          {labels.contentTruncated}
          {' '}
          <ActionButton
            variant="link"
            size="xs"
            className={css.linkButton}
            data-feishu-docs-expand=""
            aria-expanded={expanded}
            aria-controls={`${prefix}-content`}
            onClick={() => { setExpanded(current => !current) }}
          >
            {expanded ? labels.showLess : labels.showFullContent}
          </ActionButton>
        </p>
      )}
      {fragmentNote !== undefined && (
        <p className={css.hint} data-feishu-docs-fragment={read.fragment}>
          {fragmentNote}
        </p>
      )}
      {embedded !== true && (
        <>
          <p className={css.hint} data-feishu-docs-edit-note="">
            {labels.docsEditScopeNote}
          </p>
          {read.projection === 'markdown' && (
            <p className={css.hint} data-feishu-docs-markdown-read-only="">
              {labels.markdownReadOnly}
            </p>
          )}
          <SourceLink url={read.sourceUrl} labels={labels} />
        </>
      )}
    </section>
  )
}

/** Replace one block's text without dropping any other source-owned field. */
function withBlockText(data: FeishuDocEditData, id: string, text: string): FeishuDocEditData {
  return {
    ...data,
    blocks: data.blocks.map(block => (block.id === id
      ? { ...block, text }
      : block)),
  }
}

/** One editable or read-only entry, interleaved by document order. */
type EditEntry
  = | { readonly kind: 'editable', readonly at: number, readonly block: FeishuDocEditBlock }
    | { readonly kind: 'readOnly', readonly at: number, readonly block: FeishuDocEditData['readOnlyBlocks'][number] }

/** Merge editable and read-only blocks so a table in the middle stays in the middle. */
function editEntriesOf(data: FeishuDocEditData): EditEntry[] {
  return [
    ...data.blocks.map(block => ({ kind: 'editable' as const, at: block.order, block })),
    ...data.readOnlyBlocks.map(block => ({ kind: 'readOnly' as const, at: block.order, block })),
  ].sort((left, right) => left.at - right.at)
}

/** One editable text block. */
function EditBlock(props: {
  readonly block: FeishuDocEditBlock
  readonly labels: FeishuClientLabels
  readonly onChange: (text: string) => void
  readonly disabled: boolean
  readonly describedBy?: string
}): ReactNode {
  const { block, labels, onChange, disabled, describedBy } = props
  const label = `${labels.blocks}: ${block.tag}`
  return (
    <Field label={block.tag} data-feishu-docs-block={block.id} data-feishu-docs-block-tag={block.tag}>
      <TextArea
        className={css.textarea}
        value={block.text}
        rows={block.tag === 'pre'
          ? 6
          : 3}
        spellCheck={false}
        disabled={disabled}
        aria-label={label}
        aria-describedby={describedBy}
        data-feishu-docs-block-input={block.id}
        onChange={(event) => { onChange(event.target.value) }}
      />
    </Field>
  )
}

/** One read-only complex block with its own resource entry, when it has a URL. */
function ReadOnlyBlockRow(props: {
  readonly block: FeishuDocEditData['readOnlyBlocks'][number]
  readonly labels: FeishuClientLabels
}): ReactNode {
  const { block, labels } = props
  return (
    <div className={css.hint} data-feishu-docs-read-only-block={block.tag}>
      <span className={css.badge}>{labels.blockReadOnly}</span>
      {' '}
      {block.text === ''
        ? `(${block.tag})`
        : block.text}
      <span data-feishu-docs-read-only-reason="">
        {' '}
        —
        {' '}
        {block.reason}
      </span>
      {block.url !== undefined && /^https?:\/\//i.test(block.url) && (
        <>
          {' '}
          <a className={css.linkButton} href={block.url} target="_blank" rel="noreferrer">
            {labels.resourceLink}
          </a>
        </>
      )}
    </div>
  )
}

/** The controlled block editor. */
function EditPreview(props: {
  readonly data: FeishuDocEditData
  readonly labels: FeishuClientLabels
  readonly onChange: (data: JsonValue) => void
  readonly onSave?: () => void
  readonly saving: boolean
  readonly embedded?: boolean
}): ReactNode {
  const { data, labels, onChange, onSave, saving, embedded } = props
  const prefix = useId()
  const titleInvalid = data.titleEditable && data.title.trim() === ''
  const emit = (next: FeishuDocEditData): void => { onChange(next as unknown as JsonValue) }
  return (
    <section className={css.panel} data-feishu-docs-editor="" data-feishu-docs-kind={data.kind}>
      {embedded !== true && (
        <div className={css.meta}>
          <span className={css.badge} data-feishu-docs-format="xml">{labels.xml}</span>
          {data.revisionId !== undefined && (
            <span className={css.badge}>
              {labels.revision}
              {' '}
              {data.revisionId}
            </span>
          )}
        </div>
      )}

      <Field
        label={labels.title}
        {...(data.titleEditable
          ? { htmlFor: `${prefix}-title` }
          : {})}
        error={titleInvalid
          ? <span id={`${prefix}-title-error`} data-feishu-docs-error="title">{labels.docsTitleRequired}</span>
          : undefined}
      >
        {data.titleEditable
          ? (
              <TextInput
                id={`${prefix}-title`}
                className={css.input}
                type="text"
                value={data.title}
                disabled={saving}
                data-feishu-docs-title=""
                aria-invalid={titleInvalid}
                aria-describedby={titleInvalid
                  ? `${prefix}-title-error`
                  : undefined}
                onChange={(event) => { emit({ ...data, title: event.target.value }) }}
              />
            )
          : (
              <div className={css.hint} data-feishu-docs-title-read-only="">
                {data.title}
                {' '}
                —
                {labels.blockReadOnly}
              </div>
            )}
      </Field>

      <Field label={labels.blocks}>
        {data.blocks.length === 0 && data.readOnlyBlocks.length === 0 && (
          <p className={css.hint} data-feishu-docs-no-blocks="">{labels.noBlocks}</p>
        )}
        {editEntriesOf(data).map(entry => (entry.kind === 'editable'
          ? (
              <EditBlock
                key={`editable:${entry.block.id}`}
                block={entry.block}
                labels={labels}
                onChange={(text) => { emit(withBlockText(data, entry.block.id, text)) }}
                disabled={saving}
              />
            )
          : (
              <ReadOnlyBlockRow
                key={`read-only:${entry.block.tag}:${entry.at}`}
                block={entry.block}
                labels={labels}
              />
            )))}
      </Field>

      {embedded !== true && (
        <>
          <p className={css.hint} data-feishu-docs-edit-note="">{labels.docsEditScopeNote}</p>
          <SourceLink url={data.sourceUrl} labels={labels} />
        </>
      )}
      {onSave !== undefined && embedded !== true && (
        <ActionFooter end={(
          <ActionButton
            variant="primary"
            busy={saving}
            data-feishu-docs-save=""
            disabled={saving || titleInvalid}
            onClick={() => { onSave() }}
          >
            {saving ? labels.saving : labels.save}
          </ActionButton>
        )}
        />
      )}
    </section>
  )
}

/** Static rendering of an edit payload when the host opened a preview. */
function EditReadOnly(props: {
  readonly data: FeishuDocEditData
  readonly labels: FeishuClientLabels
  readonly embedded?: boolean
}): ReactNode {
  const { data, labels, embedded } = props
  const entries = editEntriesOf(data)
  return (
    <section className={css.panel} data-feishu-docs-preview="" data-feishu-docs-kind={data.kind}>
      {embedded !== true && (
        <>
          <div className={css.meta}>
            <span className={css.badge} data-feishu-docs-format="xml">{labels.xml}</span>
            <span className={css.badge} data-feishu-docs-read-only="">{labels.readOnly}</span>
            {data.revisionId !== undefined && (
              <span className={css.badge}>
                {labels.revision}
                {' '}
                {data.revisionId}
              </span>
            )}
          </div>
          <h3 className={css.title}>{data.title}</h3>
        </>
      )}
      {entries.length === 0
        ? <p className={css.hint} data-feishu-docs-no-blocks="">{labels.noBlocks}</p>
        : (
            <div className={css.docBlocks} data-feishu-docs-blocks="">
              {entries.map(entry => (entry.kind === 'editable'
                ? (
                    <ProjectedBlockRow
                      key={`editable:${entry.block.id}`}
                      block={projectEditBlock(entry.block)}
                    />
                  )
                : (
                    <ReadOnlyBlockRow
                      key={`read-only:${entry.block.tag}:${entry.at}`}
                      block={entry.block}
                      labels={labels}
                    />
                  )))}
            </div>
          )}
      {embedded !== true && (
        <>
          <p className={css.hint}>{labels.docsEditScopeNote}</p>
          <SourceLink url={data.sourceUrl} labels={labels} />
        </>
      )}
    </section>
  )
}

/**
 * The XML/Markdown document renderer (read preview or block editor).
 *
 * The editable form is only dispatched for the XML format. A client-side
 * payload mix-up (an edit document under `feishu.docs.markdown`) must not
 * expose a form whose save the source will reject.
 * @param props - the document renderer props plus localized labels.
 */
export function FeishuDocsPreview(props: FeishuDocsPreviewProps): ReactNode {
  const edit = props.format === FEISHU_FORMATS.docsXml
    ? parseDocEditData(props.document.data)
    : undefined
  if (edit !== undefined) {
    if (props.readOnly) {
      return (
        <EditReadOnly
          data={edit}
          labels={props.labels}
          {...(props.embedded === undefined
            ? {}
            : { embedded: props.embedded })}
        />
      )
    }
    return (
      <EditPreview
        data={edit}
        labels={props.labels}
        onChange={props.onChange}
        {...(props.onSave === undefined
          ? {}
          : { onSave: props.onSave })}
        saving={props.saving}
        {...(props.embedded === undefined
          ? {}
          : { embedded: props.embedded })}
      />
    )
  }
  const read = parseDocReadData(props.document.data)
  if (read === undefined)
    return <InvalidDocument labels={props.labels} />
  return (
    <ReadPreview
      read={read}
      document={props.document}
      labels={props.labels}
      {...(props.formatDateTime === undefined
        ? {}
        : { formatDateTime: props.formatDateTime })}
      {...(props.embedded === undefined
        ? {}
        : { embedded: props.embedded })}
    />
  )
}

/** The editable-block contract is exported for S9 renderer wiring/tests. */
export type { FeishuDocEditBlock, FeishuDocEditData, FeishuDocReadData }

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import type { MarkdownDelegate, MarkdownLabelsLike } from './markdown-types.ts'
import DOMPurify from 'dompurify'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-math'
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { writeClipboard } from './clipboard.ts'
import css from './markdown-text.module.css'

export interface MarkdownTextProps {
  text: string
  labels?: MarkdownLabelsLike
  streaming?: boolean
  sessionId?: string
  pathImages?: unknown
  fileMentions?: unknown
  omitHtml?: boolean
  className?: string
  onOpenLink?: (url: string) => void
}

interface MdNode {
  type: string
  value?: string
  depth?: number
  ordered?: boolean
  start?: number | null
  checked?: boolean | null
  url?: string
  title?: string | null
  identifier?: string
  alt?: string | null
  lang?: string | null
  meta?: string | null
  children?: MdNode[]
}

interface RenderContext {
  delegate: MarkdownDelegate
  labels: MarkdownLabelsLike | undefined
  definitions: Map<string, { url: string, title?: string | null }>
  omitHtml: boolean
}

const MarkdownDelegateContext = createContext<MarkdownDelegate>({})

export function MarkdownDelegateProvider({
  children,
  openExternalLink,
  openFile,
  fileImages,
  getTriggerProps,
  renderCode,
}: MarkdownDelegate & { children?: ReactNode }): ReactNode {
  const delegate = useMemo(() => ({
    openExternalLink,
    openFile,
    fileImages,
    getTriggerProps,
    renderCode,
  }), [
    openExternalLink,
    openFile,
    fileImages,
    getTriggerProps,
    renderCode,
  ])
  return <MarkdownDelegateContext.Provider value={delegate}>{children}</MarkdownDelegateContext.Provider>
}

function useMarkdownDelegate(): MarkdownDelegate {
  return useContext(MarkdownDelegateContext)
}

function parseMarkdown(text: string): MdNode {
  try {
    return fromMarkdown(text, {
      extensions: [
        gfm(),
        math(),
      ],
      mdastExtensions: [
        gfmFromMarkdown(),
        mathFromMarkdown(),
      ],
    }) as unknown as MdNode
  }
  catch {
    return {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'text',
              value: text,
            },
          ],
        },
      ],
    }
  }
}

function collectDefinitions(root: MdNode): Map<string, { url: string, title?: string | null }> {
  const definitions = new Map<string, { url: string, title?: string | null }>()
  const walk = (node: MdNode): void => {
    if (node.type === 'definition' && typeof node.identifier === 'string' && typeof node.url === 'string') {
      const entry: { url: string, title?: string | null } = { url: node.url }
      if (node.title !== undefined)
        entry.title = node.title
      definitions.set(node.identifier.toLowerCase(), entry)
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(root)
  return definitions
}

function isExternalUrl(url: string): boolean {
  return /^(?:https?:|mailto:)/i.test(url)
}

function isLocalFileHref(url: string): boolean {
  if (url.startsWith('#') || isExternalUrl(url) || url.startsWith('//') || url.startsWith('data:'))
    return false
  return !/^[a-z][a-z0-9+.-]*:/i.test(url)
}

function splitFileHref(url: string): { path: string, line?: number } {
  const match = /^(.*?):(\d+)$/.exec(url)
  if (match !== null && match[1] !== undefined) {
    return {
      path: decodeURI(match[1]),
      line: Number(match[2]),
    }
  }
  return {
    path: decodeURI(url),
  }
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

function sanitizeHtml(html: string): string {
  try {
    return DOMPurify.sanitize(html, {
      FORBID_TAGS: [
        'script',
        'style',
        'iframe',
        'object',
        'embed',
        'form',
        'input',
        'button',
        'link',
        'meta',
        'base',
      ],
      FORBID_ATTR: ['style', 'srcset'],
    })
  }
  catch {
    return ''
  }
}

function renderLink(label: ReactNode, url: string, title: string | null | undefined, ctx: RenderContext, key: string): ReactNode {
  const external = isExternalUrl(url)
  const local = isLocalFileHref(url)
  const onClick = (event: ReactMouseEvent<HTMLAnchorElement>): void => {
    if (external && ctx.delegate.openExternalLink !== undefined) {
      event.preventDefault()
      ctx.delegate.openExternalLink(url)
      return
    }
    if (local && ctx.delegate.openFile !== undefined) {
      event.preventDefault()
      const parsed = splitFileHref(url)
      if (parsed.line === undefined)
        ctx.delegate.openFile(parsed.path)
      else
        ctx.delegate.openFile(parsed.path, { line: parsed.line })
    }
  }
  return (
    <a
      key={key}
      className={css.link}
      href={url}
      title={title ?? undefined}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer noopener' : undefined}
      onClick={onClick}
    >
      {label}
    </a>
  )
}

function CodeBlockView({ lang, code, copyLabel, copiedLabel, className }: {
  lang: string
  code: string
  copyLabel: string
  copiedLabel: string
  className?: string
}): ReactNode {
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (copiedTimerRef.current !== null)
      clearTimeout(copiedTimerRef.current)
  }, [])
  const copy = useCallback(() => {
    void writeClipboard(code).then((ok) => {
      if (!ok)
        return
      setCopied(true)
      if (copiedTimerRef.current !== null)
        clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = setTimeout(setCopied, 1500, false)
    })
  }, [code])
  let languageClass: string | undefined
  if (lang !== '')
    languageClass = `language-${lang}`
  let dataLanguage: string | undefined
  if (lang !== '')
    dataLanguage = lang
  let languageLabel = 'text'
  if (lang !== '')
    languageLabel = lang
  return (
    <div className={cx(css.codeBlock, 'md-code-block', className)} data-language={dataLanguage}>
      <div className={css.codeHeader}>
        <span className={css.codeLang}>{languageLabel}</span>
        <button type="button" className={css.codeCopy} onClick={copy}>
          {copied ? copiedLabel : copyLabel}
        </button>
      </div>
      <pre className={css.pre}>
        <code className={languageClass}>{code}</code>
      </pre>
    </div>
  )
}

function renderCodeBlock(node: MdNode, ctx: RenderContext, key: string): ReactNode {
  const lang = (node.lang ?? '').trim()
  const body = (node.value ?? '').replace(/\n$/, '')
  if (ctx.delegate.renderCode !== undefined && lang !== '')
    return <Fragment key={key}>{ctx.delegate.renderCode({ lang, code: body, streaming: false })}</Fragment>
  const copyLabel = ctx.labels?.code?.copyLabel ?? 'Copy'
  const copiedLabel = ctx.labels?.code?.copiedLabel ?? 'Copied'
  return <CodeBlockView key={key} lang={lang} code={body} copyLabel={copyLabel} copiedLabel={copiedLabel} />
}

function renderText(node: MdNode, key: string): ReactNode {
  const value = node.value ?? ''
  const parts = value.split('\n')
  if (parts.length === 1)
    return value
  return (
    <Fragment key={key}>
      {parts.map((part, index) => (
        <Fragment key={`part-${index}`}>
          {index > 0 && <br />}
          {part}
        </Fragment>
      ))}
    </Fragment>
  )
}

function renderNode(node: MdNode, ctx: RenderContext, key: string): ReactNode {
  switch (node.type) {
    case 'root': {
      return <Fragment key={key}>{renderNodes(node.children, ctx)}</Fragment>
    }
    case 'paragraph': {
      return <p key={key} className={css.paragraph}>{renderNodes(node.children, ctx)}</p>
    }
    case 'heading': {
      const depth = Math.min(6, Math.max(1, node.depth ?? 1))
      const content = renderNodes(node.children, ctx)
      if (depth === 1)
        return <h1 key={key} className={css.heading} data-depth={depth}>{content}</h1>
      if (depth === 2)
        return <h2 key={key} className={css.heading} data-depth={depth}>{content}</h2>
      if (depth === 3)
        return <h3 key={key} className={css.heading} data-depth={depth}>{content}</h3>
      if (depth === 4)
        return <h4 key={key} className={css.heading} data-depth={depth}>{content}</h4>
      if (depth === 5)
        return <h5 key={key} className={css.heading} data-depth={depth}>{content}</h5>
      return <h6 key={key} className={css.heading} data-depth={depth}>{content}</h6>
    }
    case 'text': {
      return renderText(node, key)
    }
    case 'emphasis': {
      return <em key={key}>{renderNodes(node.children, ctx)}</em>
    }
    case 'strong': {
      return <strong key={key}>{renderNodes(node.children, ctx)}</strong>
    }
    case 'delete': {
      return <del key={key}>{renderNodes(node.children, ctx)}</del>
    }
    case 'inlineCode': {
      return <code key={key} className={css.inlineCode}>{node.value ?? ''}</code>
    }
    case 'inlineMath': {
      return <span key={key} className={css.inlineMath}>{node.value ?? ''}</span>
    }
    case 'math': {
      return <pre key={key} className={css.mathBlock}>{node.value ?? ''}</pre>
    }
    case 'break': {
      return <br key={key} />
    }
    case 'code': {
      return renderCodeBlock(node, ctx, key)
    }
    case 'blockquote': {
      return <blockquote key={key} className={css.blockquote}>{renderNodes(node.children, ctx)}</blockquote>
    }
    case 'list': {
      if (node.ordered === true) {
        const start = node.start ?? undefined
        return <ol key={key} className={css.list} start={start}>{renderNodes(node.children, ctx)}</ol>
      }
      return <ul key={key} className={css.list}>{renderNodes(node.children, ctx)}</ul>
    }
    case 'listItem': {
      const checked = node.checked
      return (
        <li key={key} className={css.listItem}>
          {checked === true || checked === false
            ? <input type="checkbox" checked={checked} readOnly className={css.taskCheckbox} />
            : null}
          {renderNodes(node.children, ctx)}
        </li>
      )
    }
    case 'link': {
      return renderLink(renderNodes(node.children, ctx), node.url ?? '', node.title, ctx, key)
    }
    case 'linkReference': {
      let definition: { url: string, title?: string | null } | undefined
      if (node.identifier !== undefined)
        definition = ctx.definitions.get(node.identifier.toLowerCase())
      const label = renderNodes(node.children, ctx)
      if (definition === undefined)
        return <Fragment key={key}>{label}</Fragment>
      return renderLink(label, definition.url, definition.title, ctx, key)
    }
    case 'definition': {
      return null
    }
    case 'image': {
      return <img key={key} className={css.image} src={node.url ?? ''} alt={node.alt ?? ''} title={node.title ?? undefined} loading="lazy" />
    }
    case 'imageReference': {
      let definition: { url: string, title?: string | null } | undefined
      if (node.identifier !== undefined)
        definition = ctx.definitions.get(node.identifier.toLowerCase())
      if (definition === undefined)
        return null
      return <img key={key} className={css.image} src={definition.url} alt={node.alt ?? ''} title={definition.title ?? undefined} loading="lazy" />
    }
    case 'thematicBreak': {
      return <hr key={key} className={css.hr} />
    }
    case 'table': {
      return (
        <div key={key} className={css.tableWrap}>
          <table className={css.table}>{renderNodes(node.children, ctx)}</table>
        </div>
      )
    }
    case 'tableRow': {
      return <tr key={key}>{renderNodes(node.children, ctx)}</tr>
    }
    case 'tableCell': {
      return <td key={key} className={css.tableCell}>{renderNodes(node.children, ctx)}</td>
    }
    case 'html': {
      if (ctx.omitHtml)
        return null
      const html = sanitizeHtml(node.value ?? '')
      return (
        <div
          key={key}
          className={css.html}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )
    }
    case 'footnoteDefinition':
    case 'footnoteReference': {
      return null
    }
    default: {
      if (node.children !== undefined)
        return <Fragment key={key}>{renderNodes(node.children, ctx)}</Fragment>
      return node.value ?? null
    }
  }
}

function renderNodes(nodes: readonly MdNode[] | undefined, ctx: RenderContext): ReactNode[] {
  return (nodes ?? []).map((node, index) => renderNode(node, ctx, `node-${index}`))
}

export function MarkdownText({ text, labels, omitHtml, className }: MarkdownTextProps): ReactNode {
  const delegate = useMarkdownDelegate()
  const root = useMemo(() => parseMarkdown(text), [text])
  const definitions = useMemo(() => collectDefinitions(root), [root])
  const ctx: RenderContext = {
    delegate,
    labels,
    definitions,
    omitHtml: omitHtml === true,
  }
  return <div className={cx(css.markdown, className)}>{renderNodes(root.children, ctx)}</div>
}

import type { EditorState, Extension, Range } from '@codemirror/state'
import type { DecorationSet } from '@codemirror/view'
/**
 * Live preview for markdown: one pane, rendered like the preview, source only
 * where the caret is (Typora / Obsidian's "live preview").
 *
 * The editor never stops being an editor. This is a decoration layer over the
 * same CodeMirror document: source lines that are not touched by the caret are
 * dressed with the preview's typography and widgets (headings, paragraphs,
 * lists, task boxes, blockquotes, links, images, rules, GFM tables and fenced
 * code blocks). The lines the caret or selection touches show their Markdown
 * source so they stay editable. Nothing is replaced by a different document,
 * so undo, selection, search, saving and the git gutter keep working.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { Compartment, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import css from './editor.module.css'

/**
 * The lezer node type without adding `@lezer/common` as a direct dependency
 *  (it is a transitive type of the CodeMirror language package).
 */
type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']

/** Per-editor capabilities the widgets need (image paths, copy button copy). */
export interface LivePreviewOptions {
  resolveImage?: (destination: string) => string | undefined
  copyLabel?: string
}

/**
 * A stylesheet class by name. CSS Modules arrive as an index signature under
 *  `noUncheckedIndexedAccess`, so the lookup reads `string | undefined`; the
 *  names here are compile-time constants of this module's own stylesheet, and
 *  the fallback keeps the class readable if the stylesheet ever drops it.
 */
function styleOf(name: string): string {
  return css[name] ?? name
}

/**
 * Above this many lines the live layer stays off: the whole document is
 *  decorated at once (see `build`), and a huge file is not what this is for.
 */
const LIVE_MAX_LINES = 5000

/**
 * A heading level's line class. CSS modules hash these names, so the class
 *  cannot be assembled from a string — the hashed value is read here instead.
 */
function headingClass(level: string): string {
  if (level === '1')
    return styleOf('mdliveH1')
  if (level === '2')
    return styleOf('mdliveH2')
  if (level === '3')
    return styleOf('mdliveH3')
  if (level === '4')
    return styleOf('mdliveH4')
  if (level === '5')
    return styleOf('mdliveH5')
  return styleOf('mdliveH6')
}

/** Marks that wrap inline content and vanish unless the caret is inside. */
const INLINE_MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark'])

const HIDDEN = Decoration.replace({})
const lineClass = (cls: string): Decoration => Decoration.line({ class: cls })
const markClass = (cls: string): Decoration => Decoration.mark({ class: cls })

/** The lines the caret (or a selection) currently touches. */
function activeLines(state: EditorState): Set<number> {
  const set = new Set<number>()
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(range.to).number
    for (let n = first; n <= last; n += 1) set.add(n)
  }
  return set
}

/** Whether any line of `[from, to]` is under the caret. */
function touches(state: EditorState, active: Set<number>, from: number, to: number): boolean {
  const first = state.doc.lineAt(from).number
  const last = state.doc.lineAt(to).number
  for (let n = first; n <= last; n += 1) {
    if (active.has(n))
      return true
  }
  return false
}

/** The range of a node without its leading/trailing syntax marks. */
function inner(node: SyntaxNode): { from: number, to: number } {
  // Lezer stores only the marks as children here — the text between them is
  // implicit — so the sibling chain is `[EmphasisMark, EmphasisMark]` and a
  // `while` loop would walk from one end straight to the other. Strip at most
  // one marker at each end.
  let from = node.from
  let to = node.to
  const head = node.firstChild
  if (head !== null && INLINE_MARKS.has(head.name))
    from = head.to
  const tail = node.lastChild
  if (tail !== null && INLINE_MARKS.has(tail.name) && tail.from > from)
    to = tail.from
  return { from, to }
}

/** The marker span of one inline node (the `**` pairs, the backticks). */
function markSpans(node: SyntaxNode): { from: number, to: number }[] {
  const spans: { from: number, to: number }[] = []
  let child = node.firstChild
  while (child !== null) {
    if (INLINE_MARKS.has(child.name))
      spans.push({ from: child.from, to: child.to })
    child = child.nextSibling
  }
  return spans
}

/** The previous line that has visible text (skipping blank separator lines). */
function previousNonBlankLine(state: EditorState, lineNumber: number): { number: number, from: number, to: number, text: string } | null {
  for (let n = lineNumber - 1; n >= 1; n -= 1) {
    const line = state.doc.line(n)
    if (line.text.trim() !== '')
      return line
  }
  return null
}

/** Whether a source line is a horizontal rule (the block before a heading). */
const RULE_LINE = /^\s*([-*_])(\s*\1){2,}\s*$/

function resolveImageSource(destination: string, resolve: ((destination: string) => string | undefined) | undefined): string | undefined {
  const trimmed = destination.trim().replace(/^<|>$/g, '')
  if (/^https?:\/\//i.test(trimmed))
    return trimmed
  return resolve?.(trimmed)
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const dot = document.createElement('span')
    dot.className = styleOf('mdliveBullet')
    dot.textContent = '•'
    return dot
  }

  eq(): boolean {
    return true
  }
}

const BULLET = new BulletWidget()

/** A GFM task box that writes `[ ]` / `[x]` back into the source. */
class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly at: number) {
    super()
  }

  eq(other: TaskWidget): boolean {
    return other.checked === this.checked && other.at === this.at
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = styleOf('mdliveCheck')
    box.checked = this.checked
    box.addEventListener('mousedown', (event) => { event.preventDefault() })
    box.addEventListener('click', (event) => {
      event.preventDefault()
      view.dispatch({
        changes: {
          from: this.at,
          to: this.at + 3,
          insert: this.checked ? '[ ]' : '[x]',
        },
      })
    })
    return box
  }

  ignoreEvent(): boolean {
    return false
  }
}

interface ParsedTable {
  header: string[]
  rows: string[][]
  aligns: ('' | 'left' | 'center' | 'right')[]
}

/** Split a table row on its unescaped pipes. */
function cells(line: string): string[] {
  const body = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '')
  const out: string[] = []
  let current = ''
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (ch === '\\' && body[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      out.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  out.push(current.trim())
  return out
}

/** A GFM table block, or null when the lines are not one. */
function parseTable(source: string): ParsedTable | null {
  const lines = source.split('\n').filter(line => line.trim() !== '')
  if (lines.length < 2)
    return null
  const [headerLine, alignLine] = lines
  if (headerLine === undefined || alignLine === undefined)
    return null
  if (!/^\s*(?:\|\s*)?:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(alignLine))
    return null
  const header = cells(headerLine)
  const aligns = cells(alignLine).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right)
      return 'center' as const
    if (right)
      return 'right' as const
    if (left)
      return 'left' as const
    return '' as const
  })
  const rows = lines.slice(2).map(cells)
  if (header.length === 0)
    return null
  return { header, rows, aligns }
}

/** Basic inline markdown inside a cell: `**bold**`, `*em*`, `~~del~~`, `` `code` ``. */
function inlineInto(target: HTMLElement, text: string): void {
  const pattern = /(\*\*[^*]+\*\*|~~[^~]+~~|\*[^*]+\*|`[^`]+`)/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0
    if (at > last)
      target.appendChild(document.createTextNode(text.slice(last, at)))
    const token = match[0]
    const el = document.createElement(
      token.startsWith('**')
        ? 'strong'
        : token.startsWith('~~')
          ? 'del'
          : token.startsWith('`')
            ? 'code'
            : 'em',
    )
    el.textContent = token.replace(/^\*\*|\*\*$/g, '').replace(/^~~|~~$/g, '').replace(/^[`*]|[`*]$/g, '')
    target.appendChild(el)
    last = at + token.length
  }
  if (last < text.length)
    target.appendChild(document.createTextNode(text.slice(last)))
}

/** A rendered table; clicking it drops the caret into the source instead. */
class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly at: number) {
    super()
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source && other.at === this.at
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = styleOf('mdliveTableWrap')
    const parsed = parseTable(this.source)
    if (parsed === null)
      return wrap
    const table = document.createElement('table')
    const fill = parsed.header.length < 4
    table.className = `${styleOf('mdliveTable')}${fill
      ? ` ${styleOf('mdliveTableFill')}`
      : ''}`
    const head = document.createElement('thead')
    const headRow = document.createElement('tr')
    parsed.header.forEach((cell, index) => {
      const th = document.createElement('th')
      if (parsed.aligns[index] !== undefined && parsed.aligns[index] !== '') {
        th.style.textAlign = parsed.aligns[index]
      }
      inlineInto(th, cell)
      headRow.appendChild(th)
    })
    head.appendChild(headRow)
    table.appendChild(head)
    if (parsed.rows.length > 0) {
      const body = document.createElement('tbody')
      for (const row of parsed.rows) {
        const tr = document.createElement('tr')
        for (let index = 0; index < parsed.header.length; index += 1) {
          const td = document.createElement('td')
          const align = parsed.aligns[index]
          if (align !== undefined && align !== '') {
            td.style.textAlign = align
          }
          inlineInto(td, row[index] ?? '')
          tr.appendChild(td)
        }
        body.appendChild(tr)
      }
      table.appendChild(body)
    }
    wrap.appendChild(table)
    wrap.addEventListener('mousedown', (event) => {
      event.preventDefault()
      view.dispatch({
        selection: { anchor: this.at },
      })
      view.focus()
    })
    return wrap
  }

  ignoreEvent(): boolean {
    return false
  }
}

interface ParsedFence {
  lang: string
  code: string
}

/** Parse a fenced code block (or an indented code block) into its info and body. */
function parseFence(source: string): ParsedFence {
  const lines = source.split('\n')
  const openMatch = /^\s*(`{3,}|~{3,})\s*([^`\s]*)/.exec(lines[0] ?? '')
  if (openMatch === null) {
    // Indented code block: strip one four-space level (or a tab) from every line.
    const code = lines.map(line => line.replace(/^(?: {4}|\t)/, '')).join('\n')
    return { lang: '', code }
  }
  const fence = openMatch[1] ?? '```'
  const lang = openMatch[2] ?? ''
  let end = lines.length
  for (let i = lines.length - 1; i > 0; i -= 1) {
    const trimmed = (lines[i] ?? '').trim()
    if (trimmed.startsWith(fence.slice(0, 3)) && trimmed.replaceAll(fence[0] ?? '`', '') === '') {
      end = i
      break
    }
  }
  return {
    lang,
    code: lines.slice(1, end).join('\n'),
  }
}

/**
 * A rendered fenced code block styled like the preview; clicking it drops the
 *  caret onto the block so editing happens on the source lines.
 */
class CodeWidget extends WidgetType {
  constructor(readonly source: string, readonly at: number, readonly copyLabel: string) {
    super()
  }

  eq(other: CodeWidget): boolean {
    return other.source === this.source && other.at === this.at && other.copyLabel === this.copyLabel
  }

  toDOM(view: EditorView): HTMLElement {
    const parsed = parseFence(this.source)
    const wrap = document.createElement('div')
    wrap.className = styleOf('mdliveCodeBlock')
    const header = document.createElement('div')
    header.className = styleOf('mdliveCodeHeader')
    const lang = document.createElement('span')
    lang.className = styleOf('mdliveCodeLang')
    lang.textContent = parsed.lang || 'text'
    const actions = document.createElement('div')
    actions.className = styleOf('mdliveCodeActions')
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = styleOf('mdliveCodeAction')
    copy.setAttribute('aria-label', this.copyLabel)
    copy.title = this.copyLabel
    copy.textContent = '⧉'
    copy.addEventListener('mousedown', (event) => { event.preventDefault() })
    copy.addEventListener('click', (event) => {
      event.preventDefault()
      void navigator.clipboard?.writeText(parsed.code)
    })
    actions.appendChild(copy)
    header.append(lang, actions)
    const pre = document.createElement('pre')
    pre.className = styleOf('mdliveCodePre')
    const code = document.createElement('code')
    code.textContent = parsed.code
    pre.appendChild(code)
    wrap.append(header, pre)
    wrap.addEventListener('mousedown', (event) => {
      if ((event.target as HTMLElement | null)?.closest('button') !== null)
        return
      event.preventDefault()
      view.dispatch({
        selection: { anchor: this.at },
      })
      view.focus()
    })
    return wrap
  }

  ignoreEvent(): boolean {
    return false
  }
}

/**
 * A markdown image rendered from its resolved destination, or its alt text
 *  when the destination cannot be resolved safely.
 */
class ImageWidget extends WidgetType {
  constructor(readonly src: string | undefined, readonly alt: string, readonly raw: string) {
    super()
  }

  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt && other.raw === this.raw
  }

  toDOM(): HTMLElement {
    if (this.src === undefined) {
      const fallback = document.createElement('span')
      fallback.className = styleOf('mdliveImageAlt')
      fallback.textContent = this.alt
      return fallback
    }
    const image = document.createElement('img')
    image.className = styleOf('mdliveImage')
    image.src = this.src
    image.alt = this.alt
    image.loading = 'lazy'
    return image
  }

  ignoreEvent(): boolean {
    return false
  }
}

/**
 * A horizontal rule rendered like the preview's 0.5px line; clicking it moves
 *  the caret to its source line.
 */
class RuleWidget extends WidgetType {
  constructor(readonly at: number) {
    super()
  }

  eq(other: RuleWidget): boolean {
    return other.at === this.at
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div')
    box.className = styleOf('mdliveHrBox')
    const rule = document.createElement('hr')
    rule.className = styleOf('mdliveHr')
    box.appendChild(rule)
    box.addEventListener('mousedown', (event) => {
      event.preventDefault()
      view.dispatch({
        selection: { anchor: this.at },
      })
      view.focus()
    })
    return box
  }

  ignoreEvent(): boolean {
    return false
  }
}

/**
 * Build the decoration set for the whole document.
 *
 *  A StateField (not a ViewPlugin) is required: rendered tables, fenced code
 *  blocks and rules are BLOCK widgets, and CodeMirror refuses block decorations
 *  from plugins — the whole set is dropped and nothing renders. The whole
 *  document is walked rather than the viewport for the same reason (a state
 *  field has no viewport), so the document is parsed eagerly up to a small time
 *  budget first.
 */
function build(state: EditorState, options: LivePreviewOptions): DecorationSet {
  if (state.doc.lines > LIVE_MAX_LINES)
    return Decoration.none
  ensureSyntaxTree(state, state.doc.length, 60)
  const active = activeLines(state)

  // The tree walk is not position-sorted across node kinds, so every range is
  // collected first and handed to `Decoration.set(…, true)` (sort) at the end.
  const ranges: Range<Decoration>[] = []
  // One line can carry several classes (a fence inside a quote); the same
  // class twice on the same line is never wanted.
  const lined = new Set<string>()
  /**
   * Ranges replaced by block widgets or shown as verbatim code source: blank
   *  separator lines inside them must not be collapsed.
   */
  const covered: { from: number, to: number }[] = []

  const addLines = (from: number, to: number, cls: string): void => {
    const last = state.doc.lineAt(to).to
    let pos = state.doc.lineAt(from).from
    for (;;) {
      const key = `${cls}:${pos}`
      if (!lined.has(key)) {
        lined.add(key)
        ranges.push(lineClass(cls).range(pos))
      }
      const line = state.doc.lineAt(pos)
      if (line.to >= last || line.number === state.doc.lines)
        break
      pos = line.to + 1
    }
  }

  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter: (node) => {
      const name = node.name
      const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name)
      const level = heading?.[1]
      if (level !== undefined) {
        const first = state.doc.lineAt(node.from)
        if (name.startsWith('Setext')) {
          ranges.push(lineClass(headingClass(level)).range(first.from))
        }
        else {
          addLines(node.from, node.to, headingClass(level))
        }
        const prev = previousNonBlankLine(state, first.number)
        if (prev !== null && !RULE_LINE.test(prev.text)) {
          ranges.push(lineClass(styleOf('mdliveHeadingSpaced')).range(first.from))
        }
        return
      }
      if (name === 'HeaderMark') {
        if (!touches(state, active, node.from, node.to)) {
          let end = node.to
          if (end < state.doc.length && state.doc.sliceString(end, end + 1) === ' ')
            end += 1
          ranges.push(HIDDEN.range(node.from, end))
        }
        return
      }
      if (name === 'InlineCode') {
        const tree = node.node
        const span = inner(tree)
        if (span.to > span.from)
          ranges.push(markClass(styleOf('mdliveCode')).range(span.from, span.to))
        if (!touches(state, active, node.from, node.to)) {
          for (const mark of markSpans(tree)) ranges.push(HIDDEN.range(mark.from, mark.to))
        }
        // Inline code has no nested markdown; skipping its CodeMark children
        // keeps them from being styled like a code-fence delimiter.
        return false
      }
      if (name === 'Emphasis' || name === 'StrongEmphasis' || name === 'Strikethrough') {
        // `enter` hands over a lightweight ref; only `.node` carries children.
        const tree = node.node
        const span = inner(tree)
        const cls = name === 'StrongEmphasis'
          ? styleOf('mdliveStrong')
          : name === 'Emphasis'
            ? styleOf('mdliveEm')
            : styleOf('mdliveStrike')
        if (span.to > span.from)
          ranges.push(markClass(cls).range(span.from, span.to))
        if (!touches(state, active, node.from, node.to)) {
          for (const mark of markSpans(tree)) ranges.push(HIDDEN.range(mark.from, mark.to))
        }
        return
      }
      if (name === 'Link') {
        if (touches(state, active, node.from, node.to))
          return false
        const tree = node.node
        const marks: { from: number, to: number }[] = []
        let url: { from: number, to: number } | undefined
        for (let child = tree.firstChild; child !== null; child = child.nextSibling) {
          if (child.name === 'URL')
            url = { from: child.from, to: child.to }
          else if (child.name === 'LinkMark')
            marks.push({ from: child.from, to: child.to })
        }
        const start = marks[0]?.to ?? node.from
        const end = marks[1]?.from ?? url?.from ?? node.to
        if (end > start)
          ranges.push(markClass(styleOf('mdliveLink')).range(start, end))
        for (const mark of marks) ranges.push(HIDDEN.range(mark.from, mark.to))
        if (url !== undefined)
          ranges.push(HIDDEN.range(url.from, url.to))
        return false
      }
      if (name === 'URL') {
        if (!touches(state, active, node.from, node.to)) {
          ranges.push(markClass(styleOf('mdliveLink')).range(node.from, node.to))
        }
        return
      }
      if (name === 'Image') {
        if (touches(state, active, node.from, node.to))
          return false
        const tree = node.node
        const marks: { from: number, to: number }[] = []
        let url: { from: number, to: number } | undefined
        for (let child = tree.firstChild; child !== null; child = child.nextSibling) {
          if (child.name === 'URL')
            url = { from: child.from, to: child.to }
          else if (child.name === 'LinkMark')
            marks.push({ from: child.from, to: child.to })
        }
        if (url === undefined)
          return false
        const altStart = marks[0]?.to ?? node.from
        const altEnd = marks[1]?.from ?? url.from
        const alt = state.doc.sliceString(altStart, altEnd)
        const destination = state.doc.sliceString(url.from, url.to)
        const src = resolveImageSource(destination, options.resolveImage)
        if (node.to > node.from) {
          ranges.push(Decoration.replace({
            widget: new ImageWidget(src, alt, destination),
          }).range(node.from, node.to))
        }
        return false
      }
      if (name === 'Blockquote') {
        addLines(node.from, node.to, styleOf('mdliveQuote'))
        return
      }
      if (name === 'QuoteMark') {
        if (!touches(state, active, node.from, node.to)) {
          let end = node.to
          if (end < state.doc.length && state.doc.sliceString(end, end + 1) === ' ')
            end += 1
          ranges.push(HIDDEN.range(node.from, end))
        }
        return
      }
      if (name === 'ListMark') {
        const text = state.doc.sliceString(node.from, node.to)
        if (text === '-' || text === '*' || text === '+') {
          if (!touches(state, active, node.from, node.to)) {
            ranges.push(Decoration.replace({ widget: BULLET }).range(node.from, node.to))
          }
        }
        return
      }
      if (name === 'TaskMarker') {
        const text = state.doc.sliceString(node.from, node.to)
        if (!touches(state, active, node.from, node.to) && /^\[[ x]\]$/i.test(text)) {
          ranges.push(Decoration.replace({
            widget: new TaskWidget(text !== '[ ]', node.from),
          }).range(node.from, node.to))
        }
        return
      }
      if (name === 'HorizontalRule') {
        if (touches(state, active, node.from, node.to))
          return
        const line = state.doc.lineAt(node.from)
        const lastLine = state.doc.lineAt(node.to)
        if (line.from === node.from && lastLine.to === node.to) {
          ranges.push(Decoration.replace({
            widget: new RuleWidget(node.from),
            block: true,
          }).range(node.from, node.to))
          covered.push({ from: node.from, to: node.to })
        }
        else {
          ranges.push(HIDDEN.range(node.from, node.to))
          addLines(node.from, node.to, styleOf('mdliveRule'))
        }
        return
      }
      if (name === 'FencedCode' || name === 'CodeBlock') {
        if (touches(state, active, node.from, node.to)) {
          covered.push({ from: node.from, to: node.to })
          addLines(node.from, node.to, styleOf('mdliveFence'))
          return
        }
        const line = state.doc.lineAt(node.from)
        const lastLine = state.doc.lineAt(node.to)
        if (line.from === node.from && lastLine.to === node.to) {
          const source = state.doc.sliceString(node.from, node.to)
          ranges.push(Decoration.replace({
            widget: new CodeWidget(source, node.from, options.copyLabel ?? 'Copy'),
            block: true,
          }).range(node.from, node.to))
          covered.push({ from: node.from, to: node.to })
          return false
        }
        addLines(node.from, node.to, styleOf('mdliveFence'))
        return
      }
      if (name === 'CodeMark' || name === 'CodeInfo') {
        // Only reached inside a code block that is being edited (the caret is
        // inside it): dim the fence so the code reads as the content.
        ranges.push(markClass(styleOf('mdliveFenceMark')).range(node.from, node.to))
        return
      }
      if (name === 'Table') {
        if (touches(state, active, node.from, node.to)) {
          covered.push({ from: node.from, to: node.to })
          return false
        }
        const source = state.doc.sliceString(node.from, node.to)
        const line = state.doc.lineAt(node.from)
        // A block widget must start and end on line boundaries: replace the
        // whole table block, from the first line's start to the last line's end.
        const lastLine = state.doc.lineAt(node.to)
        if (line.from !== node.from || lastLine.to !== node.to)
          return
        ranges.push(Decoration.replace({
          widget: new TableWidget(source, node.from),
          block: true,
        }).range(node.from, node.to))
        covered.push({ from: node.from, to: node.to })
        return false
      }
    },
  })

  // Blank separator lines shrink to the preview's block gap (16px) while the
  // caret is elsewhere; the line the caret sits on keeps its normal height.
  // Lines inside rendered blocks or verbatim code source are left alone.
  covered.sort((a, b) => a.from - b.from)
  let coverIndex = 0
  for (let n = 1; n <= state.doc.lines; n += 1) {
    const line = state.doc.line(n)
    while (coverIndex < covered.length && covered[coverIndex]!.to < line.from) coverIndex += 1
    const inside = coverIndex < covered.length
      && covered[coverIndex]!.from <= line.from
      && covered[coverIndex]!.to >= line.to
    if (inside || active.has(n) || line.text.trim() !== '')
      continue
    const key = `${styleOf('mdliveBlank')}:${line.from}`
    if (lined.has(key))
      continue
    lined.add(key)
    ranges.push(lineClass(styleOf('mdliveBlank')).range(line.from))
  }

  // `true` = sort before building: the tree walk visits parents and children
  // out of position order, and line decorations tie with inline ones.
  return Decoration.set(ranges, true)
}

/**
 * One controller per editor view: the live StateField is bound to this
 *  editor's image resolver / copy label, and its compartment toggles the layer
 *  without rebuilding the view (document, undo history and scroll survive).
 */
export function createLivePreview(options: LivePreviewOptions = {}): {
  extension: (on: boolean) => Extension
  set: (view: EditorView, on: boolean) => void
} {
  const field = StateField.define<DecorationSet>({
    create: state => build(state, options),
    update: (value, tr) => {
      if (tr.docChanged || tr.selection !== undefined)
        return build(tr.state, options)
      // A background parse pass can finish between keystrokes: the tree object
      // changes without the document, and the decorations built from the older
      // tree are stale.
      if (syntaxTree(tr.state) !== syntaxTree(tr.startState))
        return build(tr.state, options)
      return value
    },
    provide: f => EditorView.decorations.from(f),
  })
  const compartment = new Compartment()
  return {
    extension: (on: boolean): Extension => compartment.of(on
      ? field
      : []),
    set: (view: EditorView, on: boolean): void => {
      view.dispatch({
        effects: compartment.reconfigure(on
          ? field
          : []),
      })
    },
  }
}

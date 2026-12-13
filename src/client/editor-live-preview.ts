/**
 * Live preview for markdown: one pane, rendered in place, source only where the
 * caret is (Typora / Obsidian's "live preview").
 *
 * The editor never stops being an editor — this is a decoration layer, not a
 * second renderer. Markdown STRUCTURE is styled inline (heading sizes, list
 * dots, quote bars, code blocks, tables) and the syntax marks around inline
 * spans (`**`, `_`, `` ` ``, `~~`, `>`, `#`) are hidden, except on the lines
 * the caret touches: there the raw markdown comes back so it stays editable.
 * Nothing is replaced by a different document, so undo, selection, search and
 * the git gutter all keep working.
 *
 * Deliberately NOT handled here: links and images (they need the page's media
 * base and the host's navigation policy; the rendered preview already owns
 * that surface) — their source stays visible.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { Compartment, StateField } from '@codemirror/state'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import css from './sidebar.module.css'

/** A stylesheet class by name. CSS Modules arrive as an index signature under
 *  `noUncheckedIndexedAccess`, so the lookup reads `string | undefined`; the
 *  names here are compile-time constants of this module's own stylesheet, and
 *  the fallback keeps the class readable if the stylesheet ever drops it. */
function styleOf(name: string): string {
  return css[name] ?? name
}

/** Above this many lines the live layer stays off: the whole document is
 *  decorated at once (see `build`), and a huge file is not what this is for. */
const LIVE_MAX_LINES = 5000

/** A heading level's line class. CSS modules hash these names, so the class
 *  cannot be assembled from a string — the hashed value is read here instead. */
function headingClass(level: string): string {
  if (level === '1') return styleOf('mdliveH1')
  if (level === '2') return styleOf('mdliveH2')
  if (level === '3') return styleOf('mdliveH3')
  if (level === '4') return styleOf('mdliveH4')
  if (level === '5') return styleOf('mdliveH5')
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
  for (let n = first; n <= last; n += 1) if (active.has(n)) return true
  return false
}

/** The range of a node without its leading/trailing syntax marks. */
function inner(node: SyntaxNode): { from: number; to: number } {
  // Lezer stores only the marks as children here — the text between them is
  // implicit — so the sibling chain is `[EmphasisMark, EmphasisMark]` and a
  // `while` loop would walk from one end straight to the other. Strip at most
  // one marker at each end.
  let from = node.from
  let to = node.to
  const head = node.firstChild
  if (head !== null && INLINE_MARKS.has(head.name)) from = head.to
  const tail = node.lastChild
  if (tail !== null && INLINE_MARKS.has(tail.name) && tail.from > from) to = tail.from
  return { from, to }
}

/** The marker span of one inline node (the `**` pairs, the backticks). */
function markSpans(node: SyntaxNode): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = []
  let child = node.firstChild
  while (child !== null) {
    if (INLINE_MARKS.has(child.name)) spans.push({ from: child.from, to: child.to })
    child = child.nextSibling
  }
  return spans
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

/** Build the decoration set for the whole document.
 *
 *  A StateField (not a ViewPlugin) is required because the set carries line
 *  decorations for the whole document rather than a viewport slice, and a later
 *  block-level element (the GFM table) cannot come from a plugin at all. The
 *  whole document is walked, so it is parsed eagerly up to a small time budget
 *  first. */
function build(state: EditorState): DecorationSet {
  if (state.doc.lines > LIVE_MAX_LINES) return Decoration.none
  ensureSyntaxTree(state, state.doc.length, 60)
  const active = activeLines(state)

  // The tree walk is not position-sorted across node kinds, so every range is
  // collected first and handed to `Decoration.set(…, true)` (sort) at the end.
  const ranges: Range<Decoration>[] = []
  // One line can carry several classes (a fence inside a quote); the same
  // class twice on the same line is never wanted.
  const lined = new Set<string>()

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
      if (line.to >= last || line.number === state.doc.lines) break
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
        addLines(node.from, node.to, headingClass(level))
        return
      }
      if (name === 'HeaderMark') {
        if (!touches(state, active, node.from, node.to)) ranges.push(HIDDEN.range(node.from, node.to))
        return
      }
      if (name === 'Emphasis' || name === 'StrongEmphasis' || name === 'Strikethrough' || name === 'InlineCode') {
        // `enter` hands over a lightweight ref; only `.node` carries children.
        const tree = node.node
        const span = inner(tree)
        const cls = name === 'StrongEmphasis' ? styleOf('mdliveStrong')
          : name === 'Emphasis' ? styleOf('mdliveEm')
            : name === 'Strikethrough' ? styleOf('mdliveStrike')
              : styleOf('mdliveCode')
        if (span.to > span.from) ranges.push(markClass(cls).range(span.from, span.to))
        if (!touches(state, active, node.from, node.to)) {
          for (const mark of markSpans(tree)) ranges.push(HIDDEN.range(mark.from, mark.to))
        }
        return
      }
      if (name === 'Blockquote') {
        addLines(node.from, node.to, styleOf('mdliveQuote'))
        return
      }
      if (name === 'QuoteMark') {
        if (!touches(state, active, node.from, node.to)) ranges.push(HIDDEN.range(node.from, node.to))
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
      if (name === 'HorizontalRule') {
        if (!touches(state, active, node.from, node.to)) {
          ranges.push(HIDDEN.range(node.from, node.to))
          addLines(node.from, node.to, styleOf('mdliveRule'))
        }
        return
      }
      if (name === 'FencedCode' || name === 'CodeBlock') {
        addLines(node.from, node.to, styleOf('mdliveFence'))
        return
      }
      if (name === 'CodeMark' || name === 'CodeInfo') {
        // The fence itself stays visible (it is the block's handle); it is only
        // dimmed so the code inside reads as the content.
        ranges.push(markClass(styleOf('mdliveFenceMark')).range(node.from, node.to))
        return
      }
    },
  })

  // `true` = sort before building: the tree walk visits parents and children
  // out of position order, and line decorations tie with inline ones.
  return Decoration.set(ranges, true)
}

const liveField = StateField.define<DecorationSet>({
  create: state => build(state),
  update: (value, tr) => {
    if (tr.docChanged || tr.selection !== undefined) return build(tr.state)
    // A background parse pass can finish between keystrokes: the tree object
    // changes without the document, and the decorations built from the older
    // tree are stale.
    if (syntaxTree(tr.state) !== syntaxTree(tr.startState)) return build(tr.state)
    return value
  },
  provide: field => EditorView.decorations.from(field),
})

/** The compartment that carries the live layer, so a mode flip installs or
 *  removes it without rebuilding the view (document, history and scroll
 *  survive — the same pattern as the theme and gutter compartments). */
const liveCompartment = new Compartment()

/** The live layer's initial extension, in its compartment (empty when the
 *  editor opens in source mode). */
export function livePreviewExtension(on: boolean): Extension {
  return liveCompartment.of(on ? liveField : [])
}

/** Install or remove the live layer on an existing view. */
export function setLivePreview(view: EditorView, on: boolean): void {
  view.dispatch({ effects: liveCompartment.reconfigure(on ? liveField : []) })
}

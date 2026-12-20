import type { PendingReference } from './conversation-draft.ts'
/**
 * Pure payload builders for the "add selection to conversation" popup in the
 * text viewers (markdown preview + the catch-all code viewer). Everything
 * here is string math — no React, no ctx — so the unit tests cover it
 * directly.
 *
 * Insert shape (agreed with the product owner):
 * - The compact chip label is `相对路径:起止行`; the complete selection is
 *   carried in a fenced payload expanded only when the message is sent.
 * - Selection length never silently turns the payload into a path-only hint.
 * - The path is relative to the session cwd (the same projection the
 *   explorer's @ button uses); an unknown cwd falls back to the absolute
 *   path.
 * - Line numbers: single-line selections write `path:12`, multi-line write
 *   `path:12-15`. The markdown preview cannot map rendered DOM back to
 *   source lines directly, so it reverse-searches the selected text in the
 *   source and only reports lines on an unambiguous hit (see
 *   {@link linesOfSelection}).
 *
 * The two halves travel separately (see {@link PendingReference}).
 */
import { relativeTo } from '../explorer/paths.ts'

/** The source line span a selection maps to (1-based, inclusive). */
export interface SelectionLines {
  start: number
  end: number
}

/**
 * The fence info line: `rel[:start[-end]]` — lines are omitted entirely
 * when unknown (the preview reverse-search missed).
 */
export function headerOf(path: string, cwd: string | undefined, lines?: SelectionLines): string {
  const rel = cwd !== undefined
    ? relativeTo(cwd, path)
    : path
  if (lines === undefined)
    return rel
  if (lines.end > lines.start)
    return `${rel}:${lines.start}-${lines.end}`
  return `${rel}:${lines.start}`
}

/**
 * The chip label's identity: `file Lstart[-end]` — the file's basename plus
 * the line span, mirroring the header's line variants (a single line keeps
 * just `Lstart`; unknown lines drop the `L` part). Deliberately NO sequence
 * number: file+lines IS the identity, so deleting a chip from the draft can
 * never leave a numbering gap — the next quote simply names itself again.
 */
export function whereOf(path: string, lines?: SelectionLines): string {
  const file = path.replace(/\\/g, '/').split('/').at(-1) ?? path
  if (lines === undefined)
    return file
  if (lines.end > lines.start)
    return `${file} L${lines.start}-${lines.end}`
  return `${file} L${lines.start}`
}

/**
 * The composer payload keeps a compact chip label and complete model text.
 * No file appearance is attached: a fenced selection is not an openable path.
 */
export function buildSelectionInsert(
  path: string,
  cwd: string | undefined,
  lines: SelectionLines | undefined,
  selected: string,
): PendingReference {
  const header = headerOf(path, cwd, lines)
  return { label: header, text: `\`\`\`${header}\n${selected}\n\`\`\`` }
}

/** 1-based line number of a character index in a text. */
function lineAt(source: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n')
      line++
  }
  return line
}

/**
 * Reverse-map a rendered-DOM selection back to source line numbers. The
 * preview selection is plain text (block boundaries come out as `\n`), so
 * this is a best-effort substring search: a single trailing newline is
 * stripped first (DOM block selections tend to carry one), and only an
 * EXACTLY-ONE occurrence yields lines — an ambiguous or missing match
 * returns null (the header then carries the path without line numbers).
 */
export function linesOfSelection(source: string, selected: string): SelectionLines | null {
  const text = selected.endsWith('\n')
    ? selected.slice(0, -1)
    : selected
  if (text === '')
    return null
  const at = source.indexOf(text)
  if (at === -1)
    return null
  if (source.includes(text, at + 1))
    return null
  return {
    start: lineAt(source, at),
    end: lineAt(source, at + Math.max(text.length - 1, 0)),
  }
}

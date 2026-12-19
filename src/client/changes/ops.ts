/**
 * 将会话日志中的直接调用与 PTC 子调用整理为文件操作，供本轮文件视角使用。
 */
import type { SidebarSessionEvent } from '../../shared/context-types.ts'
import { resolveNativeSidebarPath } from '../explorer/paths.ts'

/** The file-touching operation kinds the tracer distinguishes. */
export type FileOpKind = 'read' | 'write' | 'edit'

/** One extracted file operation. */
export interface FileOp {
  /** 直接调用使用 callId，PTC 子调用使用 subCallId。 */
  readonly callId: string
  /** 一次调用拆成多条记录时的行身份（apply_patch）；其余操作沿用 callId。 */
  readonly id?: string
  readonly kind: FileOpKind
  /** Path resolved against the session cwd when available. */
  readonly path: string
  /** Unix epoch ms of the call; the result time when only that is known. */
  readonly time: number
  /** True while the call has no result yet. */
  readonly running: boolean
  /** True when the result reported an error. */
  readonly isError: boolean
  /** The result's error text when isError; presented instead of the payload. */
  readonly errorText?: string
  /** For 'edit': the model's exact replacement payload. */
  readonly edit?: { oldString: string, newString: string }
  /** For 'write': the full new content. */
  readonly content?: string
  /** For 'read': the file content returned by the tool result. */
  readonly read?: string
}

/** The stable identity of one row: split apply_patch rows mint an id. */
export function fileOpId(op: FileOp): string {
  return op.id ?? op.callId
}

/** Tool names mapped to each op kind; unknown names are ignored. */
const READ_TOOLS = new Set(['read', 'view', 'see'])
const WRITE_TOOLS = new Set(['write', 'create'])
const EDIT_TOOLS = new Set([
  'edit',
  'str_replace',
  'str-replace-editor',
  'multi-edit',
])

/** Classify one tool name; undefined when the tool touches no file. */
function kindOf(name: string): FileOpKind | undefined {
  if (READ_TOOLS.has(name))
    return 'read'
  if (WRITE_TOOLS.has(name))
    return 'write'
  if (EDIT_TOOLS.has(name))
    return 'edit'
  return undefined
}

/**
 * Parse one tool-call arguments JSON body defensively: the payload is
 * model-emitted wire data, so every field is checked before use.
 */
function parseArgs(argsRaw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(argsRaw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      return {}
    return parsed as Record<string, unknown>
  }
  catch {
    return {}
  }
}

/** One parsed apply_patch section, before paths are resolved against cwd. */
interface ParsedPatchOp {
  readonly kind: FileOpKind
  readonly path: string
  readonly content?: string
  readonly edit?: { readonly oldString: string, readonly newString: string }
}

/** One open `*** ... File:` section while scanning an apply_patch payload. */
interface PatchSection {
  readonly kind: 'add' | 'update' | 'delete'
  readonly path: string
  moveTo?: string
  readonly added: string[]
  readonly oldLines: string[]
  readonly newLines: string[]
  hasHunk: boolean
}

/** Finish one parsed patch section; additions are writes, every other file is an edit. */
function finishPatchSection(section: PatchSection): ParsedPatchOp | undefined {
  const path = section.kind === 'update' && section.moveTo !== undefined && section.moveTo !== ''
    ? section.moveTo
    : section.path
  if (path === '')
    return undefined
  if (section.kind === 'add') {
    return {
      kind: 'write',
      path,
      content: section.added.map(line => `${line}\n`).join(''),
    }
  }
  if (section.kind === 'update' && section.hasHunk) {
    return {
      kind: 'edit',
      path,
      edit: {
        oldString: section.oldLines.join('\n'),
        newString: section.newLines.join('\n'),
      },
    }
  }
  return { kind: 'edit', path }
}

/**
 * Parse the file sections of an apply_patch payload into one operation per
 * touched file. Model-emitted wire data is scanned defensively: unknown lines
 * are ignored rather than throwing, and only recognized section headers mint
 * rows. An update with `*** Move to:` is reported once under its destination.
 */
function parseApplyPatch(input: string): ParsedPatchOp[] {
  const ops: ParsedPatchOp[] = []
  let section: PatchSection | undefined
  const flush = (): void => {
    if (section === undefined)
      return
    const parsed = finishPatchSection(section)
    if (parsed !== undefined)
      ops.push(parsed)
    section = undefined
  }
  const open = (kind: PatchSection['kind'], path: string): void => {
    flush()
    section = {
      kind,
      path,
      added: [],
      oldLines: [],
      newLines: [],
      hasHunk: false,
    }
  }
  for (const raw of input.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = raw.trim()
    // Inside an update hunk a leading space is content (a context line), so
    // only trim the trailing whitespace there, matching the host parser.
    const header = section?.kind === 'update'
      ? raw.trimEnd()
      : trimmed
    if (header === '*** Begin Patch') {
      flush()
      continue
    }
    if (header.startsWith('*** Add File: ')) {
      open('add', header.slice(14))
      continue
    }
    if (header.startsWith('*** Update File: ')) {
      open('update', header.slice(17))
      continue
    }
    if (header.startsWith('*** Delete File: ')) {
      open('delete', header.slice(17))
      continue
    }
    if (header === '*** End Patch') {
      flush()
      continue
    }
    if (section === undefined)
      continue
    if (section.kind === 'update' && header.startsWith('*** Move to: ')) {
      section.moveTo = header.slice(13)
      continue
    }
    if (header === '*** End of File')
      continue
    if (section.kind === 'add') {
      if (raw.startsWith('+'))
        section.added.push(raw.slice(1))
      continue
    }
    if (section.kind !== 'update')
      continue
    if (header.startsWith('@@')) {
      section.hasHunk = true
      continue
    }
    if (raw.startsWith('+')) {
      section.newLines.push(raw.slice(1))
      continue
    }
    if (raw.startsWith('-')) {
      section.oldLines.push(raw.slice(1))
      continue
    }
    if (raw.startsWith(' ')) {
      const context = raw.slice(1)
      section.oldLines.push(context)
      section.newLines.push(context)
      continue
    }
    if (raw === '') {
      section.oldLines.push('')
      section.newLines.push('')
    }
  }
  flush()
  return ops
}

/** One validated `{ path, oldText, newText }` entry of a tool result's meta. */
interface MetaDiff {
  readonly path: string
  readonly oldText: string | null
  readonly newText: string
}

/** Narrow the optional `meta.diffs` payload emitted by apply_patch results. */
function parseMetaDiffs(meta: unknown): MetaDiff[] {
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta))
    return []
  const diffs = (meta as { diffs?: unknown }).diffs
  if (!Array.isArray(diffs))
    return []
  const out: MetaDiff[] = []
  for (const item of diffs) {
    if (item === null || typeof item !== 'object' || Array.isArray(item))
      continue
    const { path, oldText, newText } = item as { path?: unknown, oldText?: unknown, newText?: unknown }
    if (typeof path !== 'string' || path.length === 0)
      continue
    if (oldText !== null && typeof oldText !== 'string')
      continue
    if (typeof newText !== 'string')
      continue
    out.push({ path, oldText, newText })
  }
  return out
}

/** A path comparison key tolerant of slash style and Windows drive casing. */
function pathMatchKey(cwd: string | undefined, path: string): string {
  const unified = resolveNativeSidebarPath(cwd, path).replace(/\\/g, '/')
  const windows = /^[A-Z]:\//i.test(unified) || unified.startsWith('//')
  return windows
    ? unified.toLowerCase()
    : unified
}

/**
 * Fold result-time diffs into one edit payload per path. Creations carry no
 * result diff (their content came from the call arguments); deletions and
 * generic edits get their known old/new text here.
 */
function metaEdits(meta: unknown, cwd: string | undefined): Map<string, { oldString: string, newString: string }> {
  const grouped = new Map<string, { oldParts: string[], newParts: string[] }>()
  for (const diff of parseMetaDiffs(meta)) {
    const key = pathMatchKey(cwd, diff.path)
    let group = grouped.get(key)
    if (group === undefined) {
      group = { oldParts: [], newParts: [] }
      grouped.set(key, group)
    }
    if (diff.oldText !== null && diff.oldText.length > 0)
      group.oldParts.push(diff.oldText)
    if (diff.newText.length > 0)
      group.newParts.push(diff.newText)
  }
  const out = new Map<string, { oldString: string, newString: string }>()
  for (const [path, group] of grouped) {
    out.set(path, {
      oldString: group.oldParts.join('\n'),
      newString: group.newParts.join('\n'),
    })
  }
  return out
}

/** PTC sub-call arguments arrive already parsed (an object, never a string). */
function ptcArgs(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return {}
  return value as Record<string, unknown>
}

/** Extract the path field common to every file tool's arguments. */
function pathOf(args: Record<string, unknown>): string | undefined {
  for (const key of ['file_path', 'path', 'filePath']) {
    const value = args[key]
    if (typeof value === 'string' && value.length > 0)
      return value
  }
  return undefined
}

/** The 'tool/result' message envelope inside a session event's data. */
interface ToolResultMessageLike {
  source?: { kind?: unknown, callId?: unknown }
  content?: unknown
  isError?: unknown
}

/** The finalized plain text of one tool result (its text blocks joined). */
function resultText(message: ToolResultMessageLike): string | undefined {
  if (!Array.isArray(message.content))
    return undefined
  const parts: string[] = []
  for (const item of message.content) {
    if (item === null || typeof item !== 'object')
      continue
    const textItem = item as { type?: unknown, text?: unknown }
    if (textItem.type === 'text' && typeof textItem.text === 'string')
      parts.push(textItem.text)
  }
  return parts.length > 0
    ? parts.join('\n')
    : undefined
}

/** Whether a tool result reported an error. */
function resultIsError(message: ToolResultMessageLike): boolean {
  return message.isError === true
}

/**
 * Fold a session event log into the file operations it contains, newest
 * first. A `tool/call` seeds a running op (payload from the model's
 * arguments); its `tool/result` settles it (read content, error text).
 *
 * A `<code>` block's file tools never surface as `tool/call`: they arrive as
 * a PTC pair — `tool/ptc-dispatch-start` (arguments as a parsed OBJECT, keyed
 * by `subCallId`) and `tool/ptc-dispatch` (the same payload plus the result).
 * The dispatch row is self-contained, so a missing start still yields a row,
 * and the pair inherits the start's time to order as ONE operation.
 * @param events - the session's append-only event log (oldest → newest).
 * @param cwd - the session working directory used to resolve relative paths.
 * @returns the ordered operation list.
 */
export function extractFileOps(events: readonly SidebarSessionEvent[], cwd?: string): FileOp[] {
  const byKey = new Map<string, FileOp>()
  /** `apply_patch` call identity → its split row keys and start time. */
  const patchCalls = new Map<string, { keys: string[], time: number }>()
  const foldPatchCall = (baseCallId: string, args: Record<string, unknown>, time: number): void => {
    const input = args.input
    if (typeof input !== 'string' || input.length === 0)
      return
    const parsed = parseApplyPatch(input)
    if (parsed.length === 0)
      return
    const keys: string[] = []
    parsed.forEach((entry, index) => {
      const key = `${baseCallId}#${index}`
      keys.push(key)
      const base: FileOp = {
        callId: baseCallId,
        id: key,
        kind: entry.kind,
        path: resolveNativeSidebarPath(cwd, entry.path),
        time,
        running: true,
        isError: false,
      }
      let op = base
      if (entry.kind === 'write' && entry.content !== undefined)
        op = { ...base, content: entry.content }
      else if (entry.kind === 'edit' && entry.edit !== undefined)
        op = { ...base, edit: entry.edit }
      byKey.set(key, op)
    })
    patchCalls.set(baseCallId, { keys, time })
  }
  for (const event of events) {
    if (event.type === 'tool/call' || event.type === 'tool/ptc-dispatch-start' || event.type === 'tool/ptc-dispatch') {
      const data = event.data as { name?: unknown, callId?: unknown, subCallId?: unknown, arguments?: unknown }
      const isPtc = event.type !== 'tool/call'
      const callId = isPtc ? data.subCallId : data.callId
      if (typeof data.name !== 'string' || typeof callId !== 'string')
        continue
      // A PTC dispatch ships its arguments already parsed, the plain tool call
      // ships the model's JSON string.
      const args = isPtc
        ? ptcArgs(data.arguments)
        : parseArgs(typeof data.arguments === 'string'
            ? data.arguments
            : '')
      if (data.name === 'apply_patch') {
        const prior = patchCalls.get(callId)
        const time = event.type === 'tool/ptc-dispatch'
          ? prior?.time ?? event.time
          : event.time
        foldPatchCall(callId, args, time)
      }
      else {
        const kind = kindOf(data.name)
        if (kind === undefined)
          continue
        const rawPath = pathOf(args)
        if (rawPath === undefined)
          continue
        const path = resolveNativeSidebarPath(cwd, rawPath)
        const time = event.type === 'tool/ptc-dispatch'
          ? byKey.get(callId)?.time ?? event.time
          : event.time
        const base: FileOp = {
          callId,
          kind,
          path,
          time,
          running: true,
          isError: false,
        }
        let op = base
        if (kind === 'edit') {
          const oldString = args.old_string
          const newString = args.new_string
          op = typeof oldString === 'string' && typeof newString === 'string'
            ? {
                ...base,
                edit: { oldString, newString },
              }
            : base
        }
        else if (kind === 'write') {
          const content = args.content
          op = typeof content === 'string' && content.length > 0
            ? { ...base, content }
            : base
        }
        byKey.set(callId, op)
      }
    }
    if (event.type === 'tool/result' || event.type === 'tool/ptc-dispatch') {
      const data = event.data as Record<string, unknown>
      const message = event.type === 'tool/result'
        ? data.message as ToolResultMessageLike | undefined
        : event.data as ToolResultMessageLike
      if (message === undefined || message === null || typeof message !== 'object')
        continue
      const callId = event.type === 'tool/result'
        ? message.source?.callId
        : event.data.subCallId
      if (typeof callId !== 'string')
        continue
      const text = resultText(message)
      const isError = event.type === 'tool/ptc-dispatch'
        ? data.isError === true
        : resultIsError(message)
      const meta = data.meta !== undefined
        ? data.meta
        : (message as { meta?: unknown }).meta
      const patchCall = patchCalls.get(callId)
      if (patchCall !== undefined) {
        const edits = metaEdits(meta, cwd)
        for (const key of patchCall.keys) {
          const op = byKey.get(key)
          if (op === undefined)
            continue
          const patch: { running: boolean, isError: boolean, errorText?: string, edit?: { oldString: string, newString: string } } = { running: false, isError }
          if (isError) {
            if (text !== undefined && text.length > 0)
              patch.errorText = text
          }
          else if (op.kind === 'edit' && op.edit === undefined) {
            const edit = edits.get(pathMatchKey(cwd, op.path))
            if (edit !== undefined)
              patch.edit = edit
          }
          byKey.set(key, {
            ...op,
            ...patch,
          })
        }
        continue
      }
      const op = byKey.get(callId)
      if (op === undefined)
        continue
      const patch: { running: boolean, isError: boolean, errorText?: string, read?: string, content?: string } = { running: false, isError }
      if (text !== undefined && text.length > 0) {
        if (isError)
          patch.errorText = text
        else if (op.kind === 'read')
          patch.read = text
        else if (op.kind === 'write' && op.content === undefined)
          patch.content = text
      }
      byKey.set(callId, {
        ...op,
        ...patch,
      })
    }
  }
  return [
    ...byKey.values(),
  ].sort((a, b) => b.time - a.time)
}

/**
 * The last content known for a path before the given operation, synthesized
 * from earlier ops: a write's payload is authoritative, an edit implies its
 * old side. Best effort — a write with no known prior content diffs against
 * nothing (all-added).
 */
export function knownContentBefore(ops: readonly FileOp[], path: string, before: FileOp): string | undefined {
  const ofFile = ops.filter(op => op.path === path && op.time <= before.time && op !== before)
  for (let i = ofFile.length - 1; i >= 0; i -= 1) {
    const op = ofFile[i]!
    if (op.kind === 'write' && op.content !== undefined)
      return op.content
    if (op.kind === 'edit' && op.edit !== undefined && i === ofFile.length - 1) {
      return op.edit.oldString
    }
  }
  return undefined
}

/**
 * The read-tool response's `<content>` body split into lines with the
 * "(Showing lines …)" note dropped — the shared envelope core both read
 * parsers consume: {@link parseReadLines} recovers line numbers from the
 * "<n>: " prefixes, {@link parseReadContent} keeps the raw text.
 */
function contentLines(raw: string): string[] {
  const contentMatch = raw.match(/<content>([\s\S]*?)<\/content>/)
  const body = contentMatch ? contentMatch[1]! : raw
  return body.split('\n').filter(line => !/^\s*\(Showing lines .*\)\s*$/.test(line))
}

/**
 * Strip the DSH read-tool response envelope down to the file's raw content,
 * PRESERVING blank lines (unlike {@link parseReadLines}, which drops them):
 * drops the <content> wrapper, the "(Showing lines ...)" note, and the
 * per-line "<n>: " prefixes. The markdown reading mode needs the blank lines
 * because markdown block structure depends on them.
 */
export function parseReadContent(raw: string): string {
  return contentLines(raw)
    .map(line => line.replace(/^\s*\d+:\s/, ''))
    .join('\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
}

/** One parsed read line: the file's own line number and its content text. */
export interface ReadLine { readonly line: number, readonly text: string }

/**
 * Parse a DSH read result into file lines with their real line numbers:
 * drops the <content> envelope and "(Showing lines ...)" note; recovers the
 * "<n>: " prefix as the line number, falling back to sequential counting.
 */
export function parseReadLines(raw: string): ReadLine[] {
  const result: ReadLine[] = []
  let fallback = 1
  for (const line of contentLines(raw)) {
    if (line.length === 0)
      continue
    const match = line.match(/^\s*(\d+):\s?(.*)$/)
    if (match !== null) {
      result.push({
        line: Number(match[1]),
        text: match[2] ?? '',
      })
      fallback = Number(match[1]) + 1
    }
    else {
      result.push({ line: fallback, text: line })
      fallback += 1
    }
  }
  return result
}

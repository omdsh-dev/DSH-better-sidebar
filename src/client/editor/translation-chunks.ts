interface TranslationChunk {
  prefix: string
  text: string
  separator: string
}

/** Prefer natural breaks in the latter half so short headings don't cost an extra call. */
function chunkEnd(source: string, start: number, limit: number): number {
  const end = start + limit
  if (end >= source.length)
    return source.length

  let paragraph = 0
  let line = 0
  let word = 0
  for (const match of source.slice(start, end + 1).matchAll(/\s+/g)) {
    if (match.index < limit / 2)
      continue
    word = start + match.index
    if (match[0].includes('\n'))
      line = word
    if (/\n[ \t]*\r?\n/.test(match[0]))
      paragraph = word
  }
  // A long unbroken line may put the split inside a UTF-16 surrogate pair.
  const hardBreak = (source.codePointAt(end - 1) ?? 0) > 0xFFFF
    ? end - 1
    : end
  return paragraph || line || word || hardBreak
}

/**
 * Only send nonblank text to selection.translate. Keep boundary whitespace
 * locally so a model trimming its output cannot join adjacent paragraphs.
 */
export function translationChunks(source: string, limit = 4000): TranslationChunk[] {
  if (!Number.isInteger(limit) || limit < 2 || limit > 32_768)
    throw new RangeError('Invalid translation chunk size')

  const chunks: TranslationChunk[] = []
  let start = source.search(/\S/)
  if (start === -1)
    return chunks
  let prefix = source.slice(0, start)
  while (start < source.length) {
    const text = source.slice(start, chunkEnd(source, start, limit)).trimEnd()
    const end = start + text.length
    start = end
    while (start < source.length && /\s/.test(source.charAt(start))) start++
    const separator = source.slice(end, start)
    chunks.push({ prefix, text, separator })
    prefix = ''
  }
  return chunks
}

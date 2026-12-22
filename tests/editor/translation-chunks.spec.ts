import { describe, expect, it } from 'vitest'
import { translationChunks } from '../../src/client/editor/translation-chunks.ts'

describe('translationChunks', () => {
  it('skips empty or whitespace-only input', () => {
    expect(translationChunks('')).toEqual([])
    expect(translationChunks(' \t\r\n'.repeat(5000))).toEqual([])
  })

  it('rejects limits too small for a surrogate pair or above the host ceiling', () => {
    expect(() => translationChunks('🙂', 1)).toThrow(RangeError)
    expect(() => translationChunks('hello', 32_769)).toThrow(RangeError)
  })

  it('keeps an exact fit in one request and preserves surrounding whitespace locally', () => {
    expect(translationChunks('  abc def\n', 7)).toEqual([
      { prefix: '  ', text: 'abc def', separator: '\n' },
    ])
  })

  it('prefers paragraph, then line, then word boundaries near the limit', () => {
    expect(translationChunks('first line\r\n\r\nabc\nxyz ends', 19)[0]).toEqual({
      prefix: '', text: 'first line', separator: '\r\n\r\n',
    })
    expect(translationChunks('first line\r\nabc xyz ends', 17)[0]?.text).toBe('first line')
    expect(translationChunks('first line here', 9)[0]?.text).toBe('first')
  })

  it('preserves CRLF and indentation even when a boundary falls between CR and LF', () => {
    const chunks = translationChunks('abcdef\r\n  ghi', 7)
    expect(chunks.map(c => c.prefix + c.text.toUpperCase() + c.separator).join('')).toBe('ABCDEF\r\n  GHI')
  })

  it('never submits blank text, oversized requests or half of a surrogate pair', () => {
    const space = ' '.repeat(8000)
    const source = `${space}a${'🙂'.repeat(20_000)}${space}終${space}`
    const chunks = translationChunks(source)
    expect(chunks[0]?.text).toHaveLength(3999)
    for (const { text } of chunks) {
      expect(text.trim()).not.toBe('')
      expect(text.length).toBeLessThanOrEqual(4000)
      expect(() => encodeURIComponent(text)).not.toThrow()
    }
    expect(chunks.map(c => c.prefix + c.text + c.separator).join('')).toBe(source)
  })
})

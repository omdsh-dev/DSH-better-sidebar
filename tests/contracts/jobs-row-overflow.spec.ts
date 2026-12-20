/**
 * Background-jobs row overflow (#1410).
 *
 * A jobs row is an `ActionButton`, and `ActionButton` always renders its children
 * inside the `<span class="buttonLabel">` wrapper (`src/client/ui/kit.tsx`). That
 * wrapper is a flex item of the button, so with the default `min-width: auto` it
 * refuses to shrink below its min-content width — and a job label is a whole command
 * line (`cd "…"; $env:…; python …`), thousands of pixels wide. The wrapper therefore
 * grew past the button, the button's `justify-content: center` centred that overflow,
 * and the drawer row showed the *middle* of the command with both ends clipped: dot
 * and kind tag off the left edge, status tag and elapsed time off the right, and no
 * ellipsis anywhere because `.jobsLabel` was never the thing being clipped.
 *
 * The fix is two rules wide, but vitest has no layout engine, so this spec pins the
 * invariants that make the layout correct rather than the pixels: the wrapper has to
 * be allowed to shrink and to fill the row, and the row has to start at the leading
 * edge instead of centring its single child. `.jobsLabel`'s own ellipsis stays pinned
 * too, so a later "fix" cannot restore the overflow by dropping it.
 *
 * The `> span` selector relies on the wrapper being the button's only `<span>`
 * child — true because jobs rows never pass `busy`, so `ActionButton` renders no
 * spinner next to the label.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const CSS = readFileSync(resolve(ROOT, 'src/client/tasks/tasks-panels.module.css'), 'utf8')

/** Declarations of the first rule whose selector matches, whitespace-normalised. */
function rule(selector: string): Map<string, string> {
  const text = CSS.replace(/\/\*[\s\S]*?\*\//g, '')
  const wanted = selector.replace(/\s+/g, ' ')
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (match[1]!.trim().replace(/\s+/g, ' ') !== wanted)
      continue
    const declarations = new Map<string, string>()
    for (const part of match[2]!.split(';')) {
      const colon = part.indexOf(':')
      if (colon < 0)
        continue
      declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim())
    }
    return declarations
  }
  throw new Error(`rule not found in tasks-panels.module.css: ${selector}`)
}

describe('background-jobs row without clipping', () => {
  it('lets the row button shrink and starts its content at the leading edge', () => {
    const main = rule('.jobsRowMain')
    // A flex item of `.jobsRow`: its own automatic minimum would otherwise keep the
    // row at min-content width and refuse the drawer's width.
    expect(main.get('min-width')).toBe('0')
    expect(main.get('display')).toBe('flex')
    // Clipping belongs to the button; centring is what pushed the wrapper off both
    // edges once it could no longer shrink.
    expect(main.get('overflow')).toBe('hidden')
    expect(main.get('justify-content')).toBe('flex-start')
  })

  it('lets the label wrapper shrink and fill the button', () => {
    const wrapper = rule('.jobsRowMain > span')
    // `min-width: 0` is the actual fix: it turns off the content-based minimum the
    // wrapper inherited as a flex item.
    expect(wrapper.get('min-width')).toBe('0')
    expect(wrapper.get('flex')).toBe('1 1 auto')
    expect(wrapper.get('justify-content')).toBe('flex-start')
  })

  it('left-aligns the drawer bar through the same wrapper', () => {
    const bar = rule('.jobsDrawerBar')
    expect(bar.get('text-align')).toBe('left')
    const wrapper = rule('.jobsDrawerBar > span')
    expect(wrapper.get('min-width')).toBe('0')
    expect(wrapper.get('flex')).toBe('1 1 auto')
    expect(wrapper.get('justify-content')).toBe('flex-start')
  })

  it('keeps the status and elapsed meta from being squeezed by the long label', () => {
    const meta = rule('.jobsMeta')
    // The command label's content-sized flex basis otherwise absorbs almost all
    // shrink, collapsing `.jobsMeta` to a clipped sliver before the label hits
    // its `min-width: 33%` floor.
    expect(meta.get('flex')).toBe('0 0 auto')
    expect(meta.get('max-width')).toBe('48%')
    expect(meta.get('overflow')).toBe('hidden')
    expect(meta.get('text-overflow')).toBe('ellipsis')
    expect(meta.get('white-space')).toBe('nowrap')
  })

  it('keeps the label ellipsising instead of overflowing', () => {
    const label = rule('.jobsLabel')
    expect(label.get('overflow')).toBe('hidden')
    expect(label.get('text-overflow')).toBe('ellipsis')
    expect(label.get('white-space')).toBe('nowrap')
  })
})

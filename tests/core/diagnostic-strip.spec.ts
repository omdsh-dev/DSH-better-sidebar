// @vitest-environment jsdom
/**
 * Last-resort diagnostic strip lifecycle tests (issue #767).
 *
 * `fail()` pins a visible strip to the page so a blank panel is never the
 * only symptom. Before this module the strip was create-and-append only: one
 * element per failure, no stable address, and no removal path, so a repeated
 * failure stacked bars until the page was reloaded. These cases pin the
 * lifecycle contract instead: one host with a stable id, one row per PHASE (a
 * repeat rewrites its own row), a bounded row count, a per-row dismiss button,
 * and a `clear()` for the activation's disposer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDiagnosticStrip,
  DIAGNOSTIC_MAX_ROWS,
  DIAGNOSTIC_PHASE_ATTR,
  DIAGNOSTIC_STRIP_ID,
} from '../../src/client/diagnostic-strip.ts'

/** The one host, or null when the strip owns nothing. */
function host(): HTMLElement | null {
  return document.getElementById(DIAGNOSTIC_STRIP_ID)
}

/** The rendered rows, in DOM order. */
function rows(): HTMLElement[] {
  const container = host()
  return container === null
    ? []
    : Array.from(container.children) as HTMLElement[]
}

/** The phases currently rendered, in DOM order. */
function phases(): (string | null)[] {
  return rows().map(row => row.getAttribute(DIAGNOSTIC_PHASE_ATTR))
}

/** The phase row's own message (the dismiss button carries no message text). */
function rowText(row: HTMLElement): string {
  return row.querySelector('span')?.textContent ?? ''
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('diagnostic strip lifecycle', () => {
  it('reports one row per phase and rewrites that row on a repeat', () => {
    const strip = createDiagnosticStrip()
    strip.report('mount', '[dsh-better-sidebar] mount error: boom')
    strip.report('mount', '[dsh-better-sidebar] mount error: boom again')

    expect(rows()).toHaveLength(1)
    expect(rowText(rows()[0]!)).toBe('[dsh-better-sidebar] mount error: boom again')
    // Still exactly one host, so a repeat never pins a second bar.
    expect(document.querySelectorAll(`#${DIAGNOSTIC_STRIP_ID}`)).toHaveLength(1)
  })

  it('keeps one host across distinct phases in report order', () => {
    const strip = createDiagnosticStrip()
    strip.report('mount', '[dsh-better-sidebar] mount error: a')
    strip.report('sync', '[dsh-better-sidebar] sync error: b')
    strip.report('ime guard', '[dsh-better-sidebar] ime guard error: c')

    expect(document.querySelectorAll(`#${DIAGNOSTIC_STRIP_ID}`)).toHaveLength(1)
    expect(phases()).toEqual(['mount', 'sync', 'ime guard'])
    expect(rows().map(rowText)).toEqual([
      '[dsh-better-sidebar] mount error: a',
      '[dsh-better-sidebar] sync error: b',
      '[dsh-better-sidebar] ime guard error: c',
    ])
    expect(document.body.lastElementChild).toBe(host())
  })

  it('drops the oldest phase once the row cap is reached', () => {
    const strip = createDiagnosticStrip()
    const reported = [
      'mount',
      'load',
      'sync',
      'interception',
      'ime guard',
    ]
    for (const phase of reported)
      strip.report(phase, `[dsh-better-sidebar] ${phase} error: x`)

    expect(rows()).toHaveLength(DIAGNOSTIC_MAX_ROWS)
    expect(phases()).toEqual(reported.slice(-DIAGNOSTIC_MAX_ROWS))
    // Dropping a row does not disturb the host the survivors live in.
    expect(document.querySelectorAll(`#${DIAGNOSTIC_STRIP_ID}`)).toHaveLength(1)
  })

  it('dismisses one phase at a time, and the host goes with the last row', () => {
    const strip = createDiagnosticStrip()
    strip.report('mount', '[dsh-better-sidebar] mount error: a')
    strip.report('ime guard', '[dsh-better-sidebar] ime guard error: b')

    const firstRow = rows()[0]!
    expect(firstRow.getAttribute('role')).toBe('alert')
    const close = firstRow.querySelector('button')
    expect(close, 'every row must carry its own dismiss control').not.toBeNull()
    expect(close!.getAttribute('type')).toBe('button')
    expect(close!.getAttribute('aria-label')).toContain('mount')
    expect(close!.getAttribute('title')).toBe('Dismiss')
    close!.click()

    expect(phases()).toEqual(['ime guard'])
    rows()[0]!.querySelector('button')!.click()
    expect(host()).toBeNull()
    expect(document.body.children).toHaveLength(0)
  })

  it('clear() removes every row and the host (the disposer path)', () => {
    const strip = createDiagnosticStrip()
    strip.report('mount', '[dsh-better-sidebar] mount error: a')
    strip.report('sync', '[dsh-better-sidebar] sync error: b')

    strip.clear()

    expect(host()).toBeNull()
    expect(document.body.children).toHaveLength(0)
    // Idempotent: a second dispose must not throw, and the strip still works.
    expect(() => { strip.clear() }).not.toThrow()
    strip.report('load', '[dsh-better-sidebar] load error: c')
    expect(phases()).toEqual(['load'])
  })

  it('replaces a leftover host from a previous activation instead of stacking one', () => {
    const first = createDiagnosticStrip()
    first.report('mount', '[dsh-better-sidebar] mount error: from the previous activation')
    // A teardown that never ran: the old host is still in the page.
    const second = createDiagnosticStrip()
    second.report('mount', '[dsh-better-sidebar] mount error: after the replacement')

    expect(document.querySelectorAll(`#${DIAGNOSTIC_STRIP_ID}`)).toHaveLength(1)
    expect(rows()).toHaveLength(1)
    expect(rowText(rows()[0]!)).toBe('[dsh-better-sidebar] mount error: after the replacement')
  })

  it('recreates the host when it was removed from the page externally', () => {
    const strip = createDiagnosticStrip()
    strip.report('mount', '[dsh-better-sidebar] mount error: a')
    host()!.remove()
    strip.report('sync', '[dsh-better-sidebar] sync error: b')

    expect(document.querySelectorAll(`#${DIAGNOSTIC_STRIP_ID}`)).toHaveLength(1)
    expect(phases()).toEqual(['sync'])
  })

  it('never throws when the DOM refuses to cooperate', () => {
    const strip = createDiagnosticStrip()
    const create = vi.spyOn(document, 'createElement').mockImplementation(() => {
      throw new Error('no DOM for you')
    })
    try {
      expect(() => { strip.report('mount', '[dsh-better-sidebar] mount error: a') }).not.toThrow()
    }
    finally {
      create.mockRestore()
    }
    // The failure left nothing half-mounted behind.
    expect(host()).toBeNull()
  })
})

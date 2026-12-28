import type { Root } from 'react-dom/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * Touch fallback: HOLDING a file row (480ms) opens the row menu.
 *
 * Why this exists: a phone browser has no right-click, and iOS Safari NEVER
 * dispatches `contextmenu` for a held finger — so the row menu (Copy path /
 * Reference / Download …) was unreachable on touch. A still press now arms a
 * timer that opens the SAME menu through the same setter.
 *
 * This spec pins the contract (② and ③ are the negative halves, so "anything
 * counts as a press" cannot pass):
 *   ① press longer than `LONG_PRESS_MS` → the menu opens, addressed to the
 *     pressed row (checked via the delete confirmation naming that row);
 *   ② a quick tap (released before the threshold) → no menu, and the click
 *     still opens the file exactly as before;
 *   ③ sliding past `LONG_PRESS_SLOP_PX` while pressing (a scroll) → cancelled;
 *   ④ the desktop right-click path does not regress;
 *   ⑤ the workspace ROOT row (it had no press listener at all) long-presses
 *     into the DIRECTORY menu;
 *   ⑥ the click iOS delivers after a fired press is eaten once — the press
 *     does not ALSO open the file — and the flag expires, never swallowing
 *     a later real click;
 *   ⑦ liveness: after unmount the press timer must not throw and must not
 *     conjure a menu.
 *
 * Component-level only (real FileTree + jsdom); no real-device run here.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileTree } from '../../src/client/explorer/file-tree.tsx'

// The act() environment flag (React 18.2 reads it before flushing effects).
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

// vitest follows the OS locale; pin en-US so menu copy is English.
beforeAll(() => {
  Object.defineProperty(window.navigator, 'language', { value: 'en-US', configurable: true })
})

const { fsTrees, fsRemove, gitStatus } = vi.hoisted(() => ({
  fsTrees: vi.fn(),
  fsRemove: vi.fn(async () => ({ path: '/tmp/notes.md' })),
  gitStatus: vi.fn(),
}))

vi.mock('../../src/client/shell/api.ts', () => ({
  api: { fsTrees, fsRemove, gitStatus },
  downloadUrl: () => '/sidebar/file',
  isOutsideWorkspaceMessage: () => false,
}))

const ENTRIES = [
  {
    name: 'report.pdf',
    path: '/tmp/report.pdf',
    isDir: false,
    hidden: false,
    isSymlink: false,
    broken: false,
  },
  {
    name: 'notes.md',
    path: '/tmp/notes.md',
    isDir: false,
    hidden: false,
    isSymlink: false,
    broken: false,
  },
  {
    name: 'sub',
    path: '/tmp/sub',
    isDir: true,
    hidden: false,
    isSymlink: false,
    broken: false,
  },
]

/**
 * The SAME numbers the implementation uses — on purpose: a constant may only
 * change together with the tests that pin it.
 */
const LONG_PRESS_MS = 480
const SLOP_PX = 10
const CLICK_EAT_MS = 800

const opened: string[] = []

async function mountTree(): Promise<{ container: HTMLDivElement, unmount: () => void }> {
  const container = document.createElement('div')
  document.body.append(container)
  const root: Root = createRoot(container)
  await act(async () => {
    root.render(createElement(FileTree, {
      sessionId: 'longpress',
      cwd: '/tmp',
      expanded: [],
      revealed: [],
      onToggle: () => {},
      onOpenFile: (path: string) => { opened.push(path) },
      onReferenceFile: () => {},
      refreshTick: 0,
      onUploadRequest: () => {},
      busy: false,
    }))
  })
  return {
    container,
    unmount: () => { act(() => { root.unmount() }) },
  }
}

/**
 * One tree row by its displayed name (the root row included; it carries no
 * role="button", so the query rides the row class).
 */
function rowByName(container: HTMLElement, name: string): HTMLElement {
  const row = [
    ...container.querySelectorAll<HTMLElement>('[class*="explorerRow"]'),
  ].find(el => el.querySelector('[class*="explorerName"]')?.textContent === name)
  if (row === undefined)
    throw new Error(`row "${name}" not found`)
  return row
}

/**
 * jsdom has no TouchEvent, and React's onTouchStart reads `touches` off the
 * NATIVE event — so a plain Event carrying a touches array is exactly what
 * the handlers see.
 */
function touchAt(element: HTMLElement, type: string, x: number, y: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', {
    value: [
      { clientX: x, clientY: y },
    ],
  })
  Object.defineProperty(event, 'changedTouches', {
    value: [
      { clientX: x, clientY: y },
    ],
  })
  element.dispatchEvent(event)
}

function menuIsOpen(): boolean {
  return document.querySelector('[role="menu"]') !== null
}

function menuLabels(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].map(item => item.textContent ?? '')
}

function clickMenuitem(label: string): void {
  const item = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find(el => el.textContent === label)
  if (item === undefined)
    throw new Error(`menuitem "${label}" not found (have: ${menuLabels().join(' | ')})`)
  act(() => { item.click() })
}

/** Press and HOLD: arm the touch, then run the clock past the threshold. */
async function press(element: HTMLElement, x = 20, y = 30): Promise<void> {
  await act(async () => { touchAt(element, 'touchstart', x, y) })
  await act(async () => { vi.advanceTimersByTime(LONG_PRESS_MS + 50) })
}

beforeEach(() => {
  vi.useFakeTimers()
  opened.length = 0
  fsTrees.mockReset()
  fsTrees.mockImplementation(async (_scope: unknown, paths: readonly string[]) => ({
    levels: paths.map(path => ({
      path,
      entries: path === '/tmp'
        ? ENTRIES
        : [],
      truncated: false,
    })),
  }))
  // The tree reads the shared git-status store; a non-repo answer keeps rows plain.
  gitStatus.mockReset()
  gitStatus.mockResolvedValue({ isRepo: false, entries: [] })
  fsRemove.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('long-press opens the row menu (touch fallback for right-click)', () => {
  it('① holding past the threshold opens the menu, addressed to the pressed row', async () => {
    const tree = await mountTree()
    expect(menuIsOpen(), 'no menu before the press').toBe(false)
    await press(rowByName(tree.container, 'notes.md'))
    expect(menuIsOpen(), 'the press must open the menu').toBe(true)
    expect(menuLabels().length, 'the menu must have items').toBeGreaterThan(0)
    // The anchor check (harder than reading the point): the Delete item this
    // menu offers must name the PRESSED row — so this menu targets that row,
    // not another row and not a leftover from a previous open.
    clickMenuitem('Delete')
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog, 'Delete must open the confirmation').not.toBeNull()
    expect(dialog?.textContent ?? '', 'the confirmation names the pressed row').toContain('notes.md')
    expect(dialog?.textContent ?? '', 'no other row is dragged in').not.toContain('report.pdf')
    tree.unmount()
  })

  it('② a quick tap opens no menu, and the click still opens the file', async () => {
    const tree = await mountTree()
    const row = rowByName(tree.container, 'report.pdf')
    await act(async () => { touchAt(row, 'touchstart', 20, 30) })
    await act(async () => { vi.advanceTimersByTime(LONG_PRESS_MS - 200) })
    expect(menuIsOpen(), 'releasing before the threshold opens no menu').toBe(false)
    await act(async () => { touchAt(row, 'touchend', 20, 30) })
    await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(opened, 'a tap must open the file exactly as before').toEqual(['/tmp/report.pdf'])
    expect(menuIsOpen()).toBe(false)
    tree.unmount()
  })

  it('③ sliding past the slop while pressing (a scroll) cancels the press', async () => {
    const tree = await mountTree()
    const row = rowByName(tree.container, 'notes.md')
    await act(async () => { touchAt(row, 'touchstart', 20, 30) })
    await act(async () => { touchAt(row, 'touchmove', 20 + SLOP_PX + 20, 30) })
    await act(async () => { vi.advanceTimersByTime(LONG_PRESS_MS + 100) })
    expect(menuIsOpen(), 'a scroll must not count as a press').toBe(false)
    tree.unmount()
  })

  it('④ the desktop right-click path keeps working', async () => {
    const tree = await mountTree()
    await act(async () => {
      rowByName(tree.container, 'report.pdf').dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 40,
          clientY: 60,
        }),
      )
    })
    expect(menuIsOpen(), 'right-click must still open the menu').toBe(true)
    expect(menuLabels()).toContain('Download')
    tree.unmount()
  })

  it('⑤ the workspace root row long-presses into the directory menu', async () => {
    const tree = await mountTree()
    await press(rowByName(tree.container, 'tmp'))
    const labels = menuLabels()
    expect(menuIsOpen(), 'the root row must open the menu').toBe(true)
    expect(labels).toContain('New folder')
    // The root row is a directory: the file-only Download row must be absent.
    expect(labels).not.toContain('Download')
    tree.unmount()
  })

  it('⑥ the click iOS delivers right after a fired press is eaten', async () => {
    const tree = await mountTree()
    const row = rowByName(tree.container, 'notes.md')
    await press(row)
    expect(menuIsOpen(), 'the press opened the menu').toBe(true)
    // iOS still delivers one click when the finger lifts: it must not ALSO
    // open the file under the fresh menu.
    await act(async () => { touchAt(row, 'touchend', 20, 30) })
    await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(opened, 'the post-press click must be eaten').toEqual([])
    tree.unmount()
  })

  it('⑥b the eaten-click window expires — a later click is a real click', async () => {
    const tree = await mountTree()
    const row = rowByName(tree.container, 'notes.md')
    await press(row)
    expect(menuIsOpen(), 'the press opened the menu').toBe(true)
    // The swallow flag must not outlive LONG_PRESS_CLICK_MS: a click arriving
    // after the window (a deliberate second tap) opens the file again.
    await act(async () => { vi.advanceTimersByTime(CLICK_EAT_MS + 200) })
    await act(async () => { touchAt(row, 'touchend', 20, 30) })
    await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(opened, 'a click past the window must NOT be swallowed').toEqual(['/tmp/notes.md'])
    tree.unmount()
  })

  it('⑦ unmount leaves no live press timer: no throw, no conjured menu', async () => {
    const tree = await mountTree()
    await act(async () => { touchAt(rowByName(tree.container, 'notes.md'), 'touchstart', 20, 30) })
    tree.unmount()
    expect(() => { act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 200) }) }).not.toThrow()
    expect(menuIsOpen(), 'the timer must not conjure a menu after unmount').toBe(false)
  })
})

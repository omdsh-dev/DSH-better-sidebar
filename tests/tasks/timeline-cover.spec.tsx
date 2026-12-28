import type { Root } from 'react-dom/client'
import type { Context } from '../../src/shared/context-types.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * Official Timeline cover registration & UI interaction tests:
 * - Slot shadowing registration (`key: '@deepseek-ai/dsh-timeline'`, `priority: -1`)
 * - Settings toggle `pluginSettings.timeline.takeover` disposes and re-registers
 * - Full TimelinePanel rendering: plan overview, Graph ↔ Tree mode switch,
 *   fold/unfold completed tasks, FloatingWindow detail with Markdown, priority &
 *   discussion composer, Reports feed with level filter & drill-down, bottom
 *   Discussions Drawer jump, and hidden `dsh-timeline[data-timeline-dock-open]` sync.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parsePrefs } from '../../src/client/shell/prefs.ts'

import { createSidebarStore } from '../../src/client/shell/state.ts'
import { registerOfficialTimelineCover } from '../../src/client/timeline/official-cover.tsx'
import { OFFICIAL_TIMELINE_PLUGIN_ID } from '../../src/client/timeline/projection.ts'
import { TimelinePanel } from '../../src/client/timeline/timeline-panel.tsx'
import { setupReactAct } from '../test-utils.ts'
import '../browser-globals.ts'

setupReactAct()

const mounted: Array<() => void> = []

afterEach(() => {
  for (const unmount of mounted.splice(0).reverse()) unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const SAMPLE_VIEW = {
  activeTreeId: 'tree-1',
  error: null,
  trees: [
    {
      id: 'tree-1',
      title: 'Ship Timeline UI',
      description: 'Replace official Timeline tab body with a Tasks-style surface',
      createdAt: 1_700_000_000_000,
      tasks: [
        {
          id: 't-done-1',
          parent: null,
          title: 'Audit official plugin',
          description: 'Read records and projection',
          status: 'done',
          done: [1, 1],
          timeShare: 1,
          remaining: 0,
          mode: 'serial',
          note: 'Completed audit',
          details: 'Full **markdown** details',
          priority: null,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_060_000,
          history: [],
        },
        {
          id: 't-done-2',
          parent: null,
          title: 'Design layout',
          description: '',
          status: 'done',
          done: [1, 1],
          timeShare: 1,
          remaining: 0,
          mode: 'serial',
          note: '',
          details: '',
          priority: null,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_120_000,
          history: [],
        },
        {
          id: 't-active',
          parent: null,
          title: 'Build Graph & Tree',
          description: 'Implement unified graph and tree views',
          status: 'active',
          done: [1, 2],
          timeShare: 2,
          remaining: 120_000,
          mode: 'parallel',
          note: 'Working on graph cards',
          details: 'See [src/client/timeline/TimelineGraph.tsx](src/client/timeline/TimelineGraph.tsx)',
          priority: 'P1',
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_180_000,
          history: [
            {
              parent: null,
              title: 'Build Graph & Tree',
              description: '',
              status: 'active',
              progress: 0.5,
              previousProgress: 0,
              done: [1, 2],
              weight: 2,
              note: 'Halfway',
              details: '',
              priority: 'P1',
              at: 1_700_000_180_000,
            },
          ],
        },
        {
          id: 't-par-1',
          parent: 't-active',
          title: 'Parallel lane A',
          description: '',
          status: 'done',
          done: [1, 1],
          timeShare: 1,
          remaining: 0,
          mode: 'serial',
          note: '',
          details: '',
          priority: null,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_150_000,
          history: [],
        },
        {
          id: 't-par-2',
          parent: 't-active',
          title: 'Parallel lane B',
          description: '',
          status: 'active',
          done: [1, 2],
          timeShare: 1,
          remaining: 120_000,
          mode: 'serial',
          note: '',
          details: '',
          priority: null,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_180_000,
          history: [
            {
              parent: 't-active',
              title: 'Parallel lane B',
              description: '',
              status: 'active',
              progress: 0.5,
              previousProgress: 0,
              done: [1, 2],
              weight: 1,
              note: 'Halfway in lane B',
              details: '',
              priority: null,
              at: 1_700_000_180_000,
            },
          ],
        },
      ],
    },
  ],
  reports: [
    {
      id: 'rep-0',
      level: 0,
      start: 1_700_000_000_000,
      end: 1_700_000_900_000,
      policy: '[900000,4,4]',
      children: [],
      source: 'model',
      toolCount: 12,
      covered: 12,
      contextSeq: 20,
      workMs: 420_000,
      summary: {
        progress: ['Completed audit and started Graph view'],
        uncertainties: ['Confirm keyboard focus behavior'],
        userActions: [],
      },
    },
    {
      id: 'rep-1',
      level: 1,
      start: 1_700_000_000_000,
      end: 1_700_003_600_000,
      policy: '[900000,4,4]',
      children: ['rep-0'],
      source: 'model',
      toolCount: 12,
      covered: 12,
      contextSeq: 20,
      summary: {
        progress: ['Hourly rollup: steady progress'],
        uncertainties: [],
        userActions: ['Review timeline UX'],
      },
    },
  ],
  annotations: [
    {
      id: 'note-0000000000000001',
      target: { kind: 'task', tree: 'tree-1', task: 't-active' },
      text: 'Please keep cards compact on 360px sidebars',
      createdAt: 1_700_000_200_000,
      reply: { text: 'Using 204px cards with 2-column wrapping.', createdAt: 1_700_000_220_000 },
    },
  ],
}

function fakeCtx(view: unknown = SAMPLE_VIEW, installed = true, running = true, sessionId = 's1') {
  const rpcCalls: unknown[] = []
  const listSnapshot = {
    byId: {
      [sessionId]: { running },
    },
  }
  const ctx = {
    get: (key: string) => {
      if (key === 'connection') {
        return {
          rpc: {
            call: async (_c: string, _m: string, payload: unknown) => {
              rpcCalls.push(payload)
              return {
                ok: true,
                value: { action: (payload as { action: string }).action },
              }
            },
          },
        }
      }
      if (key === 'sidebarRightTabs') {
        return {
          get: (kind: string) => (installed && kind === 'timeline'
            ? { id: OFFICIAL_TIMELINE_PLUGIN_ID }
            : undefined),
        }
      }
      return undefined
    },
    sessions: {
      list: {
        subscribe: () => () => {},
        getSnapshot: () => listSnapshot,
      },
      binding: () => ({
        session: {
          projections: {
            faceOf: () => ({
              subscribe: () => () => {},
              getSnapshot: () => view,
            }),
          },
        },
      }),
    },
  } as unknown as Context
  return { ctx, rpcCalls }
}

describe('registerOfficialTimelineCover', () => {
  it('registers at key @deepseek-ai/dsh-timeline with priority -1 and toggles with setting', () => {
    const store = createSidebarStore()
    const registered: Array<{ name: string, key: string, priority: number }> = []
    let disposedCount = 0
    const ctx = {
      slots: {
        inject: (_name: string, factory: () => () => void) => factory(),
        register: (opts: { name: string, key: string, priority: number }) => {
          registered.push(opts)
          return () => { disposedCount += 1 }
        },
      },
    } as unknown as Context

    const dispose = registerOfficialTimelineCover(ctx, store)
    expect(registered).toHaveLength(1)
    expect(registered[0]?.key).toBe(OFFICIAL_TIMELINE_PLUGIN_ID)
    expect(registered[0]?.priority).toBe(-1)

    act(() => {
      store.setPrefs(parsePrefs({
        pluginSettings: {
          timeline: { takeover: false },
        },
      }))
    })
    expect(disposedCount).toBe(1)

    act(() => {
      store.setPrefs(parsePrefs({
        pluginSettings: {
          timeline: { takeover: true },
        },
      }))
    })
    expect(registered).toHaveLength(2)

    dispose()
    expect(disposedCount).toBe(2)
  })
})

describe('timelinePanel UI', () => {
  let mountSeq = 0
  function mountPanel(view: unknown = SAMPLE_VIEW, dockOpen = true, installed = true, running = true) {
    const sessionId = `s-${++mountSeq}`
    const container = document.createElement('div')
    document.body.appendChild(container)
    const store = createSidebarStore()
    const { ctx, rpcCalls } = fakeCtx(view, installed, running, sessionId)
    const root: Root = createRoot(container)
    act(() => {
      root.render(createElement(TimelinePanel, { ctx, store, sessionId, dockOpen }))
    })
    mounted.push(() => {
      act(() => { root.unmount() })
      container.remove()
    })
    return { container, store, rpcCalls }
  }

  it('renders unified task view with native parallel swimlanes, ETA, action strip, and configurable fold levels', () => {
    const { container } = mountPanel(SAMPLE_VIEW, true, true, false)
    const marker = container.querySelector('.dsh-timeline')
    expect(marker?.getAttribute('data-timeline-dock-open')).toBe('true')
    expect(container.querySelector('[data-timeline-v7="unified-ui-kit"]')).not.toBeNull()
    expect(container.textContent).toContain('Ship Timeline UI')
    // Remaining estimate is visible even when agent is not currently running
    expect(container.textContent).toContain('Remaining:')
    expect(container.textContent).toContain('≈2m')
    // Single-line action strip surfaces latest report userAction without duplicating tasks
    expect(container.querySelector('[data-timeline-spotlight]')).not.toBeNull()
    expect(container.textContent).toContain('Review timeline UX')
    // Unified task view renders both tree hierarchy and native parallel swimlanes together
    expect(container.querySelector('[role="tree"]')).not.toBeNull()
    expect(container.querySelector('[data-flow-mode="parallel"]')).not.toBeNull()
    // Two completed leaves fold in-place into one fold row by default
    expect(container.querySelector('[data-graph-node="fold:plan:tree-1:done"]')).not.toBeNull()
    expect(container.querySelector('[data-task-id="t-active"]')).not.toBeNull()
    expect(container.querySelector('[data-task-id="t-par-2"]')).not.toBeNull()
    // Fold level quick-switch menu trigger is present
    expect(container.querySelector('[data-fold-controls] button')).not.toBeNull()
  })

  it('keeps progress in the overview and accessible labels without repeating it on task rows', () => {
    const { container } = mountPanel()
    const stage = container.querySelector<HTMLElement>('[data-timeline-task="t-active"]')!
    const leaf = container.querySelector<HTMLElement>('[data-timeline-task="t-par-2"]')!
    const done = container.querySelector<HTMLElement>('[data-timeline-task="t-par-1"]')!

    // The group's weight is metadata, independent of its completion percentage.
    expect(stage.textContent).toContain('50% weight')
    expect(stage.textContent).toContain('P1')
    expect(stage.textContent).toContain('Parallel')
    expect(stage.textContent).not.toContain('75%')
    expect(stage.textContent).not.toContain('1/2')
    expect(leaf.textContent).not.toContain('1/2')
    // The old underline was a decorative fill sized to the group's progress.
    expect(stage.querySelector('[aria-hidden="true"] > [style*="width: 75%"]')).toBeNull()
    expect(stage.getAttribute('aria-label')).toContain('75.00%')
    expect(leaf.getAttribute('aria-label')).toContain('50.00%')
    expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(1)
    expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('87.5')
    expect(stage.querySelector('[data-state="ongoing"]')).not.toBeNull()
    expect(done.querySelector('[data-status="done"] svg')).not.toBeNull()

    act(() => { stage.querySelector('button')!.click() })
    expect(stage.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-timeline-task="t-par-2"]')).toBeNull()
    expect(stage.querySelector('[data-state="ongoing"]')).not.toBeNull()
  })

  it.each(['blocked', 'paused'])('keeps %s labels visible on partially completed leaves', (status) => {
    const view = structuredClone(SAMPLE_VIEW)
    const task = view.trees[0]!.tasks.find(task => task.id === 't-par-2')!
    task.status = status
    const { container } = mountPanel(view)
    const row = container.querySelector('[data-timeline-task="t-par-2"]')!
    expect(row.textContent?.toLowerCase()).toContain(status)
    expect(row.textContent).not.toContain('1/2')
  })

  it('opens task FloatingWindow from outline and switches to flat Unified Chronicle with report drill-down', () => {
    const { container } = mountPanel()
    expect(container.querySelector('[role="tree"]')).not.toBeNull()

    // Click active task row -> FloatingWindow detail opens with Related reports
    const row = container.querySelector('[data-timeline-task="t-par-2"]') as HTMLElement
    act(() => { row.click() })
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Parallel lane B')
    expect(dialog?.textContent).toContain('Related reports')

    // Switch to Unified Chronicle section
    const chronicleTab = Array.from(container.querySelectorAll('[role="tab"]'))[1] as HTMLButtonElement
    act(() => { chronicleTab.click() })
    // Rollup rep-1 is visible; child rep-0 has a distinct summary so rollup toggle expands it
    expect(container.querySelector('[data-report-id="rep-1"]')).not.toBeNull()
    const rollupToggle = container.querySelector('[data-rollup-toggle="rep-1"]') as HTMLButtonElement
    expect(rollupToggle).not.toBeNull()
    act(() => { rollupToggle.click() })
    expect(container.querySelector('[data-report-id="rep-0"]')).not.toBeNull()

    // Open hourly rollup report -> shows tasks progressed in window
    const repCard = container.querySelector('[data-report-id="rep-1"]') as HTMLElement
    act(() => { repCard.click() })
    const repDialog = document.body.querySelector('[role="dialog"]')!
    expect(repDialog.textContent).toContain('Hourly rollup: steady progress')
    expect(repDialog.textContent).toContain('Tasks progressed in window')
  })

  it('renders bottom Discussions Drawer and jumps to target detail window', () => {
    const { container } = mountPanel()
    const drawerToggle = container.querySelector('section[aria-label="All session discussions"] button[aria-expanded]') as HTMLButtonElement
      ?? container.querySelectorAll('button[aria-expanded]').item(0) as HTMLButtonElement
    expect(drawerToggle).not.toBeNull()
    act(() => { drawerToggle.click() })
    expect(container.textContent).toContain('Please keep cards compact on 360px sidebars')
  })

  it('shows loading while installed official timeline hydrates, and unavailable guide when missing', () => {
    const hydrating = mountPanel(null, true, true)
    expect(hydrating.container.textContent).not.toContain('Official Timeline plugin is not enabled')

    const missing = mountPanel(null, true, false)
    expect(missing.container.textContent).toContain('Official Timeline plugin is not enabled')
  })
})

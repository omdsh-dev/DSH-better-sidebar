/**
 * The unsupported-file recommendation card. Rendering is catalog-driven; the
 * Install action calls the host plugin manager and reports its outcome
 * honestly (reload / restart / retry after failure); without a plugin manager
 * the card degrades to copying the documented install command.
 */
import type { Context } from '../../src/shared/context-types.ts'
import * as primitives from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ViewerRecommendationCard } from '../../src/client/editor/viewer-recommendation.tsx'
import { builtinViewerPlugins } from '../../src/client/shell/plugins-viewers.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

const PLUGIN_ID = '@local/dsh-3d-viewer'
const entry3d = builtinViewerPlugins.find(entry => entry.id === PLUGIN_ID)!
const description3d = typeof entry3d.description === 'function'
  ? entry3d.description()
  : entry3d.description

afterEach(() => {
  vi.restoreAllMocks()
})

interface ManagerOptions {
  bundles?: Array<{ name: string, enabled: boolean, installed: boolean }>
  install?: Array<{ ok: boolean, application?: string, code?: string }>
}

function fakeManager(options: ManagerOptions = {}) {
  const installs = [
    ...(options.install ?? [
      { ok: true, application: 'applied' },
    ]),
  ]
  const calls = {
    list: [] as unknown[],
    install: [] as Array<{ spec: string, options: unknown }>,
    enable: [] as Array<{ name: string, enabled: boolean }>,
  }
  const manager = {
    listBundles: vi.fn(async (listOptions: unknown) => {
      calls.list.push(listOptions)
      return { ok: true as const, value: options.bundles ?? [] }
    }),
    installBundle: vi.fn(async (spec: string, installOptions: unknown) => {
      calls.install.push({ spec, options: installOptions })
      const next = installs.shift() ?? { ok: true, application: 'applied' }
      if (!next.ok) {
        return {
          ok: false as const,
          ...errorPart(next.code ?? 'install-failed'),
        }
      }
      return {
        ok: true as const,
        value: {
          application: (next.application ?? 'applied') as never,
          ...(next.code === undefined
            ? {}
            : errorPart(next.code)),
        },
      }
    }),
    setBundleEnabled: vi.fn(async (name: string, enabled: boolean) => {
      calls.enable.push({ name, enabled })
      return {
        ok: true as const,
        value: { application: 'applied' as const },
      }
    }),
  }
  return { manager, calls }
}

function ctxWith(manager: unknown): Context {
  return {
    get: (key: string) => key === 'remote.pluginManager'
      ? manager
      : undefined,
  } as unknown as Context
}

function errorPart(code: string) {
  return {
    error: { code },
  }
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => { setTimeout(resolve, 0) })
  })
}

describe('viewerRecommendationCard rendering', () => {
  it('renders the matching viewer plugin and Install button for a 3D model', () => {
    const { manager } = fakeManager()
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(manager),
      path: '/ws/robot.glb',
    }))
    try {
      const card = view.container.querySelector('[data-viewer-recommendation]')
      expect(card).not.toBeNull()
      expect(card?.getAttribute('aria-label')).toBe('Recommended plugins')
      expect(view.container.textContent).toContain('3D Model Viewer')
      expect(view.container.textContent).toContain('3D model preview')
      const entry = view.container.querySelector(`[data-viewer-recommendation-entry="${PLUGIN_ID}"]`)
      expect(entry?.querySelector('svg'), 'the recommendation row shows no plugin icon').toBeNull()
      const dismiss = card?.querySelector('[data-viewer-recommend-dismiss]') as HTMLButtonElement | null
      expect(dismiss?.getAttribute('aria-label')).toBe('Close')
      expect(dismiss?.querySelector('svg')).not.toBeNull()
      const description = entry?.querySelector('[data-viewer-recommendation-desc]')
      expect(description?.textContent).toBe(description3d)
      expect(description?.getAttribute('title')).toBe(description3d)
      const footer = entry?.querySelector('[data-viewer-recommendation-footer]')
      expect(footer).not.toBeNull()
      expect(footer?.textContent).toContain('Recommended')
      const action = view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement | null
      expect(action).not.toBeNull()
      expect(action?.textContent).toBe('Install')
      expect(action?.getAttribute('aria-label')).toBe('Install: 3D Model Viewer')
      expect(footer?.contains(action!)).toBe(true)
      expect(description!.compareDocumentPosition(action!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(view.container.querySelector('[data-viewer-recommend-copy]')).toBeNull()
    }
    finally {
      view.unmount()
    }
  })

  it('renders nothing for a file no catalog viewer recommends', () => {
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(fakeManager().manager),
      path: '/ws/archive.bin',
    }))
    try {
      expect(view.container.querySelector('[data-viewer-recommendation]')).toBeNull()
    }
    finally {
      view.unmount()
    }
  })

  it('dismisses the prompt when the top-right close button is clicked', () => {
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(fakeManager().manager),
      path: '/ws/robot.glb',
    }))
    try {
      expect(view.container.querySelector('[data-viewer-recommendation]')).not.toBeNull()
      const dismiss = view.container.querySelector('[data-viewer-recommend-dismiss]') as HTMLButtonElement
      expect(dismiss).not.toBeNull()
      act(() => { dismiss.click() })
      expect(view.container.querySelector('[data-viewer-recommendation]')).toBeNull()
      expect(view.container.textContent).toBe('')
    }
    finally {
      view.unmount()
    }
  })

  it('renders one row per matching plugin when formats are shared', () => {
    const { manager } = fakeManager()
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(manager),
      path: '/ws/points.xyz',
    }))
    try {
      const rows = [
        ...view.container.querySelectorAll('[data-viewer-recommendation-entry]'),
      ]
        .map(row => row.getAttribute('data-viewer-recommendation-entry'))
      expect(rows).toEqual(['dsh-bioviewer', PLUGIN_ID])
      expect(view.container.querySelectorAll('[data-viewer-recommend-action]')).toHaveLength(2)
    }
    finally {
      view.unmount()
    }
  })
})

describe('viewerRecommendationCard install flow', () => {
  it('installs and enables the recommended plugin, then offers a page refresh', async () => {
    const { manager, calls } = fakeManager()
    const onReload = vi.fn()
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(manager),
      path: '/ws/robot.glb',
      onReload,
    }))
    try {
      const action = view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement
      act(() => { action.click() })
      await flush()
      expect(calls.list).toEqual([
        {
          names: [PLUGIN_ID],
        },
      ])
      expect(calls.install).toEqual([
        {
          spec: 'https://github.com/pinion05/dsh-3d-viewer.git',
          options: { enabled: true },
        },
      ])
      expect(calls.enable).toEqual([])
      const status = view.container.querySelector('[data-viewer-recommendation-status="reload-required"]')
      expect(status?.textContent).toContain('Installed and enabled — refresh to preview')
      expect(view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`)).toBeNull()
      const reload = view.container.querySelector('[data-viewer-recommend-reload]') as HTMLButtonElement | null
      expect(reload?.textContent).toBe('Refresh')
      act(() => { reload!.click() })
      expect(onReload).toHaveBeenCalledTimes(1)
    }
    finally {
      view.unmount()
    }
  })

  it('shows installing state while the host operation is pending', async () => {
    let resolveInstall: ((value: unknown) => void) | undefined
    const manager = {
      listBundles: vi.fn(async () => ({ ok: true as const, value: [] })),
      installBundle: vi.fn(() => new Promise((resolve) => { resolveInstall = resolve })),
      setBundleEnabled: vi.fn(),
    }
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(manager),
      path: '/ws/robot.glb',
    }))
    try {
      const action = view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement
      act(() => { action.click() })
      await flush()
      const busy = view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement
      expect(busy.getAttribute('aria-busy')).toBe('true')
      expect(busy.textContent).toBe('Installing…')
      expect(busy.disabled).toBe(true)
      await act(async () => {
        resolveInstall?.({
          ok: true,
          value: { application: 'applied' },
        })
        await new Promise((resolve) => { setTimeout(resolve, 0) })
      })
      expect(view.container.querySelector('[data-viewer-recommendation-status="reload-required"]')).not.toBeNull()
    }
    finally {
      view.unmount()
    }
  })

  it('shows a restart-required activation without a page-refresh claim', async () => {
    const { manager } = fakeManager({
      install: [
        { ok: true, application: 'restart-required' },
      ],
    })
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(manager),
      path: '/ws/robot.glb',
      onReload: vi.fn(),
    }))
    try {
      const action = view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement
      act(() => { action.click() })
      await flush()
      const status = view.container.querySelector('[data-viewer-recommendation-status="restart-required"]')
      expect(status?.textContent).toContain('restart DSH')
      expect(view.container.querySelector('[data-viewer-recommend-reload]')).toBeNull()
      expect(view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`)).toBeNull()
    }
    finally {
      view.unmount()
    }
  })

  it('reports a failed install and lets the user retry', async () => {
    const { manager, calls } = fakeManager({
      install: [
        { ok: true, application: 'failed', code: 'network' },
        { ok: true, application: 'applied' },
      ],
    })
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(manager),
      path: '/ws/robot.glb',
      onReload: vi.fn(),
    }))
    try {
      act(() => {
        (view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement).click()
      })
      await flush()
      const failed = view.container.querySelector('[data-viewer-recommendation-status="failed"]')
      expect(failed?.textContent).toBe('Install failed: network')
      const retry = view.container.querySelector(`[data-viewer-recommend-action="${PLUGIN_ID}"]`) as HTMLButtonElement
      expect(retry.textContent).toBe('Retry')
      expect(retry.disabled).toBe(false)
      act(() => { retry.click() })
      await flush()
      expect(calls.install).toHaveLength(2)
      expect(view.container.querySelector('[data-viewer-recommendation-status="reload-required"]')).not.toBeNull()
    }
    finally {
      view.unmount()
    }
  })
})

describe('viewerRecommendationCard fallback', () => {
  it('shows the install command and copies it when no plugin manager exists', async () => {
    const writeClipboard = vi.spyOn(primitives, 'writeClipboard').mockResolvedValue(true)
    const view = renderRoot(createElement(ViewerRecommendationCard, {
      ctx: ctxWith(undefined),
      path: '/ws/robot.glb',
    }))
    try {
      expect(view.container.querySelector('[data-viewer-recommend-action]')).toBeNull()
      expect(view.container.textContent).toContain(entry3d.install)
      expect(view.container.textContent).toContain('In-app install is unavailable in this host')
      const copy = view.container.querySelector(`[data-viewer-recommend-copy="${PLUGIN_ID}"]`) as HTMLButtonElement
      expect(copy.textContent).toBe('Copy install command')
      act(() => { copy.click() })
      await flush()
      expect(writeClipboard).toHaveBeenCalledWith(entry3d.install)
      expect(copy.textContent).toBe('Copied')
    }
    finally {
      view.unmount()
    }
  })
})

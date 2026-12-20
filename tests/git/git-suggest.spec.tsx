import type { Root } from 'react-dom/client'
import type { GitStatusResult } from '../../src/client/shell/api.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * The Git lens' AI commit-message button: it asks the HOST (never a provider
 * directly) for a suggestion and drops the text into the commit box, still
 * editable and regenerable. The empty-changeset case is a dedicated wire code
 * (`git-suggest-empty`) so the panel can say "nothing to summarize" instead
 * of a generic generation failure.
 *
 * The message box only exists once the git status says the directory is a
 * repository, and the shared status store subscribes only while the lens is
 * VISIBLE — so the harness mounts a visible lens and waits for that first
 * answer (the model tooltip rides the same mount, its route read fires on
 * visibility too).
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitLens } from '../../src/client/changes/git-lens.tsx'
import { attachLocale } from '../../src/client/locales/index.ts'
import { api, SidebarApiError } from '../../src/client/shell/api.ts'

import { setupReactAct } from '../test-utils.ts'

setupReactAct()

const CWD = 'C:/repo/main'

/** One promise the test resolves by hand (in-flight states). */
function deferred<T>(): { promise: Promise<T>, resolve: (value: T) => void } {
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}

function pendingStatus(): GitStatusResult {
  return {
    isRepo: true,
    branch: 'main',
    entries: [
      { path: 'src/app.ts', xy: 'M ' },
    ],
  }
}

async function mount(options: {
  visible?: boolean
  model?: { route?: { provider: string, model: string }, pinned: boolean }
  ctx?: Context
} = {}): Promise<{ container: HTMLElement, unmount: () => void }> {
  vi.spyOn(api, 'gitWorktrees').mockResolvedValue([
    {
      path: CWD,
      branch: 'main',
      current: true,
      changes: 1,
    },
  ])
  vi.spyOn(api, 'gitStatus').mockResolvedValue(pendingStatus())
  vi.spyOn(api, 'gitBranch').mockResolvedValue({
    current: 'main',
    names: ['main'],
  })
  vi.spyOn(api, 'gitLog').mockResolvedValue([])
  vi.spyOn(api, 'gitCommitModel').mockResolvedValue(options.model ?? { pinned: false })

  const container = document.createElement('div')
  document.body.append(container)
  const root: Root = createRoot(container)
  await act(async () => {
    root.render(createElement(GitLens, {
      scope: { sessionId: 'session', cwd: CWD },
      onOpenFile: () => {},
      onPreview: () => {},
      selectedRef: null,
      visible: options.visible ?? true,
      ...(options.ctx === undefined
        ? {}
        : { ctx: options.ctx }),
    }))
  })
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
  return {
    container,
    unmount: () => {
      act(() => { root.unmount() })
      container.remove()
    },
  }
}

/** The message box's generate button (independent of the active locale). */
function suggestButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('[data-message-box] button')
  if (button === null)
    throw new Error('the suggest button is missing')
  return button
}

function commitInput(container: HTMLElement): HTMLTextAreaElement {
  const input = container.querySelector<HTMLTextAreaElement>('[data-message-box] textarea')
  if (input === null)
    throw new Error('the commit input is missing')
  return input
}

/** A Git lens context whose service snapshot carries the Git card's settings blob. */
function settingsContext(): {
  ctx: Context
  blob: Record<string, unknown>
} {
  const blob: Record<string, unknown> = {}
  const service = {
    fileIcon: () => null,
    folderIcon: () => null,
    getSnapshot: () => ({
      prefs: {
        pluginSettings: { git: blob },
      },
    }),
  }
  const ctx = {
    get: (name: string) => (name === 'betterSidebar'
      ? service
      : undefined),
  } as unknown as Context
  return { ctx, blob }
}

function useLocale(active: string): void {
  attachLocale({
    getSnapshot: () => ({ active }),
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  attachLocale(undefined)
})

describe('gitLens commit-message suggestion', () => {
  it('fills the commit box with the host-generated message', async () => {
    const suggest = vi.spyOn(api, 'gitSuggestMessage')
      .mockResolvedValue({ message: 'fix: guard the empty diff', provider: 'deepseek', model: 'deepseek-chat' })
    const { container, unmount } = await mount()
    try {
      await act(async () => { suggestButton(container).click() })
      await act(async () => { await Promise.resolve() })

      expect(suggest).toHaveBeenCalledTimes(1)
      // The panel locale drives the prompt language (this test runs on en).
      expect(suggest.mock.calls[0]?.[1]).toBe('en')
      expect(commitInput(container).value).toBe('fix: guard the empty diff')
    }
    finally {
      unmount()
    }
  })

  it('says "nothing to summarize" for the dedicated empty-changeset code', async () => {
    vi.spyOn(api, 'gitSuggestMessage').mockRejectedValue(new SidebarApiError('git-suggest-empty', 'no pending changes'))
    const { container, unmount } = await mount()
    try {
      await act(async () => { suggestButton(container).click() })
      await act(async () => { await Promise.resolve() })

      expect(container.textContent).toContain('No pending changes to summarize')
      expect(commitInput(container).value).toBe('')
    }
    finally {
      unmount()
    }
  })

  it('prefixes any other failure as a generation error', async () => {
    vi.spyOn(api, 'gitSuggestMessage').mockRejectedValue(new SidebarApiError('git-suggest-error', 'llm down'))
    const { container, unmount } = await mount()
    try {
      await act(async () => { suggestButton(container).click() })
      await act(async () => { await Promise.resolve() })

      expect(container.textContent).toContain('Failed to generate commit message')
    }
    finally {
      unmount()
    }
  })

  it('drafts the message from the commit input with Ctrl+G', async () => {
    const suggest = vi.spyOn(api, 'gitSuggestMessage')
      .mockResolvedValue({ message: 'chore: shortcut', provider: 'deepseek', model: 'deepseek-chat' })
    const { container, unmount } = await mount()
    try {
      await act(async () => {
        commitInput(container).dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true }))
      })
      await act(async () => { await Promise.resolve() })

      expect(suggest).toHaveBeenCalledTimes(1)
      expect(commitInput(container).value).toBe('chore: shortcut')
    }
    finally {
      unmount()
    }
  })

  it('keeps a bare Enter as a newline and submits on Ctrl+Enter', async () => {
    const commit = vi.spyOn(api, 'gitCommit').mockResolvedValue({ ok: true })
    const { container, unmount } = await mount()
    try {
      const box = commitInput(container)
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(commit).not.toHaveBeenCalled()

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        setter.call(box, 'feat: multiline\n\nbody line')
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
      })
      await act(async () => { await Promise.resolve() })

      // The message (second arg) is the whole multiline text; the worktree
      // argument depends on the auto-selection above, so it stays unasserted.
      expect(commit).toHaveBeenCalledTimes(1)
      expect(commit.mock.calls[0]?.[1]).toBe('feat: multiline\n\nbody line')
    }
    finally {
      unmount()
    }
  })

  it('locks the box and shows the sweep label while a suggestion is in flight', async () => {
    const pending = deferred<{ message: string, provider: string, model: string }>()
    vi.spyOn(api, 'gitSuggestMessage').mockReturnValue(pending.promise)
    const { container, unmount } = await mount()
    try {
      await act(async () => { suggestButton(container).click() })
      expect(commitInput(container).disabled).toBe(true)
      expect(container.textContent).toContain('Generating commit message…')

      await act(async () => {
        pending.resolve({ message: 'feat: done', provider: 'deepseek', model: 'deepseek-chat' })
        await Promise.resolve()
      })
      expect(commitInput(container).disabled).toBe(false)
      expect(commitInput(container).value).toBe('feat: done')
      expect(container.textContent).not.toContain('Generating commit message…')
    }
    finally {
      unmount()
    }
  })

  it('names the resolved model in the generate button label', async () => {
    const { container, unmount } = await mount({
      visible: true,
      model: {
        route: { provider: 'deepseek', model: 'deepseek-chat' },
        pinned: true,
      },
    })
    try {
      await act(async () => { await Promise.resolve() })
      expect(suggestButton(container).title).toBe('Generate commit message (using deepseek/deepseek-chat)')
    }
    finally {
      unmount()
    }
  })

  it('uses a pinned commit language over the panel locale and follows it for auto', async () => {
    const suggest = vi.spyOn(api, 'gitSuggestMessage')
      .mockResolvedValue({ message: 'fix: guard the empty diff', provider: 'deepseek', model: 'deepseek-chat' })
    useLocale('zh-CN')
    const { ctx, blob } = settingsContext()
    blob.commitLanguage = 'en'
    const { container, unmount } = await mount({ ctx })
    try {
      await act(async () => { suggestButton(container).click() })
      await act(async () => { await Promise.resolve() })
      expect(suggest.mock.calls[0]?.[1]).toBe('en')

      blob.commitLanguage = 'auto'
      await act(async () => { suggestButton(container).click() })
      await act(async () => { await Promise.resolve() })
      expect(suggest.mock.calls.at(-1)?.[1]).toBe('zh')
    }
    finally {
      unmount()
    }
  })

  it('re-reads the language preference for each suggestion and follows the locale for auto', async () => {
    const suggest = vi.spyOn(api, 'gitSuggestMessage')
      .mockResolvedValue({ message: 'fix: guard the empty diff', provider: 'deepseek', model: 'deepseek-chat' })
    useLocale('en-US')
    const { ctx, blob } = settingsContext()
    blob.commitLanguage = 'zh'
    const { container, unmount } = await mount({ ctx })
    try {
      for (const [stored, expected] of [
        ['zh', 'zh'],
        ['auto', 'en'],
        ['klingon', 'en'],
      ] as const) {
        blob.commitLanguage = stored
        await act(async () => { suggestButton(container).click() })
        await act(async () => { await Promise.resolve() })
        expect(suggest.mock.calls.at(-1)?.[1]).toBe(expected)
      }
    }
    finally {
      unmount()
    }
  })
})

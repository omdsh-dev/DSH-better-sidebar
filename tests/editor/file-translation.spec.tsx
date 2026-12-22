// @vitest-environment jsdom
import type { EditorToolbarControls, FileViewerProps } from '../../src/client/service.ts'
import type { RenderedRoot } from '../test-utils.ts'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setSelectionMenuSettings } from '../../src/client/clues/selection-actions.tsx'
import { TextEditor } from '../../src/client/editor/text-editor.tsx'
import { attachLocale } from '../../src/client/locales/index.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { selectionSettingsOf } from '../../src/shared/selection-settings.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'
import '../browser-globals.ts'

setupReactAct()
let root: RenderedRoot
const first = 'a'.repeat(4000)
const source = `${first}\n\nEnd`
const request = vi.fn<typeof fetch>()

function editor(content: string, overrides: Partial<FileViewerProps> = {}) {
  const props: FileViewerProps = {
    ctx: {} as FileViewerProps['ctx'],
    store: createSidebarStore(),
    scope: { sessionId: 's1', cwd: '/p' },
    path: '/p/README.md',
    title: 'README.md',
    viewerId: 'markdown',
    content,
    ...overrides,
  }
  return <TextEditor {...props} />
}

function translated(text: string) {
  return Response.json({
    ok: true,
    value: { text },
  })
}

async function click(label: string) {
  const button = Array.from(root.container.querySelectorAll('button')).find(
    el => el.getAttribute('aria-label') === label || el.textContent === label,
  )
  expect(button, label).toBeDefined()
  await act(async () => { button!.click() })
}

beforeEach(() => {
  attachLocale({
    getSnapshot: () => ({ active: 'en' }),
  })
  setSelectionMenuSettings(selectionSettingsOf({}), () => 'ja')
  vi.stubGlobal('fetch', request)
})

afterEach(() => {
  root?.unmount()
  attachLocale(undefined)
  setSelectionMenuSettings(selectionSettingsOf({}), () => 'en')
  vi.unstubAllGlobals()
  request.mockReset()
})

it('translates from Markdown preview without a selection, retrying only the failed part', async () => {
  setSelectionMenuSettings({
    ...selectionSettingsOf({}),
    translationLanguage: 'French',
    translationModel: 'provider/group/model',
  }, () => 'en')
  request.mockResolvedValueOnce(translated('Début'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(translated('Fin'))
  root = renderRoot(editor(source))
  await click('Translate whole file')
  expect(root.container.querySelector('[role="alert"]')?.textContent).toContain('offline')
  await click('Retry')
  expect(root.container.querySelector('[data-file-translation] pre')?.textContent).toBe('Début\n\nFin')
  expect(request.mock.calls.map(([url, init]) => {
    expect(String(url)).toContain('/sidebar/api/selection.translate')
    return JSON.parse(init!.body as string)
  })).toEqual([first, 'End', 'End'].map(text => ({
    sessionId: 's1',
    language: 'French',
    model: { provider: 'provider', model: 'group/model' },
    text,
  })))
  expect(root.container.querySelector('.cm-content')?.textContent).toContain(first)
})

it('cancels the hoisted command, including late results, and uses the UI language by default', async () => {
  let controls: EditorToolbarControls | null = null
  let release!: (response: Response) => void
  request.mockReturnValueOnce(new Promise<Response>((resolve) => { release = resolve }))
  root = renderRoot(editor(source, {
    toolbar: 'host',
    onToolbarControls: (value) => { controls = value },
  }))
  act(() => { controls!.translate!() })
  const init = request.mock.calls[0]![1]!
  expect(JSON.parse(init.body as string)).toEqual({ sessionId: 's1', text: first, language: 'ja' })
  await click('Cancel')
  expect(init.signal?.aborted).toBe(true)
  await act(async () => { release(translated('late')) })
  expect(request).toHaveBeenCalledTimes(1)
  expect(root.container.querySelector('[data-file-translation]')).toBeNull()
})

it('aborts translation when switching to a different file with the same content', async () => {
  request.mockReturnValueOnce(new Promise<Response>(() => {}))
  root = renderRoot(editor(source))
  await click('Translate whole file')
  const signal = request.mock.calls[0]![1]!.signal
  root.rerender(editor(source, { path: '/p/OTHER.md' }))
  expect(signal?.aborted).toBe(true)
  expect(root.container.querySelector('[data-file-translation]')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})

it('skips blank documents and asks before sending a large batch of model requests', async () => {
  root = renderRoot(editor(' \n '))
  await click('Translate whole file')
  expect(root.container.textContent).toContain('No text to translate')
  await click('Close')
  root.rerender(editor('a'.repeat(40001)))
  await click('Translate whole file')
  expect(root.container.textContent).toContain('11 requests')
  expect(request).not.toHaveBeenCalled()
  request.mockImplementation(async () => translated('ok'))
  await click('Confirm')
  expect(request).toHaveBeenCalledTimes(11)
  expect(root.container.querySelector('[data-file-translation] pre')?.textContent).toBe('ok'.repeat(11))
})

import type { ReactElement } from 'react'
import type { Context } from '../../src/shared/context-types.ts'
import { VscCommentDiscussion, VscGitCommit, VscLayers } from 'react-icons/vsc'
/**
 * Built-in registration tests: the plugin registers 6 tabs and 6 file
 * viewers through the same service external plugins use (dogfooding);
 * the catch-all `code` viewer and the html sandbox settings pin the
 * registry's behavior. The read-only previews (pdf / binary-download)
 * were yielded to the host's own document preview (DSH 0.1.7
 * `ui-sidebar-documentpreview`) and legacy Office doc/xls/ppt now fall
 * through to the host too. Raster images are claimed by the built-in
 * `image` viewer (nearest-neighbour pixel rendering and pixel grid).
 * (Office previews were already NOT built in — they moved to the
 * recommended office plugin, see src/client/plugins-viewers.ts.) The
 * git tab is the unified changes
 * tab (git lens + session lens, PR #471's file-trace merged in).
 *
 * `terminal-bottom` (#774) is the sixth: the plugin's OWN bottom-workbench
 * terminal, which is `bottomOnly` and therefore contributes no native tab
 * type. It is the one built-in whose carrier surface is asserted here.
 */
import { describe, expect, it, vi } from 'vitest'

import { registerBuiltins } from '../../src/client/builtins/index.ts'
import { builtinTabs } from '../../src/client/builtins/tabs.tsx'
import { planFsReadOutcome } from '../../src/client/editor/editor-load.ts'
import { en, zh } from '../../src/client/locales/index.ts'
import { orderGuideEntries } from '../../src/client/native/guide-layout.ts'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { terminalInstanceOf } from '../../src/client/terminal/terminal-client.ts'
// First import: browser globals before the xterm-carrying builtin graph loads.
import '../browser-globals.ts'

function setup(): { service: ReturnType<typeof createBetterSidebarService>, store: ReturnType<typeof createSidebarStore>, dispose: () => void } {
  const store = createSidebarStore()
  const service = createBetterSidebarService(store)
  const dispose = registerBuiltins({} as Context, service)
  return { service, store, dispose }
}

describe('built-in tab registrations', () => {
  it('exchanges the default chat and host terminal positions without overriding saved order', () => {
    const { service } = setup()
    // The host-owned New terminal guide is order 20; it is not terminal-bottom.
    const entries = [
      ...service.getTabs().filter(tab => !tab.hidden && !tab.bottomOnly).map(tab => ({ key: tab.id, order: tab.order ?? 100 })),
      { key: 'terminal', order: 20 },
    ].sort((a, b) => a.order - b.order)
    expect(orderGuideEntries(entries, []).map(entry => entry.key))
      .toEqual([
        'editor',
        'sidechat',
        'git',
        'clues',
        'subagent',
        'terminal',
      ])
    const saved = [
      'editor',
      'terminal',
      'git',
      'clues',
      'subagent',
      'sidechat',
    ]
    expect(orderGuideEntries(entries, saved).map(entry => entry.key)).toEqual(saved)
  })

  it('describes the context hub directly and marks only Clues as beta', () => {
    const { service } = setup()
    expect((service.getTab('clues')!.title as () => string)()).toBe(en.clueTabTitle)
    expect((service.getTab('clues')!.description as () => string)()).toBe('A context hub for local files, Feishu and GitHub')
    expect((service.getTab('sidechat')!.title as () => string)()).toBe('Side Chat')
    expect([zh.clueTabTitle, en.clueTabTitle]).toEqual(['线索收集(beta)', 'Clues (beta)'])
    expect(zh.guideDescClues).toBe('本地文件、飞书与 GitHub 的上下文信息中心')
    expect(zh.sideChat).toBe('侧边对话')
  })

  it('registers the 7 built-in tabs (the host owns the right-sidebar terminal and browser)', () => {
    const { service } = setup()
    // S9 adds the clue collection page: the pack library and the multi-source
    // browser are one visible, single-instance native tab type.
    expect(service.getTabs().map(t => t.id).sort()).toEqual(
      [
        'clues',
        'diff',
        'editor',
        'git',
        'sidechat',
        'subagent',
        'terminal-bottom',
      ],
    )
  })

  it('the terminal tab is bottom-only and never claims a native right-sidebar type', () => {
    // #774 / AGENTS §2: DSH's own right Sidebar already offers exactly one
    // `terminal` entry, and the mount lane pins that count. A plugin type that
    // also reached the native surface would add a second capsule for a page
    // the host's column cannot draw; `bottomOnly` is the whole mechanism.
    const { service } = setup()
    const terminal = service.getTab('terminal-bottom')
    expect(terminal).toBeDefined()
    expect(terminal?.bottomOnly).toBe(true)
    // Visible in the bottom + menu (hidden would remove it from the menu).
    expect(terminal?.hidden).not.toBe(true)
    expect(terminal?.icon).toBeDefined()
    expect(terminal?.component).toBeDefined()
    // Every other built-in keeps both surfaces.
    for (const descriptor of service.getTabs()) {
      if (descriptor.id === 'terminal-bottom')
        continue
      expect(descriptor.bottomOnly, descriptor.id).not.toBe(true)
    }
  })

  it('the git (changes) tab is a single-instance badge-carrying visible tab', () => {
    const { service } = setup()
    const changes = service.getTab('git')
    expect(typeof changes?.title === 'function'
      ? changes.title()
      : changes?.title).toBe('Git')
    expect(changes?.single).toBe(true)
    expect(changes?.hidden).not.toBe(true)
    expect(changes?.badge).toBeDefined()
    expect(changes?.component).toBeDefined()
  })

  it('every visible tab declares a non-empty, mutually distinct title', () => {
    // The title is the tab's identity in the native new-tab list (guide
    // page) and the tab strip: it must exist, and no two visible tabs may
    // share one (identical capsules would be indistinguishable).
    const { service } = setup()
    const visible = service.getTabs().filter(descriptor => descriptor.hidden !== true)
    expect(visible.length).toBeGreaterThan(0)
    for (const descriptor of visible) {
      const title = typeof descriptor.title === 'function'
        ? descriptor.title()
        : descriptor.title
      expect(title, `${descriptor.id} must declare a title`).toBeTruthy()
    }
    const titles = visible.map(descriptor =>
      typeof descriptor.title === 'function'
        ? descriptor.title()
        : descriptor.title)
    expect(new Set(titles).size, 'titles must differ per tab').toBe(visible.length)
  })

  it('every visible tab declares a non-empty, mutually distinct description', () => {
    // DSH 0.1.5-rc.1+ renders `description` under the title while the guide
    // lists at most 4 entries (a longer list drops every description). With
    // the host no longer substituting a generic fallback, a tab without one
    // renders the title alone — so every visible tab declares the real
    // purpose of its page, and no two may read identically.
    const { service } = setup()
    const visible = service.getTabs().filter(descriptor => descriptor.hidden !== true)
    expect(visible.length).toBeGreaterThan(0)
    for (const descriptor of visible) {
      expect(descriptor.description, `${descriptor.id} must declare a description`).toBeDefined()
      const line = typeof descriptor.description === 'function'
        ? descriptor.description()
        : descriptor.description
      expect(line, `${descriptor.id} description must be non-empty`).toBeTruthy()
    }
    const lines = visible.map(descriptor =>
      typeof descriptor.description === 'function'
        ? descriptor.description()
        : descriptor.description)
    expect(new Set(lines).size, 'descriptions must differ per tab').toBe(visible.length)
  })

  it('the changes tab declares only its pinned commit-model settings panel', () => {
    // The Git card's gear renders ONE custom panel: which provider/model
    // drafts commit messages (rendered, not a declarative toggle row,
    // because the option list is discovered at runtime through git.models).
    // No declarative toggle rows ride along with it.
    const { service } = setup()
    const settings = service.getTab('git')?.settings
    expect(typeof settings?.render).toBe('function')
    expect(settings?.toggles ?? []).toEqual([])
    expect(settings?.pluginToggles ?? []).toEqual([])
  })

  it('only diff is hidden from the + menu; editor is the visible files window (order 10)', () => {
    const { service } = setup()
    expect(service.getTabs().filter(t => t.hidden).map(t => t.id)).toEqual(['diff'])
    const editor = service.getTab('editor')
    expect(editor?.hidden).toBe(false)
    expect(editor?.order).toBe(10)
  })

  it('single-instance tabs use the single sugar', () => {
    const { service } = setup()
    for (const id of ['git', 'subagent']) {
      expect(service.getTab(id)?.single).toBe(true)
    }
  })

  it('the side chat tab follows Files in the default menu', () => {
    const { service } = setup()
    const sidechat = service.getTab('sidechat')
    expect(sidechat?.order).toBe(15)
    expect(sidechat?.hidden).not.toBe(true)
  })

  it('mints terminal tab ids without crypto.randomUUID (#1166)', () => {
    // A GUI served over plain http:// on a LAN address is an INSECURE context:
    // `crypto` exists but `randomUUID` does not. The unguarded calls threw
    // here, so the host left a dead <div data-slot-error> instead of a tab.
    // getRandomValues is exempt from the secure-context restriction.
    const realCrypto = globalThis.crypto
    const insecure = {
      getRandomValues: (array: Uint32Array) => realCrypto.getRandomValues(array),
    }
    vi.stubGlobal('crypto', insecure)
    try {
      const tabs = builtinTabs({} as Context)
      const terminal = tabs.find(tab => tab.id === 'terminal-bottom')
      const firstShell = terminal?.createTab?.({} as never)
      const secondShell = terminal?.createTab?.({} as never)
      expect(firstShell?.tab.id).toBeTruthy()
      expect(firstShell?.tab.id).not.toBe(secondShell?.tab.id)
      const firstInstance = terminalInstanceOf(firstShell!.tab)
      expect(firstInstance).toBeTruthy()
      expect(firstInstance).not.toBe(terminalInstanceOf(secondShell!.tab))
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('the subagent tab declares its auto-open, view, folding, and jobs settings', () => {
    const { service } = setup()
    const toggles = service.getTab('subagent')?.settings?.toggles ?? []
    expect(toggles.map(t => t.key)).toEqual([
      'autoOpenSubagent',
      'autoOpenJobs',
      'tasksViewMode',
      'tasksAutoFoldSettled',
      'tasksAutoFoldBranches',
      'tasksAutoFoldIdle',
      'jobsAutoCollapse',
    ])
    // The default-view row is a graph/tree select (values are strings).
    const viewMode = toggles[2]
    expect(viewMode?.type).toBe('select')
    expect((viewMode?.options ?? []).map(o => o.value)).toEqual(['graph', 'tree'])
    for (const toggle of toggles.slice(3)) {
      expect(toggle.type ?? 'switch', toggle.key).toBe('switch')
      expect(typeof toggle.title === 'function'
        ? toggle.title()
        : toggle.title, toggle.key).toBeTruthy()
      expect(typeof toggle.desc === 'function'
        ? toggle.desc()
        : toggle.desc, toggle.key).toBeTruthy()
    }
  })

  it('the editor tab declares its merged-mode (embedded file tree) and exclude-pattern settings', () => {
    const { service } = setup()
    const toggles = service.getTab('editor')?.settings?.toggles ?? []
    // The workspace-fence switch is gone with the fence itself.
    expect(toggles.map(t => t.key)).toEqual(['editorExplorer', 'explorerExclude'])
    expect(toggles[0]?.title).toBeDefined()
    expect(toggles[0]?.desc).toBeDefined()
    // The merged mode is an iconed select (merged vs separate), not a switch.
    expect(toggles[0]?.type).toBe('select')
    const options = toggles[0]?.options ?? []
    expect(options.map(o => o.value)).toEqual([true, false])
    expect(options.every(o => o.icon !== undefined && o.title !== undefined)).toBe(true)
    // The exclude list is a patterns row (editable string list): title/desc
    // plus the add-input placeholder the shared row renderer reads.
    expect(toggles[1]?.type).toBe('patterns')
    expect(toggles[1]?.title).toBeDefined()
    expect(toggles[1]?.desc).toBeDefined()
    expect(toggles[1]?.patternsPlaceholder).toBeDefined()
    // The open-with configuration (SSH host + custom editors) is the custom
    // panel rendered below the declarative rows.
    expect(service.getTab('editor')?.settings?.render).toBeDefined()
    // The plugin-owned row (its value lives in pluginSettings['editor'], which
    // EditorHost reads as `openWithPluginTargets`): a plain switch, default
    // off = the host-first behavior.
    const pluginToggles = service.getTab('editor')?.settings?.pluginToggles ?? []
    expect(pluginToggles.map(t => t.key)).toEqual(['openWithPluginTargets'])
    expect(pluginToggles[0]?.title).toBeDefined()
    expect(pluginToggles[0]?.desc).toBeDefined()
    expect(pluginToggles[0]?.type).toBeUndefined()
  })

  it('every built-in tab carries the settings-surface icon', () => {
    const { service } = setup()
    for (const tab of service.getTabs()) {
      expect(tab.icon, tab.id).toBeDefined()
    }
  })

  it('the tab glyphs say what the page shows (colored, token-driven)', () => {
    const { service } = setup()
    const iconOf = (id: string): ReactElement => {
      const icon = service.getTab(id)?.icon
      expect(icon, id).toBeDefined()
      return (typeof icon === 'function'
        ? icon(14)
        : icon) as ReactElement
    }
    // Every colored glyph is [wrapper][glyph]; unwrap the themed wrapper.
    const glyphOf = (id: string): unknown => {
      const wrapper = iconOf(id) as ReactElement<{ children?: ReactElement }>
      return (wrapper.props.children as ReactElement | undefined)?.type ?? wrapper.type
    }
    // Tasks lists subagent sessions AND background jobs — layered sheets say
    // "work running in the background"; a checklist glyph would say "to-do
    // list", which this page is not.
    expect(glyphOf('subagent')).toBe(VscLayers)
    expect(glyphOf('git')).toBe(VscGitCommit)
    expect(glyphOf('sidechat')).toBe(VscCommentDiscussion)
  })
})

describe('built-in file viewer registrations', () => {
  it('registers the 7 built-in file viewers (only pdf and binary-download remain yielded to the host)', () => {
    const { service } = setup()
    expect(service.getFileViewers().map(v => v.id).sort()).toEqual(
      [
        'code',
        'drawio',
        'html',
        'image',
        'jsonl',
        'markdown',
        'media',
      ],
    )
    // The yielded ids are gone: the host's own document preview
    // (ui-sidebar-documentpreview) owns pdf, spreadsheets, office, SVG
    // and plain text; the plugin keeps markdown / html / the JSONL
    // record preview / raster images / the media player / the draw.io preview / the editable
    // code catch-all.
    for (const id of ['pdf', 'binary-download']) {
      expect(service.getFileViewers().map(v => v.id), `${id} must not be built in`).not.toContain(id)
    }
    // Office previews are not built in either: they live in the recommended
    // office plugin (which registers the ids through this service).
    for (const id of ['docx', 'xlsx', 'pptx']) {
      expect(service.getFileViewers().map(v => v.id)).not.toContain(id)
    }
  })

  it('the drawio viewer claims .drawio and .dio before the code catch-all', () => {
    const { service } = setup()
    const viewer = service.matchFileViewer('/w/architecture.drawio')
    expect(viewer?.id).toBe('drawio')
    expect(service.matchFileViewer('/w/architecture.dio')?.id).toBe('drawio')
    expect(viewer?.settings?.pluginToggles?.some(row => row.key === 'embedUrl' && row.type === 'text')).toBe(true)
  })

  it('the yielded viewer ids stay registrable by external plugins (public contract)', () => {
    const { service } = setup()
    // Dropping the built-in descriptors must not freeze the ids: the
    // registry API keeps accepting them from third-party plugins.
    const dispose = service.registerFileViewer({
      id: 'pdf',
      exts: ['pdf'],
      fetchStrategy: 'mediaUrl',
      component: () => null,
    })
    expect(service.matchFileViewer('paper.pdf')?.id).toBe('pdf')
    dispose()
    expect(service.matchFileViewer('paper.pdf')?.id).toBe('code')
  })

  it('code is the catch-all at the lowest priority', () => {
    const { service } = setup()
    const code = service.getFileViewers().find(v => v.id === 'code')
    expect(code?.exts).toEqual([])
    expect(code?.priority).toBe(-100)
    expect(code?.fetchStrategy).toBe('fsRead')
    expect(service.matchFileViewer('anything.zzz')?.id).toBe('code')
  })

  it('markdown claims md/markdown before the catch-all', () => {
    const { service } = setup()
    expect(service.matchFileViewer('readme.md')?.id).toBe('markdown')
    expect(service.matchFileViewer('readme.markdown')?.id).toBe('markdown')
    expect(service.matchFileViewer('readme.mdx')?.id).toBe('markdown')
    expect(service.matchFileViewer('readme.md', new Uint8Array([0x61]))?.id).toBe('markdown')
  })

  it('html claims html/htm before the catch-all', () => {
    const { service } = setup()
    expect(service.matchFileViewer('index.html')?.id).toBe('html')
    expect(service.matchFileViewer('page.htm')?.id).toBe('html')
    expect(service.matchFileViewer('index.html', new Uint8Array([0x3C, 0x21]))?.id).toBe('html')
    expect(service.matchFileViewer('index.HTML')?.id).toBe('html')
  })

  it('jsonl claims jsonl/ndjson before the catch-all', () => {
    const { service } = setup()
    // Newline-delimited JSON has its own record-per-row preview (and the
    // JSONL editor behind the mode toggle) instead of the code catch-all's
    // one-long-document surface. Plain `.json` stays with the catch-all.
    expect(service.matchFileViewer('events.jsonl')?.id).toBe('jsonl')
    expect(service.matchFileViewer('events.ndjson')?.id).toBe('jsonl')
    expect(service.matchFileViewer('events.JSONL')?.id).toBe('jsonl')
    expect(service.matchFileViewer('package.json')?.id).toBe('code')
  })

  it('media claims the video/audio containers through the media URL strategy', () => {
    const { service } = setup()
    const media = service.getFileViewers().find(v => v.id === 'media')
    expect(media?.fetchStrategy).toBe('mediaUrl')
    // The player is a bare <video>/<audio> on the file route: no document read,
    // no Blob copy. `fsRead` here would classify these as binary and land on
    // the download pane, which is exactly the regression this viewer removes.
    expect(media?.exts).toEqual(expect.arrayContaining([
      'mp4',
      'webm',
      'mov',
      'mp3',
      'm4a',
      'wav',
    ]))
    expect(service.matchFileViewer('clip.mp4')?.id).toBe('media')
    expect(service.matchFileViewer('CLIP.MP4')?.id).toBe('media')
    expect(service.matchFileViewer('clip.webm')?.id).toBe('media')
    expect(service.matchFileViewer('take.mov')?.id).toBe('media')
    expect(service.matchFileViewer('voice.mp3')?.id).toBe('media')
    expect(service.matchFileViewer('voice.m4a')?.id).toBe('media')
    // A text/unknown file keeps the catch-all: the media viewer must not
    // over-claim its way to the top of a `.txt` or a `.zip`.
    expect(service.matchFileViewer('notes.txt')?.id).toBe('code')
    expect(service.matchFileViewer('archive.zzz')?.id).toBe('code')
  })

  it('the html viewer declares its sandbox and default-unsafe related settings', () => {
    const { service } = setup()
    const toggles = service.getFileViewers().find(v => v.id === 'html')?.settings?.toggles ?? []
    expect(toggles.map(t => t.key)).toEqual(['htmlViewerNoSandbox', 'htmlViewerDefaultUnsafe'])
    expect(toggles[0]?.title).toBeDefined()
    expect(toggles[0]?.desc).toBeDefined()
    expect(toggles[1]?.title).toBeDefined()
    expect(toggles[1]?.desc).toBeDefined()
  })

  it('the jsonl viewer carries the code viewer\'s single git-gutter toggle', () => {
    const { service } = setup()
    const toggles = (id: string): string[] =>
      (service.getFileViewers().find(v => v.id === id)?.settings?.toggles ?? []).map(t => t.key)
    // The viewer is new; its declarative settings row must be the same ONE
    // switch the editable code surface carries — no per-part switches.
    expect(toggles('jsonl')).toEqual(['editorGitGutter'])
    expect(toggles('jsonl')).toEqual(toggles('code'))
  })

  it('no built-in viewer claims the yielded extensions (the host document preview does)', () => {
    const { service } = setup()
    // The spreadsheet / pdf / office set yielded to the host: the
    // only plugin-side match left is the catch-all code viewer, so the
    // `editor` type can hand these addresses over (see native/index.ts's
    // canOpen). Legacy doc/xls/ppt were previously claimed by the removed
    // `binary-download` viewer and are now the host's too. None of them is a
    // JSONL file, so the `jsonl` viewer is correctly absent from this set.
    for (const path of [
      'book.xlsx',
      'legacy.xls',
      'macro.xlsb',
      'sheet.xlt',
      'template.xltx',
      'macro.xltm',
      'flat.ods',
      'flat.ots',
      'flat.fods',
      'data.csv',
      'data.tsv',
      'paper.pdf',
      'art.svg',
      'next.avif',
      'report.docx',
      'report.doc',
      'notes.dot',
      'notes.dotx',
      'deck.pptx',
      'deck.ppt',
    ]) {
      expect(service.matchFileViewer(path)?.id, path).toBe('code')
    }
  })

  it('an unknown-extension binary still downloads (the catch-all + host fallback)', () => {
    const { service } = setup()
    // Without the removed `binary-download` descriptor no built-in viewer
    // carries a `detect` probe, so the catch-all blind-claims everything...
    expect(service.matchFileViewer('blob.zzz')?.id).toBe('code')
    expect(service.getFileViewers().some(v => v.detect !== undefined)).toBe(false)
    // ...and the head re-match (the same call the editor host makes on a
    // binary fsRead result) finds no sniffer either: the fsRead catch-all
    // cannot render binary, so planFsReadOutcome hands the host its
    // `binary` outcome and the editor renders the download pane.
    expect(service.matchFileViewer('blob.zzz', new Uint8Array([0x01, 0x00, 0x02]))?.id).toBe('code')
    const code = service.getFileViewers().find(v => v.id === 'code')
    expect(planFsReadOutcome(code!, {
      kind: 'binary',
      size: 3,
      head: Buffer.from([0x01, 0x00, 0x02]).toString('base64'),
    }, head => service.matchFileViewer('blob.zzz', head), () => '/media')).toEqual({ kind: 'binary' })
  })

  it('every built-in viewer carries the declarative settings surface (title + icon)', () => {
    const { service } = setup()
    for (const viewer of service.getFileViewers()) {
      expect(viewer.title, viewer.id).toBeDefined()
      expect(viewer.icon, viewer.id).toBeDefined()
    }
  })
})

describe('built-in disposer', () => {
  it('unregisters everything (HMR-safe)', () => {
    const { service, dispose } = setup()
    dispose()
    expect(service.getTabs()).toHaveLength(0)
    expect(service.getFileViewers()).toHaveLength(0)
    // The disposer is idempotent.
    dispose()
  })
})

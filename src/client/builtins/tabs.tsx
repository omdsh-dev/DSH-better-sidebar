/**
 * The built-in tab descriptors: the plugin registers its own pages
 * (editor / git — the unified changes tab / subagent / sidechat / terminal-bottom /
 * diff) through
 * the same {@link BetterSidebarService} external plugins use — eating its
 * own dogfood. The editor IS the files window (the old standalone explorer
 * merged into it).
 *
 * DSH 0.1.6-alpha.2 ships its own right-Sidebar terminal and browser tab
 * types, so this plugin contributes neither: the host's `terminal` kind owns
 * interactive shells outright, and the host's `browser` kind (delegated to
 * from the chat's http(s) links) owns embedded pages. See
 * docs/plans/2026-09-21-dsh-0.1.6-alpha.2-adaptation.md.
 *
 * `terminal-bottom` (#774) is the one type that is NOT a host tab: it is the
 * plugin's own bottom workbench terminal, driving the host's session-scoped
 * terminal service through a self-drawn xterm. It declares `bottomOnly` so it
 * can never become a second right-Sidebar terminal capsule beside the host's
 * own. See docs/plans/2026-10-05-bottom-terminal-tab.md.
 */
import { IconCodeOutlineRegular, IconPanelLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useCallback, useSyncExternalStore } from 'react'
import {
  changesTabIcon, filesTabIcon, sidechatTabIcon, tasksTabIcon, terminalTabIcon,
} from './tab-icons.tsx'
import { t } from '../locales.ts'
import { openSidebarFile } from '../sidebar-file.ts'
import { EditorHost } from '../EditorHost.tsx'
import { OpenWithSettings } from '../open-with-settings.tsx'
import { CommitModelSettings } from '../changes/CommitModelSettings.tsx'
import { ChangesTab, opCountOf } from '../changes/ChangesTab.tsx'
import { DiffTab } from '../DiffTab.tsx'
import { SubagentView } from '../SubagentView.tsx'
import { consumeSidechatSeed, SideChatView, sidechatThreadIdOf } from '../SideChatView.tsx'
import { LazyTerminalBottom } from '../terminal-lazy.tsx'
import { INSTANCE_FIELD, closeBottomTerminal, webTerminals } from '../terminal-client.ts'
import { api } from '../api.ts'
import { sidechatSubmitKeyOf, sidechatTabsModeOf } from '../prefs.ts'
import { SIDECHAT_NATIVE_KIND } from '../native/sidechat-bindings.ts'
import { officialSidechatInstalled } from '../sidechat-official.tsx'
import {
  SIDECHAT_ENGINE_DEFAULT, SIDECHAT_ENGINE_SETTING,
  SIDECHAT_SUBMIT_KEY_DEFAULT, SIDECHAT_SUBMIT_KEY_SETTING,
  SIDECHAT_TABS_DEFAULT, SIDECHAT_TABS_SETTING,
} from '../../prefs-shared.ts'
import type { Context } from '../../context-types.ts'
import type { TabComponentProps, TabDescriptor } from '../service.ts'

/**
 * Release a closed Side Chat thread's live agent. Deliberately does NOT archive
 * it: an archived side thread cannot be resumed — its next prompt is accepted
 * and then silently ends `blocked` (#1265) — and the archive control is
 * disabled for side threads because the UI cannot unarchive them (#949). The
 * session stays persisted (unarchived, hidden with its parent's other side
 * threads) so reopening the panel can reattach and continue it.
 */
function releaseSidechat(threadId: string): void {
  void api.sidechatDispose(threadId).catch(() => {})
}

/**
 * The side-chat tab body.
 *
 * The composer's submit gesture is a user preference, so it must not be frozen
 * at mount: this body subscribes to the sidebar store's prefs snapshot (its
 * identity only changes on a settings write) and hands the resolved mode to
 * the view, which makes flipping the setting in the Side card settings page
 * reach an ALREADY MOUNTED tab. The value itself lives in the side-chat
 * feature's own plugin-owned settings blob (see `prefs-shared.ts`).
 * @param props - the composed tab props (ctx / store / scope / tab / visible).
 * @returns the side-chat view bound to the live submit-key preference.
 */
function SideChatTab(props: TabComponentProps) {
  const { ctx, store, scope, tab, visible } = props
  const prefs = useSyncExternalStore(
    useCallback((notify: () => void) => store.subscribe(notify), [store]),
    useCallback(() => store.getSnapshot().prefs, [store]),
  )
  return (
    <SideChatView
      ctx={ctx}
      scope={scope}
      tab={tab}
      visible={visible}
      submitKey={sidechatSubmitKeyOf(prefs)}
      multipleTabs={sidechatTabsModeOf(prefs) === 'multiple'}
    />
  )
}

/**
 * A fresh, collision-resistant id for a tab minted at open time.
 *
 * `crypto.randomUUID` is restricted to secure contexts: a GUI served over
 * plain `http://` on a LAN address exposes `crypto` but no `randomUUID`,
 * and the unguarded calls used to take Side Chat and the bottom terminal down
 * entirely (#1166). `getRandomValues` carries no such restriction, so the
 * fallback keeps real entropy and only adds a base36 timestamp for
 * readability — the ids only have to stay unique within one tab strip.
 */
function freshId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const random = new Uint32Array(2)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(random)
  } else {
    // No Web Crypto at all: two draws still stagger ids minted together.
    random[0] = Math.floor(Math.random() * 0x1_0000_0000)
    random[1] = Math.floor(Math.random() * 0x1_0000_0000)
  }
  return `${Date.now().toString(36)}-${Array.from(random, part => part.toString(36)).join('-')}`
}

/** The 6 built-in tab descriptors (the host owns the right-Sidebar terminal and browser). */
export function builtinTabs(ctx: Context): readonly TabDescriptor[] {
  return [
    {
      id: 'editor',
      description: () => t('guideDescFiles'),
      // The single files window: an editor tab with no path IS the file
      // explorer (empty hint + docked tree); with a path it previews/edits
      // the file. Visible in the + menu in the explorer's old slot.
      title: () => t('files'),
      icon: filesTabIcon,
      order: 10,
      hidden: false,
      dedupeKey: (tab) => tab.path,
      // Declarative settings: the file-open behavior picker (in-place switch
      // vs per-path windows) renders as an iconed select row under the
      // editor card's gear in the Side card settings page; the exclude-pattern
      // rows (VS Code files.exclude style) sit below it, and the "open with"
      // configuration (SSH host + custom editors) is the custom panel BELOW
      // those rows — the settings seam renders rows first, custom panel after.
      // The workspace-fence switch is GONE: there is no containment to toggle.
      settings: {
        toggles: [{
          key: 'editorExplorer',
          type: 'select',
          title: () => t('editorExplorer'),
          desc: () => t('editorExplorerDesc'),
          options: [
            {
              value: true,
              icon: (size: number) => <IconPanelLeftOutlineRegular size={size} />,
              title: () => t('editorExplorerMerged'),
              desc: () => t('editorExplorerMergedDesc'),
            },
            {
              value: false,
              icon: (size: number) => <IconCodeOutlineRegular size={size} />,
              title: () => t('editorExplorerSplit'),
              desc: () => t('editorExplorerSplitDesc'),
            },
          ],
        }, {
          key: 'explorerExclude',
          type: 'patterns',
          title: () => t('explorerExclude'),
          desc: () => t('explorerExcludeDesc'),
          patternsPlaceholder: t('explorerExcludePlaceholder'),
        }],
        // Plugin-owned rows (values live in `pluginSettings['editor']`): the
        // plugin's own open-with targets are shown only when the host reports
        // no local application, unless the user asks for both side by side.
        pluginToggles: [{
          key: 'openWithPluginTargets',
          title: () => t('settingsOpenWithPluginTitle'),
          desc: () => t('settingsOpenWithPluginDesc'),
        }],
        render: ({ pluginSettings, updatePluginSetting }) => (
          <OpenWithSettings pluginSettings={pluginSettings} updatePluginSetting={updatePluginSetting} />
        ),
      },
      component: ({ ctx, store, scope, tab, visible, expanded, revealed, onToggleDir, onReferenceFile }) => (
        <EditorHost
          ctx={ctx}
          store={store}
          scope={scope}
          tab={tab}
          visible={visible}
          expanded={expanded ?? []}
          revealed={revealed ?? []}
          onToggleDir={onToggleDir ?? (() => { /* no-op */ })}
          onReferenceFile={onReferenceFile ?? (() => { /* no-op */ })}
        />
      ),
    },
    {
      // The unified changes tab (id kept as 'git' so persisted layouts keep
      // resolving): the Git lens is the former source-control panel; the
      // session lens is the former file-trace tab (PR #471). Both preview
      // through one shared diff stack. The badge reads the op-count cache
      // the tab's event poll publishes (the client ctx exposes no event
      // log, and the git status needs a fetch — both stay out of the badge).
      id: 'git',
      title: () => t('changes'),
      description: () => t('guideDescGit'),
      icon: changesTabIcon,
      order: 16,
      single: true,
      // Custom settings panel (not a declarative toggle row): the pinned
      // commit-message model is picked from the DISCOVERED catalog, so the
      // option list only exists at render time.
      settings: {
        render: CommitModelSettings,
      },
      badge: (_ctx, scope) => {
        const count = opCountOf(scope.sessionId)
        return count === undefined || count === 0 ? null : count
      },
      component: ({ ctx, store, scope, tab, visible, onOpenDiff }) => (
        <ChangesTab
          ctx={ctx}
          store={store}
          scope={scope}
          tab={tab}
          visible={visible}
          onOpenFile={(path) => { openSidebarFile(ctx, scope.sessionId, path, { cwd: scope.cwd }) }}
          onOpenDiff={onOpenDiff}
        />
      ),
    },
    {
      id: 'subagent',
      title: () => t('subagent'),
      description: () => t('guideDescSubagent'),
      icon: tasksTabIcon,
      order: 18,
      single: true,
      // Declarative settings: auto-open, default view, task folding, and the
      // jobs drawer switches share the existing Tasks card's settings gear.
      settings: {
        toggles: [{
          key: 'autoOpenSubagent',
          title: () => t('settingsSubagentTitle'),
          desc: () => t('settingsSubagentDesc'),
        }, {
          key: 'autoOpenJobs',
          title: () => t('settingsJobsTitle'),
          desc: () => t('settingsJobsDesc'),
        }, {
          key: 'autoCollapseAfterIdle',
          title: () => t('settingsAutoCollapseTitle'),
          desc: () => t('settingsAutoCollapseDesc'),
        }, {
          key: 'tasksViewMode',
          type: 'select',
          title: () => t('settingsViewModeTitle'),
          desc: () => t('settingsViewModeDesc'),
          options: [
            {
              value: 'graph',
              title: () => t('settingsViewModeGraph'),
              desc: () => t('settingsViewModeGraphDesc'),
            },
            {
              value: 'tree',
              title: () => t('settingsViewModeTree'),
              desc: () => t('settingsViewModeTreeDesc'),
            },
          ],
        }, {
          key: 'tasksAutoFoldSettled',
          title: () => t('settingsTasksAutoFoldSettledTitle'),
          desc: () => t('settingsTasksAutoFoldSettledDesc'),
        }, {
          key: 'tasksAutoFoldBranches',
          title: () => t('settingsTasksAutoFoldBranchesTitle'),
          desc: () => t('settingsTasksAutoFoldBranchesDesc'),
        }, {
          key: 'tasksAutoFoldIdle',
          title: () => t('settingsTasksAutoFoldIdleTitle'),
          desc: () => t('settingsTasksAutoFoldIdleDesc'),
        }, {
          key: 'jobsAutoCollapse',
          title: () => t('settingsJobsAutoCollapseTitle'),
          desc: () => t('settingsJobsAutoCollapseDesc'),
        }],
      },
      component: ({ ctx, store, scope, visible, onSubagentJump }) => (
        <SubagentView
          sessionId={scope.sessionId}
          ctx={ctx}
          store={store}
          active={visible}
          onOpenChild={(address) => { onSubagentJump?.(address.childSessionId) }}
        />
      ),
    },
    {
      id: 'sidechat',
      // Namespaced host kind: the host's plain `sidechat` kind belongs to the
      // official side-conversation plugin when it is installed, and a second
      // extension implementation of one kind is rejected by the host.
      nativeKind: SIDECHAT_NATIVE_KIND,
      // The page mode is a user preference: the shared page (today's default)
      // keeps the host's one-page identity, while "one page per thread" opts
      // into independent native occurrences. A predicate keeps the native
      // registration and service dedupe in step with the settings write.
      multiple: () => {
        const service = ctx.get('betterSidebar')
        return service !== undefined && sidechatTabsModeOf(service.getSnapshot().prefs) === 'multiple'
      },
      title: () => t('sideChat'),
      description: () => t('guideDescSidechat'),
      icon: sidechatTabIcon,
      // The host's New terminal guide stays at 20; keep the other pages before it.
      order: 15,
      // Codex-style: EVERY side conversation is its own tab. A plain open
      // mints a fresh tab flagged `autoCreate` (the view creates the EMPTY
      // thread on mount); a thread switch from the header menu parks the
      // target id for a deterministic `sidechat:<threadId>` reattach tab.
      createTab: () => {
        const threadId = consumeSidechatSeed()
        if (threadId !== undefined) {
          return {
            tab: {
              id: `sidechat:${threadId}`,
              type: 'sidechat',
              title: t('sideChat'),
              meta: { threadId },
            },
          }
        }
        return {
          tab: {
            id: `sidechat:new-${freshId()}`,
            type: 'sidechat',
            title: t('sideChatUntitled'),
            meta: { autoCreate: true },
          },
        }
      },
      // One tab per thread: an already-open thread focuses instead of
      // duplicating; unbound fresh tabs never dedupe (each mints its own).
      dedupeKey: (tab) => sidechatThreadIdOf(tab),
      // A bound thread is archived on close, then its live agent is released.
      // Saving a copy first is the header's existing "save as new session";
      // that action (and the explicit archive control) is unchanged. An
      // unbound fresh tab has no session, so close cleans nothing up.
      onClose: (tab) => {
        const threadId = sidechatThreadIdOf(tab)
        if (threadId !== undefined) releaseSidechat(threadId)
      },
      // The composer's submit gesture (Enter vs Cmd/Ctrl+Enter) is a
      // plugin-owned setting: a select row under the side-chat card's gear in
      // the Side card settings page, persisted in
      // `pluginSettings.sidechat` — the feature-scoped seam, so no host
      // PrefsSchema field is involved. `SideChatTab` reads it live, and
      // `defaultValue` keeps the row honest before the first write (a fresh
      // document has no blob, while the composer already sends on Enter).
      settings: {
        pluginToggles: [{
          key: SIDECHAT_TABS_SETTING,
          type: 'select',
          defaultValue: SIDECHAT_TABS_DEFAULT,
          title: () => t('settingsSidechatTabsTitle'),
          desc: () => t('settingsSidechatTabsDesc'),
          options: [
            {
              value: 'single',
              title: () => t('settingsSidechatTabsSingle'),
              desc: () => t('settingsSidechatTabsSingleDesc'),
            },
            {
              value: 'multiple',
              title: () => t('settingsSidechatTabsMultiple'),
              desc: () => t('settingsSidechatTabsMultipleDesc'),
            },
          ],
        }, {
          // Which engine backs a new side conversation. The official engine is
          // the host's own fork-at-the-latest-turn flow, rendered in the
          // official plugin's tab — so the row only exists while that plugin is
          // installed (a `when` row disappears with it, and an unknown stored
          // value still reads as the subagent default).
          key: SIDECHAT_ENGINE_SETTING,
          type: 'select',
          defaultValue: SIDECHAT_ENGINE_DEFAULT,
          when: () => officialSidechatInstalled(ctx),
          title: () => t('settingsSidechatEngineTitle'),
          desc: () => t('settingsSidechatEngineDesc'),
          options: [
            {
              value: 'subagent',
              title: () => t('settingsSidechatEngineSubagent'),
              desc: () => t('settingsSidechatEngineSubagentDesc'),
            },
            {
              value: 'official',
              title: () => t('settingsSidechatEngineOfficial'),
              desc: () => t('settingsSidechatEngineOfficialDesc'),
            },
          ],
        }, {
          key: SIDECHAT_SUBMIT_KEY_SETTING,
          type: 'select',
          defaultValue: SIDECHAT_SUBMIT_KEY_DEFAULT,
          title: () => t('settingsSidechatSubmitKeyTitle'),
          desc: () => t('settingsSidechatSubmitKeyDesc'),
          options: [
            {
              value: 'enter',
              title: () => t('settingsSidechatSubmitEnter'),
              desc: () => t('settingsSidechatSubmitEnterDesc'),
            },
            {
              value: 'mod-enter',
              title: () => t('settingsSidechatSubmitModEnter'),
              desc: () => t('settingsSidechatSubmitModEnterDesc'),
            },
          ],
        }],
      },
      component: SideChatTab,
    },
    {
      // The bottom workbench's terminal (#774). NOT the host's right-Sidebar
      // terminal: the plugin owns no PTY, this page is a self-drawn xterm
      // driven by the host's session-scoped terminal service
      // (src/client/terminal-client.ts), and the two terminals are separate
      // processes on purpose. `bottomOnly` is what keeps this type out of the
      // host's guide — a second "Terminal" capsule there would be the
      // shadowing the mount lane pins as absent.
      id: 'terminal-bottom',
      title: () => t('terminal'),
      description: () => t('guideDescTerminal'),
      icon: terminalTabIcon,
      // Below the host-facing pages (10..18) and above the hidden diff
      // tab: the terminal is a secondary tool, but a visible menu row.
      order: 40,
      bottomOnly: true,
      // Multiple bottom terminals per session workbench (#774 follow-up).
      // Dropping the old `single: true` is the whole point: each open now
      // MINTS its own tab (unique id + `meta.terminalInstance`), so the +
      // menu stacks as many live shells as the host grants slots for, and
      // two tabs never share one host process (terminal-client.ts keys the
      // host binding by instance+run).
      createTab: () => ({
        tab: {
          id: `terminal-bottom:${freshId()}`,
          type: 'terminal-bottom',
          title: t('terminal'),
          meta: { [INSTANCE_FIELD]: freshId() },
        },
      }),
      // The service is probed, never injected (it is absent on deployments
      // without the host terminal controller): a missing service shows a
      // disabled menu row instead of a terminal that cannot start.
      available: (ctx) => webTerminals(ctx) !== undefined,
      // The bottom terminal never declares a title override: the tab strip
      // reads the descriptor's own title.
      component: LazyTerminalBottom,
      // Unmounting the view deliberately leaves the shell running (the host's
      // "a view survives DOM unmount" contract, and what makes a reload
      // reattach), so closing the TAB is the only thing that ends the process
      // — without it every closed bottom terminal would hold one of the host's
      // per-session terminal slots forever.
      onClose: (tab, scope) => {
        // Every close path resolves a scope (the type makes it required), so
        // this guard should be unreachable. It returns instead of substituting
        // `''` for a missing one because an empty session id is the ONE option
        // that is worse than doing nothing: the host would look the terminal up
        // in a session that does not exist, no-op, and leave the shell running
        // — invisibly holding a per-session terminal slot for the page's life.
        const sessionId: string | undefined = scope?.sessionId
        if (sessionId === undefined || sessionId === '') return
        closeBottomTerminal(ctx, tab, sessionId)
      },
    },
    {
      id: 'diff',
      title: () => t('changes'),
      icon: changesTabIcon,
      order: -1,
      hidden: true,
      dedupeKey: (tab) => tab.id,
      component: ({ scope, tab }) => (
        tab.diff === undefined ? null
          : <DiffTab scope={scope} diff={tab.diff} />
      ),
    },
  ]
}

/**
 * Shared "Side card" preference vocabulary (types + constants), consumed by
 * BOTH halves: the host registers the schemastery schema over these values
 * (config.ts) and the client reads/writes them through the settings RPC
 * (client/prefs.ts, client/SideCardSection.tsx). Kept free of schemastery so
 * the browser bundle never pulls the schema runtime in.
 */

/** The user-settings namespace holding the side card preferences. */
export const SIDEBAR_PREFS_NS = 'dsh-better-sidebar'

/** User-facing side card preferences. */
export interface SidebarPrefs {
  /**
   * Whether the sidebar auto-activates the Tasks page when the current
   * conversation spawns a new subagent.
   */
  autoOpenSubagent: boolean
  /**
   * Whether the sidebar auto-activates the Tasks page containing the
   * background-jobs section when a NEW job appears for the current
   * conversation (any new job id, not just the first one).
   */
  autoOpenJobs: boolean
  /**
   * Whether a column that the background auto-activation expanded is handed
   * back once the conversation's own activity has settled: after its live
   * jobs and running direct subagents are gone and stay gone for
   * `AUTO_COLLAPSE_IDLE_MS`, that column is collapsed again (its tab stays
   * open). Only the column the plugin itself opened is owned — one the reader
   * had already expanded is never touched, and neither is the narrow-viewport
   * park.
   */
  autoCollapseAfterIdle: boolean
  /**
   * The Tasks page's default presentation: the workflow graph canvas or the
   * classic indentation tree (the in-page toggle still flips it ad hoc).
   */
  tasksViewMode: 'graph' | 'tree'
  /** Automatically fold settled leaf tasks (agents without child agents). */
  tasksAutoFoldSettled: boolean
  /** Aggregate a fully settled branch independently of the settled-leaf switch. */
  tasksAutoFoldBranches: boolean
  /** Aggregate idle teammates when at least three are idle. */
  tasksAutoFoldIdle: boolean
  /**
   * Collapse the jobs drawer when the agent count reaches eight; manual
   * toggling remains available.
   */
  jobsAutoCollapse: boolean
  /**
   * MOBILE ADAPTATION (narrow viewports, `isNarrowWidth`): while the viewport
   * is narrow, do not auto-activate the Tasks page for background activity —
   * it suppresses BOTH triggers (`autoOpenSubagent` and `autoOpenJobs`) at
   * once, because on a phone the takeover costs the whole screen. The two
   * individual switches keep their own meaning on wide viewports.
   */
  mobileNoAutoOpen: boolean
  /**
   * MOBILE ADAPTATION (narrow viewports): open the Tasks page in the classic
   * TREE by default instead of the workflow graph — a narrow screen cannot
   * show a layered graph legibly, while the tree's indentation still reads.
   * It only picks the DEFAULT: the in-page view toggle still flips this
   * session's page ad hoc, and `tasksViewMode` keeps deciding on wide
   * viewports.
   */
  mobileDefaultTree: boolean
  /**
   * Whether the model-facing `sidebar_open` tool is injected into the
   * model's toolset — one tool that lets the model actively open a local
   * file, a local folder (as a tree rooted there), or an HTTP(S) page in
   * the calling session's sidebar. Off by default: the feature stays
   * dormant until the user explicitly enables it in the side card settings.
   */
  agentOpenTools: boolean
  /**
   * Whether the editor tab runs in merged mode: a path input replaces the
   * plain header and a toggleable file-tree panel (with a global name
   * search) docks at the tab's right edge. Off by default; on makes a tree
   * click switch the open file in place (same tab id and meta) instead of
   * opening another window. The switch lives under the editor card's gear in
   * the Side card settings.
   *
   * This no longer seeds anything: since the plugin's own right panel was
   * retired (the host owns the right column and its tab list), a brand-new
   * session starts with no tab at all, and the host's start page — which this
   * plugin takes over — is what the first open lands on. See `guideTakeover`.
   */
  editorExplorer: boolean
  /**
   * Whether the `code` editor paints its uncommitted changes the way VS Code
   * does (issue #212): the line number takes the tone of its change, a thin
   * colored bar sits at the left of the numbers, and hovering a line shows
   * that line's blame as a plain-text tooltip. On by default — there is ONE
   * switch for the whole feature (no per-part toggles: no author / hash /
   * date / summary switches, no end-of-line widget).
   */
  editorGitGutter: boolean
  /**
   * VS Code `files.exclude`-style glob patterns (the editor card's gear
   * popup manages the list): matched entries are REMOVED from the file tree
   * and the name search entirely — dot-prefixed rows otherwise render
   * dimmed as usual. Supported shapes: a bare name
   * (`Thumbs.db`) at any depth, a cwd-anchored path (`build/out`), a
   * doublestar head for any depth (doublestar + slash + name), and `*` /
   * `?` wildcards.
   * Excluded entries never block the breadcrumb fold either (the host probe
   * and the listing share the one compiled matcher).
   */
  explorerExclude: string[]
  /**
   * Free-form CSS injected into the page (last in the cascade, so it can
   * override the plugin's styles; use `!important` to override JS-written
   * inline CSS variables). The escape hatch for anything the settings rows
   * do not cover — applied whenever it is non-empty.
   */
  customCss: string
  /**
   * Whether the HTML previewer drops its sandboxed iframe. Sandbox ON (the
   * default) renders previewed HTML in an opaque-origin iframe that cannot
   * touch the GUI; turning it OFF runs the previewed page with the GUI's
   * own origin — full read/write access to session files and internal
   * APIs. Only for trusted local content; the setting copy warns.
   */
  htmlViewerNoSandbox: boolean
  /**
   * Whether a newly opened HTML preview starts UNSANDBOXED (the per-surface
   * temporary unlock pre-applied). Off by default: previews open sandboxed
   * and the status row offers the one-tap unlock; when on, previews open
   * in the red unsandboxed state and the status row offers a one-tap
   * restore for the current file.
   */
  htmlViewerDefaultUnsafe: boolean
  /**
   * Clue source enable switches, keyed by source id (`'builtin.files'`,
   * `'my-plugin:docs'`). An ABSENT key means ENABLED — only an explicit
   * `false` turns a source off (its browse and @ entries hide, it is not
   * auto-listed/searched, and S5 stops auto-injecting it). Already stored
   * references stay readable: a disabled source is a presentation switch, not
   * an access or deletion operation. Re-enabling restores the previous pins
   * and bindings.
   */
  clueSourcesEnabled: Record<string, boolean>
  /**
   * Per-source @-mention switches, keyed by source id. An ABSENT key means
   * enabled. This only controls the composer's @ candidate list; it never
   * hides a Tab or refuses an explicit read. When a source is disabled the
   * effective mention state is off regardless of this map, whose stored value
   * is preserved for when the source is re-enabled.
   */
  clueSourcesMentionEnabled: Record<string, boolean>
  /**
   * The global @ switch for the local clue-pack library. ON by default (an
   * absent value means true); it controls only the composer candidates, not
   * pack browsing or explicit references.
   */
  cluePacksMentionEnabled: boolean
  /**
   * Per-tab enable switches, keyed by tab descriptor id (`'explorer'`,
   * `'my-plugin:db'`). An ABSENT key means enabled — only an explicit
   * `false` disables a tab type (hidden from the + menu, `openTab` refuses,
   * and derived flows like subagent auto-open / agent-terminal tabs stop).
   * Already-open tabs of a disabled type keep rendering (closing one
   * prevents reopening), matching the "existing conversations keep their
   * own layouts" rule.
   */
  tabsEnabled: Record<string, boolean>
  /**
   * Per-viewer enable switches, keyed by file viewer descriptor id
   * (`'image'`, `'my-plugin:csv'`). An ABSENT key means enabled; a disabled
   * viewer is skipped by `matchFileViewer` so files fall through to the
   * next matching viewer (or the download button when none match).
   */
  viewersEnabled: Record<string, boolean>
  /**
   * Plugin-owned settings blobs (v0.12.0+), keyed by descriptor id: each
   * registered tab/viewer that declares `settings.pluginToggles` (or writes
   * through `settings.render`'s `updatePluginSetting`) persists its values
   * here — an open map, so third-party keys need no host PrefsSchema field.
   * Values are JSON-serializable (the row controls produce strings /
   * numbers / booleans; custom panels are responsible for their own).
   */
  pluginSettings: Record<string, Record<string, unknown>>
  /**
   * Maximum number of rows the native start page draws before the overflow
   * collapses into its "More" card. The wide layout puts two cards on a row
   * and a narrow one puts one; the minimum is a single row and there is no
   * upper bound (a huge value simply never overflows).
   */
  guideRows: number
  /**
   * Explicit start-page order, as `providerId::entryId` keys (the host guide
   * card identity). Keys absent from this list follow in registration order;
   * keys that no longer exist are ignored. Empty means "registry order".
   */
  guideOrder: string[]
  /**
   * Start-page visibility overrides keyed by `providerId::entryId`. An absent
   * key means VISIBLE, so old documents need no migration and a newly
   * registered entry shows by default. `false` hides the card from the start
   * page only: the tab type stays registered, and shortcuts, resource opens
   * and already-open tabs are untouched.
   */
  guideHidden: Record<string, boolean>
  /**
   * Where the start-page grid sits when it is shorter than the pane: vertically
   * centered (default) or pinned to the top. When the grid is taller than the
   * pane it always scrolls from the top.
   */
  guideAlign: 'center' | 'top'
  /**
   * Whether the plugin replaces the host's shipped guide body. On by default;
   * off restores the host's own start page while every other plugin feature
   * stays exactly as it is.
   */
  guideTakeover: boolean
}

// ── Side-chat composer preferences ──────────────────────────────────────────
//
// The composer's submit gesture is a FEATURE-scoped preference, so it rides the
// feature's own plugin-owned settings blob
// (`pluginSettings['sidechat']`) instead of adding a top-level field: that is
// the seam the settings page already renders for a tab descriptor
// (`settings.pluginToggles`) and persists through the same settings route, with
// no host PrefsSchema field needed. The vocabulary lives here (and not in the
// client keymap module) because `prefs.ts` validates it — see
// `parseSidechatSubmitKey` and `parsePrefs`.

/** The side-chat tab descriptor id; also the key of its settings blob. */
export const SIDECHAT_PREFS_ID = 'sidechat'

/** The plugin-owned setting key holding the native page mode. */
export const SIDECHAT_TABS_SETTING = 'tabs'

/** Whether side chats share one native page or each thread gets its own. */
export type SidechatTabsMode = 'single' | 'multiple'

/** Pages every document that never chose a mode gets: today's shared page. */
export const SIDECHAT_TABS_DEFAULT: SidechatTabsMode = 'single'

/**
 * Validate one stored page-mode value. Anything that is not a known mode (an
 * absent value, a hand-edited document) falls back to the shared page, so a
 * bad preference can never make a plain + -> Side Chat open vanish.
 * @param value - the raw stored value.
 * @returns a known side-chat page mode.
 */
export function parseSidechatTabsMode(value: unknown): SidechatTabsMode {
  return value === 'multiple' ? 'multiple' : SIDECHAT_TABS_DEFAULT
}

/** The plugin-owned setting key holding which engine backs a side conversation. */
export const SIDECHAT_ENGINE_SETTING = 'engine'

/**
 * How a side conversation is backed:
 * - `subagent` — the plugin's own continuable subagent thread, seeded with the
 *   parent's log at the moment of the click (the historic behavior);
 * - `official` — the host's own fork-at-the-latest-completed-turn flow, opened
 *   in the official Side chat tab. Only offered while the official
 *   `@deepseek-ai/dsh-client-ui-sidechat` plugin is installed.
 */
export type SidechatEngine = 'subagent' | 'official'

/** The engine every document that never chose one gets. */
export const SIDECHAT_ENGINE_DEFAULT: SidechatEngine = 'subagent'

/**
 * Normalize a stored engine preference. Anything that is not the official
 * mode (an absent value, a hand-edited document, an older release's blob)
 * falls back to the plugin's own subagent threads.
 * @param value - the raw stored value.
 * @returns a known side-chat engine.
 */
export function parseSidechatEngine(value: unknown): SidechatEngine {
  return value === 'official' ? 'official' : SIDECHAT_ENGINE_DEFAULT
}

/** The plugin-owned setting key holding the composer's submit gesture. */
export const SIDECHAT_SUBMIT_KEY_SETTING = 'submitKey'

/** Which gesture submits a side-chat message. */
export type SidechatSubmitKey = 'enter' | 'mod-enter'

/** The submit key every document that never chose one gets (host semantics). */
export const SIDECHAT_SUBMIT_KEY_DEFAULT: SidechatSubmitKey = 'enter'

/**
 * Validate one stored submit-key value. Anything that is not a known mode (an
 * absent value, a legacy string, a hand-edited document) falls back to the
 * default, so a bad preference can never wedge the composer.
 * @param value - the raw stored value.
 * @returns a known submit-key mode.
 */
export function parseSidechatSubmitKey(value: unknown): SidechatSubmitKey {
  return value === 'mod-enter' ? 'mod-enter' : SIDECHAT_SUBMIT_KEY_DEFAULT
}

/** The clue tab descriptor id; also the key of its settings blob. */
export const CLUE_PREFS_ID = 'clues'

/** The plugin-owned setting key holding the default window presentation. */
export const CLUE_WINDOW_SURFACE_SETTING = 'windowSurface'

/** Where clue content windows open by default. */
export type ClueWindowSurface = 'sidebar' | 'floating'

/** Default clue window presentation (docked in the right sidebar when available). */
export const CLUE_WINDOW_SURFACE_DEFAULT: ClueWindowSurface = 'sidebar'

/** Normalize a stored clue window surface preference. */
export function parseClueWindowSurface(value: unknown): ClueWindowSurface {
  return value === 'floating' ? 'floating' : CLUE_WINDOW_SURFACE_DEFAULT
}

// ── Timeline official-tab takeover preferences ──────────────────────────────

/** The Timeline feature's plugin-owned settings key under `pluginSettings`. */
export const TIMELINE_PREFS_ID = 'timeline'

/** Whether Better Sidebar covers the official Timeline tab body. */
export const TIMELINE_TAKEOVER_SETTING = 'takeover'
export const TIMELINE_TAKEOVER_DEFAULT = true

/** Auto-fold aggressiveness for completed Timeline tasks (`stage` = highest). */
export const TIMELINE_FOLD_LEVEL_SETTING = 'foldLevel'
export type TimelineFoldLevel = 'stage' | 'leaf' | 'none'
export const TIMELINE_FOLD_LEVEL_DEFAULT: TimelineFoldLevel = 'stage'

/** Legacy boolean key kept for backward-compatible pref reads. */
export const TIMELINE_AUTO_FOLD_DONE_SETTING = 'autoFoldDone'

/** Normalize a stored Timeline takeover flag (absent or non-false = enabled). */
export function parseTimelineTakeover(value: unknown): boolean {
  return value !== false
}

/** Normalize a stored Timeline fold level (defaults to highest-level `'stage'`). */
export function parseTimelineFoldLevel(value: unknown, legacyAutoFoldDone?: unknown): TimelineFoldLevel {
  if (value === 'stage' || value === 'leaf' || value === 'none') return value
  if (legacyAutoFoldDone === false) return 'none'
  return TIMELINE_FOLD_LEVEL_DEFAULT
}

/** The stock exclude list (VS Code ships a similar files.exclude default). */
export const EXPLORER_EXCLUDE_DEFAULTS: readonly string[] = ['.DS_Store', 'Thumbs.db']

/** Fallback prefs used whenever the settings document is unreachable or malformed. */
export const SIDEBAR_PREFS_DEFAULTS: SidebarPrefs = {
  autoOpenSubagent: true,
  autoOpenJobs: true,
  autoCollapseAfterIdle: false,
  tasksViewMode: 'graph',
  tasksAutoFoldSettled: true,
  tasksAutoFoldBranches: true,
  tasksAutoFoldIdle: true,
  jobsAutoCollapse: true,
  // Both mobile adaptations are ON by default: a phone is the case they exist
  // for, and each one only ever changes what happens on a NARROW viewport.
  mobileNoAutoOpen: true,
  mobileDefaultTree: true,
  agentOpenTools: false,
  editorExplorer: false,
  editorGitGutter: true,
  explorerExclude: [...EXPLORER_EXCLUDE_DEFAULTS],
  customCss: '',
  htmlViewerNoSandbox: false,
  htmlViewerDefaultUnsafe: false,
  clueSourcesEnabled: {},
  clueSourcesMentionEnabled: {},
  cluePacksMentionEnabled: true,
  tabsEnabled: {},
  viewersEnabled: {},
  pluginSettings: {},
  // Six rows: on a wide pane that is twelve card slots (the current set of
  // native entries fits without a "More" card), while a narrow pane still
  // scrolls through six. The value is a maximum, not a fixed height.
  guideRows: 6,
  guideOrder: [],
  guideHidden: {},
  guideAlign: 'center',
  guideTakeover: true,
}

// ── Clue preference semantics (absent = ON) ────────────────────────────────
//
// The three clue switches live in the shared prefs object but are read from
// BOTH halves (host-side S5/S8 and the client's clue face), so their "missing
// entry means ON" rule is stated once here instead of being re-derived at each
// call site.

/** Whether one clue source is enabled (an absent entry means ON). */
export function isClueSourceEnabled(prefs: SidebarPrefs, sourceId: string): boolean {
  return prefs.clueSourcesEnabled[sourceId] !== false
}

/** Whether one clue source contributes @ candidates (absent = ON). */
export function isClueSourceMentionEnabled(prefs: SidebarPrefs, sourceId: string): boolean {
  return prefs.clueSourcesMentionEnabled[sourceId] !== false
}

/** Whether the local pack library contributes @ candidates (absent = ON). */
export function isCluePacksMentionEnabled(prefs: SidebarPrefs): boolean {
  return prefs.cluePacksMentionEnabled !== false
}

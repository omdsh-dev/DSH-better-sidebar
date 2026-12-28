import type { Context, SidebarJobView, SidebarSessionList } from '../../shared/context-types.ts'
import type { SidebarStore } from './state.ts'
/**
 * Host-feed subscriptions (extracted from sidebar.tsx, behavior identical):
 * the WebSocket push (agent opens) and the session-list / job-list driven
 * auto-activation triggers (subagent, background jobs, topology
 * jump-back). All of it reacts to the host's live feeds for the CURRENT
 * session; the sidebar shell only consumes the returned jump-back ref.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../locales/index.ts'
import { mountedSessionId } from '../native/surface.ts'
import { isSessionActivityIdle } from '../tasks/host-activity.ts'
import { clientJobs, useJobsSnapshot } from '../tasks/jobs-client.ts'
import { detectNewDirectSubagent } from '../tasks/subagent-detect.ts'
import { detectNewJob } from '../tasks/subagent-jobs.ts'
import { isNarrowWidth } from './breakpoints.ts'
import { hostWebSocketUrl } from './host-route-url.ts'

/**
 * Application-level heartbeat interval (ms) for the agent-opens socket. The
 * browser WebSocket API cannot emit protocol-level pings and an idle socket
 * carries no bytes at all, so a load balancer's idle/send timeout closes it
 * (ALB: 60 s by default, 300 s ceiling). A data frame well below those
 * thresholds keeps the connection alive; the host registers no `message`
 * listener, so an unknown frame is ignored.
 */
const HEARTBEAT_INTERVAL_MS = 20_000

/** Heartbeat payload: `kind` is not file/folder/url, so the host ignores it. */
const HEARTBEAT_FRAME = '{"kind":"ping"}'

/** First reconnect delay (ms); doubles per consecutive failure. */
const RECONNECT_BASE_MS = 2_000

/** Ceiling for the exponential reconnect backoff (ms). */
const RECONNECT_MAX_MS = 30_000

/**
 * Subagent auto-open debounce (ms). The host delivers a new child's origin
 * and its title in SEPARATE frames: a Side Chat thread's first visible
 * frame still shows a fallback title (no 'Side: ' prefix), so an immediate
 * 0→N decision mistakes it for a genuine subagent and pops the task page.
 * The trigger therefore re-evaluates against the live snapshot once the
 * title frame has had time to land.
 */
const AUTO_OPEN_DEBOUNCE_MS = 500

/**
 * How long a conversation's activity has to STAY settled before the column
 * the background auto-activation opened is handed back (ms). The grace window
 * is what keeps a burst of work — a job that ends and a subagent that starts
 * a moment later — from folding the column between two waves.
 */
const AUTO_COLLAPSE_IDLE_MS = 3_000

/**
 * Which column the plugin opened, so it hands back exactly that one: the
 * session, the pane hosting it (`dock` — the column `toggleExpanded` folds;
 * a `float` pane is the reader's own detached page), and the tab that was
 * activated in it. Read from the host's `commandTarget`, which is the ONLY
 * authority on the binding: the plugin cannot infer the pane or tab id it
 * just landed in.
 */
interface AutoCollapseTarget {
  readonly sessionId: string
  readonly host: 'dock' | 'float'
  readonly tabId: string | undefined
}

/**
 * The native column's public face, as this module reaches it. Every reader
 * acts on the session whose surface is MOUNTED (the controller reads its
 * binding), which is why both gates below are gated on the target session
 * being the on-screen one.
 */
interface NativeColumnFace {
  isExpanded?: () => boolean
  toggleExpanded?: () => void
  /**
   * The active tab of the active pane (`ISidebarRight.active`): which page the
   *  reader is looking at. Absent on a host older than the reader gate.
   */
  active?: () => { id?: string, kind?: string } | undefined
  /**
   * The host's own binding for the column it would act on (`commandTarget`):
   *  the session, pane host, and active tab id. Absent on an older host.
   */
  commandTarget?: (element?: Element | null) => AutoCollapseTarget | undefined
  /** Whether that binding still describes the same mounted column. */
  isTargetCurrent?: (target: AutoCollapseTarget) => boolean
}

/**
 * Activate the Tasks page (the `subagent` tab type) in DSH's native right
 * Sidebar — the landing the two auto-open switches promise: the right column
 * IS the sidebar the user means, while the plugin's own bottom workbench only
 * serves its own flows (its `+` menu and the first-expansion terminal). Every
 * other open in this plugin already lands there, so a `target: 'bottom'` here
 * puts the Tasks page in the bottom bar instead.
 *
 * A background activation must not take over a narrow viewport: below 768px
 * the host draws that column FULLSCREEN, so the tab is placed and the column
 * is put back to collapsed — parked, waiting behind the expand control,
 * instead of covering the chat. The host expands on every open
 * (`openContent` plans `setExpanded(true)`) and offers no option to suppress
 * it, hence the read-then-restore pair: both commits land in one React batch,
 * so the column never renders the intermediate state. The viewport is read
 * when the activation FIRES (the debounced subagent trigger included), so a
 * resize while arming is honoured.
 *
 * A background activation must not replace the page the reader is on either,
 * on ANY viewport: the host's open focuses what it opens, so "activate" means
 * "take the column over", and doing that while the reader is in a document
 * (a file, a diff, a side chat) throws their page out of view on every new
 * subagent / background job — the one thing a DELAYED trigger may never do.
 * The gate is the wide-viewport twin of the park below and asks the same
 * question — is the column in use? — of the same session: a COLLAPSED column
 * shows nothing, so its tabs may be re-pointed freely (that is where the two
 * switches still land, and where the narrow park keeps them), while an
 * EXPANDED one showing a page other than the Tasks page is in use and is left
 * alone. A column already on the Tasks page is re-focused in place as before
 * (single-instance semantics make it a no-op).
 *
 * Leaving it at that would DROP the event: the page the background work
 * belongs to must still be created, it just may not take the column over.
 * So a gated activation opens the same page with `reveal: false` — the host
 * has no unfocused open (`openContent` expands the column and activates the
 * page it places; `revealIfOpened: false` only permits duplicate resources),
 * so the native surface snapshots the reader's active tab and focuses it back
 * right after the host has placed the page — including when the page was
 * already open and the host re-focused it. The activation also marks the tab
 * type unread, which is the dot the reader follows to it later. The two
 * halves are one change: without the dot the tab would be created invisibly,
 * and without the open there would be nothing for the dot to point at.
 *
 * @param ctx - the client context (`ctx.sidebarRight` + `ctx.betterSidebar`).
 * @param store - the plugin store (the unread dot lives in the session state).
 * @param sessionId - the session the feed reports the activity for.
 * @param options.background - `true` for background activity (refuses a
 *   column the reader is using, parks on narrow viewports); `false` for the
 *   explicit topology jump-back, which is a user gesture and always leaves the
 *   column as the host expanded it.
 * @returns the column this activation OPENED and may therefore hand back
 *   later (the opt-in auto-collapse), or `undefined` when the plugin owns
 *   nothing here: a gated (dot-only) activation, a narrow park, a jump-back,
 *   or a column the reader had already expanded.
 */
function activateTasksPage(
  ctx: Context,
  store: SidebarStore,
  sessionId: string,
  options: { background: boolean, owned?: AutoCollapseTarget },
): AutoCollapseTarget | undefined {
  const column = ctx.get('sidebarRight') as unknown as NativeColumnFace | undefined
  // The face acts on the MOUNTED session: both gates below are only meaningful
  // (and only safe) when the activation targets the one on screen. "On screen"
  // is the native surface's own mounted seat — the session list has no
  // current-session field — and an absent seat (a global panel, or a host
  // without the feed) reads as "not this session": the plugin then leaves the
  // column alone rather than reading or toggling one it is not drawing.
  const onScreen = mountedSessionId(ctx) === sessionId
  // Do not take over the page the reader is looking at (see the docblock).
  if (options.background && onScreen && column?.isExpanded?.() === true) {
    const shown = column.active?.()
    // Opening the same page again is a navigation in DSH, invalidating the
    // captured target even though the Tasks page stayed put. If the plugin
    // still owns this page there is nothing for a second wave to reveal.
    const owned = options.owned
    if (owned?.sessionId === sessionId && shown?.kind === 'subagent' && shown.id === owned.tabId
      && column.isTargetCurrent?.(owned) === true) {
      return undefined
    }
    if (shown !== undefined && shown.kind !== 'subagent') {
      // The page is still created — the event is never dropped — but it lands
      // in the background and raises the dot instead of the column.
      ctx.get('betterSidebar')?.openTab({
        type: 'subagent',
        title: t('subagent'),
        reveal: false,
      })
      // The dot belongs to the session the work is in, which is the current
      // one (the gate above proved this seat is the mounted session).
      store.markUnread('subagent')
      return undefined
    }
  }
  const wasCollapsed = column?.isExpanded?.() === false
  const park = options.background
    && onScreen
    && isNarrowWidth(window.innerWidth)
    // Only a column the user had COLLAPSED is put back: an expanded one is in
    // use, and closing it under the user would be worse than the takeover.
    && wasCollapsed
  ctx.get('betterSidebar')?.openTab({
    type: 'subagent',
    title: t('subagent'),
  })
  if (park)
    column?.toggleExpanded?.()
  // Ownership is only ever taken for a column this call pulled open on a wide
  // viewport: the park is waiting behind the reader's own expand control, and
  // a column that was already expanded belongs to whoever expanded it.
  if (!options.background || !onScreen || park || !wasCollapsed)
    return undefined
  if (column?.isExpanded?.() !== true)
    return undefined
  const target = column.commandTarget?.(null)
  // `active()` reports the pane the column is showing, which may be a floated
  // page, while `toggleExpanded` folds the DOCK: the target must be the dock
  // pane of THIS session showing the very tab this call activated.
  if (target?.host !== 'dock' || target.sessionId !== sessionId)
    return undefined
  return target.tabId === column.active?.()?.id
    ? target
    : undefined
}

export function useHostFeeds(feeds: {
  ctx: Context
  store: SidebarStore
  sessionList: SidebarSessionList
  sessionId: string | undefined
}): { subagentJumpRef: { current: string | undefined } } {
  const { ctx, store, sessionList, sessionId } = feeds

  /**
   * The column the background auto-activation opened and has not handed back
   * yet, plus the opt-in that governs whether it ever will. State (not a ref)
   * because the deadline effect below must re-run when ownership is taken at
   * an otherwise identical render.
   */
  const [autoCollapseTarget, setAutoCollapseTarget] = useState<AutoCollapseTarget | undefined>()
  const autoCollapseEnabled = store.getPrefs().autoCollapseAfterIdle
  // A queued subagent debounce reads whichever activation owns the pane
  // when it fires, not the one that owned it when that timer was created.
  const ownedTarget = useRef(autoCollapseTarget)
  useEffect(() => { ownedTarget.current = autoCollapseTarget }, [autoCollapseTarget])

  /**
   * Agent opens push: subscribe to the host's `sidebar_open` requests for
   * this session (the model actively opens a file / folder / HTTP(S) page).
   * The host pushes one JSON request per open; the sidebar routes it to the
   * matching built-in tab: a file opens in the editor (per-path dedupe), a
   * folder opens a file window whose tree is rooted at the folder
   * (`meta.dir`), and a URL opens in DSH's own browser tab type. The effect
   * owns the connection for as long as the session is shown: an application
   * heartbeat keeps an idle socket alive past a load balancer's idle/send
   * timeout, and a dropped socket reconnects forever with a bounded
   * exponential backoff. A connection that stays up (or delivers a frame) ends
   * the consecutive-failure series, so unrelated drops never accumulate into a
   * permanent stop. The host queue keeps undelivered requests and replays them
   * on the first attach, so a refresh or a session switch lands the opens the
   * model queued while no view was connected.
   * While the side-card setting is off, pushes are ignored as a defensive
   * gate — the host already unregisters the tool and drains the queue.
   */
  useEffect(() => {
    if (sessionId === undefined)
      return
    let socket: WebSocket | null = null
    let retry: number | undefined
    let heartbeat: number | undefined
    let openedAt: number | undefined
    let closed = false
    let failures = 0
    const stopHeartbeat = (): void => {
      window.clearInterval(heartbeat)
      heartbeat = undefined
    }
    const connect = (): void => {
      if (closed)
        return
      const url = hostWebSocketUrl('sidebar/ws/agent-opens')
      url.search = new URLSearchParams({ sessionId }).toString()
      socket = new WebSocket(url.toString())
      socket.onopen = () => {
        openedAt = Date.now()
        stopHeartbeat()
        heartbeat = window.setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN)
            socket.send(HEARTBEAT_FRAME)
        }, HEARTBEAT_INTERVAL_MS)
      }
      socket.onmessage = (event) => {
        // A frame from the host proves the socket is live, so it ends the
        // consecutive-failure series even if the socket drops right after.
        failures = 0
        openedAt = undefined
        if (typeof event.data !== 'string')
          return
        try {
          const request = JSON.parse(event.data) as { kind?: unknown, target?: unknown, title?: unknown }
          if (request === null || typeof request !== 'object')
            return
          if (request.kind !== 'file' && request.kind !== 'folder' && request.kind !== 'url')
            return
          if (typeof request.target !== 'string' || request.target === '')
            return
          if (store.getPrefs().agentOpenTools !== true)
            return
          const scope = { sessionId }
          const title = typeof request.title === 'string' && request.title !== ''
            ? request.title
            : undefined
          if (request.kind === 'url') {
            // DSH's own browser tab type (absent from the plugin's registry
            // since 0.20.0); an unregistered kind throws, so the agent-open
            // path degrades to doing nothing rather than breaking the push.
            try {
              ctx.get('sidebarRight')?.openTab('browser', {
                params: { url: request.target },
              })
            }
            catch {
              // Host without a browser tab type: nothing to open into.
            }
          }
          else if (request.kind === 'folder') {
            ctx.get('betterSidebar')?.openTab({
              type: 'editor',
              title,
              path: request.target,
              id: `editor:${request.target}`,
              meta: { dir: true },
            }, scope)
          }
          else {
            ctx.get('betterSidebar')?.openFile(scope, request.target, title)
          }
        }
        catch {
          // Malformed push: ignore (the next push carries its own request).
        }
      }
      socket.onclose = () => {
        if (closed)
          return
        stopHeartbeat()
        // A socket that stayed up past the base delay was a real connection:
        // its drop restarts the series at the base delay instead of inheriting
        // earlier failures, which is what accumulated into a permanent stop.
        const stable = openedAt !== undefined && Date.now() - openedAt >= RECONNECT_BASE_MS
        openedAt = undefined
        failures = stable
          ? 1
          : failures + 1
        // Never permanently stop: a bounded exponential backoff keeps retrying
        // through a long outage instead of requiring a page reload.
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** (failures - 1), RECONNECT_MAX_MS)
        retry = window.setTimeout(connect, delay)
      }
      socket.onerror = () => { socket?.close() }
    }
    // Let effects cleaned up in the same turn cancel before opening a socket.
    retry = window.setTimeout(connect, 0)
    return () => {
      closed = true
      stopHeartbeat()
      window.clearTimeout(retry)
      socket?.close()
    }
  }, [sessionId, ctx, store])

  /**
   * Subagent auto-activation: the moment the current conversation spawns its
   * FIRST direct subagent (a 0 → N transition on the list feed), the "auto
   * open" pref is on, and the Tasks tab type is enabled in settings, activate
   * the Tasks page in DSH's native right Sidebar. Single-instance semantics
   * focus an existing tab in place; a new tab lands in that column and is
   * never duplicated. Landing it EXPANDS the column on wide viewports, while
   * a narrow viewport (where the host draws that column fullscreen) parks the
   * tab instead of taking the screen over — see {@link activateTasksPage},
   * which also refuses a column the reader has expanded onto another page.
   * Switching to a session that already has subagents never triggers — its
   * baseline starts at the current count — so a deliberate layout is never
   * fought.
   *
   * MOBILE: while the viewport is narrow (the plugin's own bracket), the
   * `mobileNoAutoOpen` preference suppresses this takeover entirely — on a
   * phone the Tasks page costs the whole screen, and the reader has not asked
   * for it. The viewport is read when the trigger FIRES, like the park gate.
   *
   * SETTINGS: the store starts on the schema defaults, where BOTH auto-open
   * switches are ON, and only learns the user's values once the boot settings
   * read lands. Until then this trigger refuses to act
   * (`store.isPrefsReady()`): a remote / tablet client can spend seconds on
   * that read, and a session-list transition inside the window used to pop the
   * Tasks page open although the switch was OFF (#923 — measured on a 1024 px
   * tablet with no gesture). The transition is DROPPED, not replayed: after the
   * read lands it no longer describes new work.
   *
   * The decision is DEBOUNCED (AUTO_OPEN_DEBOUNCE_MS): a Side Chat thread
   * is also a subagent-origin child, and its 'Side: ' title lands one frame
   * after its origin — an immediate check would misread that first frame as
   * a new subagent and pop this page on every thread creation. The timer
   * re-evaluates the ORIGINAL baseline against the live snapshot; by then
   * the title filter (isSideThreadSummary) sees the settled label.
   */
  const listBaselineRef = useRef<SidebarSessionList | undefined>(undefined)
  const autoOpenPendingRef = useRef<{ baseline: SidebarSessionList, timer: number } | null>(null)
  useEffect(() => {
    const prev = listBaselineRef.current
    listBaselineRef.current = sessionList
    if (sessionId === undefined || prev === undefined)
      return
    if (autoOpenPendingRef.current !== null)
      return
    if (!detectNewDirectSubagent(prev, sessionList, sessionId))
      return
    const baseline = prev
    const timer = window.setTimeout(() => {
      autoOpenPendingRef.current = null
      if (!detectNewDirectSubagent(baseline, ctx.sessions.list.getSnapshot(), sessionId))
        return
      if (!store.isPrefsReady())
        return
      if (!store.getPrefs().autoOpenSubagent)
        return
      if (store.getPrefs().mobileNoAutoOpen && isNarrowWidth(window.innerWidth))
        return
      if (ctx.get('betterSidebar')?.isTabEnabled('subagent') === false)
        return
      const target = activateTasksPage(ctx, store, sessionId, { background: true, owned: ownedTarget.current })
      if (target !== undefined && store.getPrefs().autoCollapseAfterIdle)
        setAutoCollapseTarget(target)
    }, AUTO_OPEN_DEBOUNCE_MS)
    autoOpenPendingRef.current = { baseline, timer }
  }, [sessionList, sessionId, store, ctx])

  // A session switch (or unmount) voids any armed auto-open recheck.
  useEffect(() => () => {
    const pending = autoOpenPendingRef.current
    if (pending !== null)
      window.clearTimeout(pending.timer)
    autoOpenPendingRef.current = null
  }, [sessionId])

  /**
   * Job auto-activation: the moment a NEW background job appears for the
   * current conversation (a job id the previous read of its list lacked), the
   * auto-open pref is on, and the Tasks tab type is enabled, activate the Tasks
   * page that contains the background-jobs section — in DSH's native right
   * Sidebar, expanded on wide viewports and parked on narrow ones exactly like
   * the subagent trigger ({@link activateTasksPage}, which leaves a column the
   * reader has expanded onto another page untouched). Unlike that trigger
   * (0 → N only), ANY new job id triggers: the agent may start several jobs in
   * one session, and each should surface.
   *
   * MOBILE: `mobileNoAutoOpen` suppresses this one too on a narrow viewport
   * (one switch for both triggers — a phone should not be taken over by either
   * kind of background work).
   *
   * SETTINGS: like the subagent trigger, this one refuses to act until the boot
   * settings read has landed (`store.isPrefsReady()`) — the store's seed
   * defaults have `autoOpenJobs` ON, and a tablet / remote client sits on them
   * for seconds while the settings route answers (#923). The event is dropped,
   * not replayed.
   *
   * The roster is PUSHED by the host's own client jobs service: one
   * reference-counted `watchRows` stream for the current session replaces the
   * 3s `jobs.list` poll this used to run. A fresh page load never triggers —
   * the FIRST frame only arms the baseline — and a deployment without the
   * jobs service leaves the baseline unarmed, so the first roster that does
   * arrive is never mistaken for new work.
   *
   * `detectNewJob` also compares against the moment the watch STARTED: the
   * first frame of a session that already had running jobs must not surface
   * them as new work.
   */
  const jobsService = useMemo(() => clientJobs(ctx), [ctx])
  const jobsSnapshot = useJobsSnapshot(jobsService)
  const jobBaselineRef = useRef<readonly SidebarJobView[] | undefined>(undefined)
  const jobWatchStartRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (jobsService === undefined || sessionId === undefined)
      return
    const release = jobsService.watchRows(sessionId)
    // A session switch voids the previous session's baseline AND its clock.
    jobWatchStartRef.current = Date.now()
    jobBaselineRef.current = undefined
    return () => {
      release()
      jobBaselineRef.current = undefined
      jobWatchStartRef.current = undefined
    }
  }, [jobsService, sessionId])
  useEffect(() => {
    if (jobsService === undefined || sessionId === undefined)
      return
    const rows = jobsSnapshot.rows[sessionId] ?? []
    const prev = jobBaselineRef.current
    jobBaselineRef.current = rows
    if (prev === undefined)
      return
    if (!detectNewJob(prev, rows, jobWatchStartRef.current))
      return
    if (!store.isPrefsReady())
      return
    if (!store.getPrefs().autoOpenJobs)
      return
    if (store.getPrefs().mobileNoAutoOpen && isNarrowWidth(window.innerWidth))
      return
    if (ctx.get('betterSidebar')?.isTabEnabled('subagent') === false)
      return
    const target = activateTasksPage(ctx, store, sessionId, { background: true, owned: ownedTarget.current })
    if (target !== undefined && store.getPrefs().autoCollapseAfterIdle)
      setAutoCollapseTarget(target)
  }, [
    jobsService,
    jobsSnapshot,
    sessionId,
    store,
    ctx,
  ])

  /**
   * Topology jump-back: clicking a subagent node on the Subagent page calls
   * the official `openSubagent`, which switches the sidebar to that child
   * session's OWN layout (a fresh child session defaults to the explorer).
   * The README contract says the Subagent page must stay open with the jumped
   * node highlighted — so once the current session becomes the recorded jump
   * target, re-open the Tasks page on top of the child's layout, in DSH's
   * native right Sidebar. This one is an explicit user gesture, so it always
   * takes the host's expansion (no narrow-viewport parking). Only this node
   * click arms the flag, so switching to a subagent session by any other means
   * keeps that session's own layout untouched.
   */
  const subagentJumpRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    const pending = subagentJumpRef.current
    if (pending === undefined || sessionId !== pending)
      return
    subagentJumpRef.current = undefined
    activateTasksPage(ctx, store, sessionId, { background: false })
  }, [sessionId, store, ctx])

  // commandTarget describes a tab occurrence, NOT the expansion or selection
  // history. Closing/reopening the same pane or switching away and back
  // would otherwise look unchanged when the timer wakes. Observe just the
  // hosted panel and Tasks chip while owning them; do not read private stores.
  // The host markers reflect the state committed by the dock kit.
  useEffect(() => {
    if (autoCollapseTarget === undefined || !autoCollapseEnabled || autoCollapseTarget.sessionId !== sessionId)
      return
    const panel = Array.from(document.querySelectorAll('[data-sidebar-right-panel][data-sidebar-right-session]'))
      .find(element => element.getAttribute('data-sidebar-right-session') === sessionId)
    const tab = panel === undefined
      ? undefined
      : Array.from(panel.querySelectorAll('[data-dockkit-tab]'))
          .find(element => element.getAttribute('data-dockkit-tab') === autoCollapseTarget.tabId)
    if (panel === undefined || tab === undefined) {
      setAutoCollapseTarget(undefined)
      return
    }

    const observer = new MutationObserver((records) => {
      // The old value matters: the reader can restore the column before the
      // observer runs. Ignore the initial opening/selection of the Tasks tab.
      if (records.some(record => record.target === panel
        ? record.attributeName === 'data-sidebar-right-panel' || record.oldValue !== null
        : record.oldValue === 'true')) {
        setAutoCollapseTarget(undefined)
      }
    })
    observer.observe(panel, {
      attributeFilter: ['data-sidebar-right-open', 'data-sidebar-right-panel'],
      attributeOldValue: true,
    })
    observer.observe(tab, {
      attributeFilter: ['aria-selected'],
      attributeOldValue: true,
    })
    return () => observer.disconnect()
  }, [autoCollapseTarget, autoCollapseEnabled, sessionId])

  /**
   * Auto-collapse (opt-in): the column {@link activateTasksPage} opened for
   * background activity is handed back once THIS conversation's own activity
   * has settled — no live job and no running direct subagent — and has stayed
   * settled for the whole grace window. The deadline is computed OUTSIDE the
   * effect: a push about another session must not restart the timer, while a
   * push about this one (a fresh job, a subagent starting) clears it.
   *
   * The timer re-verifies everything it can: the reader may have switched
   * sessions, turned the opt-in off, started more work, or taken the column
   * over (another tab, a float, a manual collapse — which is theirs to keep).
   * Only the dock pane still showing the tab this activation opened is ever
   * folded, and the tab itself stays open, so nothing is lost by folding.
   */
  const autoCollapseIdle = autoCollapseTarget !== undefined
    && isSessionActivityIdle(
      sessionList,
      autoCollapseTarget.sessionId,
      jobsSnapshot.rows[autoCollapseTarget.sessionId],
    )
  useEffect(() => {
    if (autoCollapseTarget === undefined)
      return
    // The opt-in can be switched off while armed, and a session switch makes
    // the arm stale: either way the plugin stops owning the column at once.
    if (!autoCollapseEnabled || autoCollapseTarget.sessionId !== sessionId) {
      setAutoCollapseTarget(undefined)
      return
    }
    if (!autoCollapseIdle)
      return
    const timer = window.setTimeout(() => {
      setAutoCollapseTarget(undefined)
      if (mountedSessionId(ctx) !== autoCollapseTarget.sessionId)
        return
      if (!store.getPrefs().autoCollapseAfterIdle)
        return
      if (!isSessionActivityIdle(
        ctx.sessions.list.getSnapshot(),
        autoCollapseTarget.sessionId,
        jobsService?.state.getSnapshot().rows[autoCollapseTarget.sessionId],
      )) {
        return
      }
      const column = ctx.get('sidebarRight') as unknown as NativeColumnFace | undefined
      if (column?.isExpanded?.() !== true)
        return
      // The reader moved the column onto another page (or to another pane):
      // the column is theirs again, so the fold is dropped.
      if (column.active?.()?.kind !== 'subagent')
        return
      if (column.active?.()?.id !== autoCollapseTarget.tabId)
        return
      if (column.isTargetCurrent?.(autoCollapseTarget) !== true)
        return
      column.toggleExpanded?.()
    }, AUTO_COLLAPSE_IDLE_MS)
    return () => { window.clearTimeout(timer) }
  }, [
    autoCollapseTarget,
    autoCollapseEnabled,
    autoCollapseIdle,
    sessionId,
    jobsService,
    ctx,
    store,
  ])

  return { subagentJumpRef }
}

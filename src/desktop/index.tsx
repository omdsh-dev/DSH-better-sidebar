/**
 * DS Bot desktop UI entry (`package.json` → `dsBot.ui`).
 *
 * DS Bot's self-drawn desktop frontend does not mount DSH Web's `dsh.client`
 * module table. It loads this ESM module with a cordis-style UI context and
 * renders registered slots inside its own shell. The entry:
 *
 * - bridges DS Bot's prepared `sessions` / `workspaces` / `locale` services
 *   into the sidebar client runtime;
 * - registers each plugin page (files/editor, changes, clues, tasks) directly
 *   on `sidebar.right.pane.tab`, so they appear as native DS Bot tabs in the
 *   right panel's + menu and tab strip (Side Chat and the terminal stay
 *   DS Bot's own native tabs, with no duplicate plugin entries);
 * - registers the Side card settings page + icon (`settings.section` /
 *   `settings.section.icon`).
 *
 * A self-contained React 18 root is mounted inside each DS Bot slot because
 * DS Bot's `ctx.get('react')` exposes only a small hook subset while the
 * existing sidebar components (and host primitives) use the full React API.
 */
import type { ReactElement } from 'react'
import type { DsBotHostContext } from './adapter.ts'
import type { DesktopTabKind } from './native-tabs.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { t } from '../client/locales/index.ts'
import { createDesktopBackend } from './backend.ts'
import { desktopModuleSystem } from './modules.ts'
import { DESKTOP_TABS } from './native-tabs.ts'
import { DesktopFeatureTab, DesktopFilesTab, DesktopSettings, DesktopWindows } from './shell.tsx'

interface HostReact {
  createElement: typeof createElement
  useRef: <T>(initial: T | null) => { current: T | null }
  useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void
}

interface HostSlotProps {
  sessionId?: string
  visible?: boolean
  active?: boolean
  actions?: unknown
  [key: string]: unknown
}

function createTabSlot(hostReact: HostReact, backend: ReturnType<typeof createDesktopBackend>, kind: DesktopTabKind) {
  return function BetterSidebarDesktopTabSlot(props: HostSlotProps) {
    const hostRef = hostReact.useRef<HTMLDivElement | null>(null)
    const renderRef = hostReact.useRef<((next: HostSlotProps) => void) | null>(null)
    hostReact.useEffect(() => {
      const el = hostRef.current
      if (el === null)
        return
      const root = createRoot(el)
      const render = (next: HostSlotProps): void => {
        const component = kind === 'files'
? DesktopFilesTab
: DesktopFeatureTab
        root.render(createElement(component, {
          ctx: backend.ctx,
          store: backend.store,
          service: backend.service,
          locale: backend.locale,
          kind,
          sessionId: next.sessionId,
          visible: next.visible !== false,
          actions: next.actions,
        }))
      }
      renderRef.current = render
      render(props)
      return () => {
        renderRef.current = null
        root.unmount()
      }
    }, [])
    hostReact.useEffect(() => {
      renderRef.current?.(props)
    })
    hostReact.useEffect(() => {
      return backend.attachHostActions(props.actions)
    }, [props.actions])
    const hostStyle = {
      display: 'flex',
      flexDirection: 'column',
      flex: '1 1 auto',
      width: '100%',
      height: '100%',
      minWidth: 0,
      minHeight: 0,
      overflow: 'hidden',
    }
    return hostReact.createElement('div', {
      'ref': hostRef,
      'className': 'dsb-better-sidebar-desktop-host',
      'data-better-sidebar-desktop': 'host',
      'data-desktop-tab': kind,
      'style': hostStyle,
    })
  }
}

function createSettingsSlot(hostReact: HostReact, backend: ReturnType<typeof createDesktopBackend>) {
  return function BetterSidebarSettingsSlot() {
    const hostRef = hostReact.useRef<HTMLDivElement | null>(null)
    hostReact.useEffect(() => {
      const el = hostRef.current
      if (el === null)
        return
      const root = createRoot(el)
      root.render(createElement(DesktopSettings, {
        store: backend.store,
        service: backend.service,
        locale: backend.locale,
      }))
      return () => {
        root.unmount()
      }
    }, [])
    return hostReact.createElement('div', {
      'ref': hostRef,
      'className': 'dsb-better-sidebar-desktop-settings-host',
      'data-better-sidebar-desktop': 'settings-host',
      'style': { width: '100%', minWidth: 0 },
    })
  }
}

function createSideCardIcon(hostReact: HostReact) {
  return function SideCardIcon(props: { size?: number } | undefined) {
    let size = 16
    if (props !== undefined && typeof props.size === 'number' && props.size > 0)
      size = props.size
    return hostReact.createElement('svg', {
      'width': size,
      'height': size,
      'viewBox': '0 0 24 24',
      'fill': 'none',
      'xmlns': 'http://www.w3.org/2000/svg',
      'aria-hidden': 'true',
    }, [
      hostReact.createElement('path', {
        key: 'left-line',
        d: 'M2 7v10',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      hostReact.createElement('path', {
        key: 'second-line',
        d: 'M6 5v14',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      hostReact.createElement('rect', {
        key: 'panel',
        x: 10,
        y: 3,
        width: 12,
        height: 18,
        rx: 2,
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
    ])
  }
}

function svgStrokePath(hostReact: HostReact, key: string, d: string): ReactElement {
  return hostReact.createElement('path', {
    key,
    d,
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  })
}

function createTabIcon(hostReact: HostReact, kind: DesktopTabKind) {
  return function DesktopTabIcon(props: { size?: number } | undefined) {
    let size = 16
    if (props !== undefined && typeof props.size === 'number' && props.size > 0)
      size = props.size
    const children = kind === 'files'
      ? [
          svgStrokePath(hostReact, 'folder', 'M3 6.5A1.5 1.5 0 0 1 4.5 5h3.2l1.5 1.8h6.3A1.5 1.5 0 0 1 17 8.3v7.2a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 15.5z'),
        ]
      : kind === 'changes'
        ? [
            hostReact.createElement('circle', {
              key: 'commit',
              cx: 10,
              cy: 10,
              r: 3,
              stroke: 'currentColor',
              strokeWidth: 1.6,
            }),
            svgStrokePath(hostReact, 'top', 'M10 3v4'),
            svgStrokePath(hostReact, 'bottom', 'M10 13v4'),
          ]
        : kind === 'clues'
          ? [
              hostReact.createElement('rect', {
                key: 'back',
                x: 3,
                y: 4,
                width: 9,
                height: 10,
                rx: 2,
                stroke: 'currentColor',
                strokeWidth: 1.6,
              }),
              hostReact.createElement('rect', {
                key: 'front',
                x: 7,
                y: 7,
                width: 10,
                height: 9,
                rx: 2,
                stroke: 'currentColor',
                strokeWidth: 1.6,
              }),
              svgStrokePath(hostReact, 'bookmark', 'M11 7v5l2-1.4 2 1.4V7'),
            ]
          : [
              svgStrokePath(hostReact, 'top', 'M10 3l7 4-7 4-7-4z'),
              svgStrokePath(hostReact, 'mid', 'M3 11l7 4 7-4'),
              svgStrokePath(hostReact, 'bottom', 'M3 15l7 4 7-4'),
            ]
    return hostReact.createElement('svg', {
      'width': size,
      'height': size,
      'viewBox': '0 0 20 20',
      'fill': 'none',
      'xmlns': 'http://www.w3.org/2000/svg',
      'aria-hidden': 'true',
    }, children)
  }
}

/**
 * DS Bot UI plugin entry. Returns the disposer DS Bot tracks for activation.
 * @param ctx - DS Bot desktop UI plugin context.
 */
export function apply(ctx: DsBotHostContext): (() => void) | undefined {
  let hostReact: HostReact | undefined
  try {
    hostReact = ctx.get('react') as HostReact | undefined
  }
  catch {
    hostReact = undefined
  }
  const registerSlot = ctx.slot
  if (
    hostReact === undefined
    || hostReact === null
    || typeof hostReact.createElement !== 'function'
    || typeof hostReact.useEffect !== 'function'
    || typeof registerSlot !== 'function'
  ) {
    console.error('[dsh-better-sidebar] DS Bot desktop context is missing react/slot; UI will not mount')
    return undefined
  }

  const backend = createDesktopBackend(ctx, desktopModuleSystem)
  const tabComponents = Object.fromEntries(
    DESKTOP_TABS.map(definition => [
definition.kind,
createTabSlot(hostReact, backend, definition.kind),
]),
  ) as Record<DesktopTabKind, ReturnType<typeof createTabSlot>>
  const tabIcons = Object.fromEntries(
    DESKTOP_TABS.map(definition => [
definition.kind,
createTabIcon(hostReact, definition.kind),
]),
  ) as Record<DesktopTabKind, ReturnType<typeof createTabIcon>>
  const SettingsSlot = createSettingsSlot(hostReact, backend)
  const SideCardIcon = createSideCardIcon(hostReact)

  let windowsRoot: ReturnType<typeof createRoot> | undefined
  let windowsHost: HTMLDivElement | undefined
  if (typeof document !== 'undefined') {
    windowsHost = document.createElement('div')
    windowsHost.setAttribute('data-better-sidebar-desktop', 'windows')
    document.body.appendChild(windowsHost)
    windowsRoot = createRoot(windowsHost)
    const windowElement: ReactElement = createElement(DesktopWindows, { service: backend.service })
    windowsRoot.render(windowElement)
  }

  const label = (): string => t('settingsNav')
  const disposers: Array<() => void> = []
  const track = (disposer: unknown): void => {
    if (typeof disposer === 'function')
      disposers.push(disposer as () => void)
  }

  // Register each enabled plugin page directly as a DS Bot right-panel tab.
  // Preferences load asynchronously from the settings route, so mirror the
  // enabled set into the slot registry as they change.
  const registeredTabs = new Map<DesktopTabKind, { dispose?: () => void }>()
  const syncTabs = (): void => {
    for (const definition of DESKTOP_TABS) {
      const enabled = backend.service.isTabEnabled(definition.type)
      const current = registeredTabs.get(definition.kind)
      if (enabled && current === undefined) {
        let dispose: unknown
        try {
          dispose = registerSlot({
            name: 'sidebar.right.pane.tab',
            id: definition.id,
            order: definition.order,
            priority: definition.order,
            meta: {
              label: () => t(definition.labelKey),
              icon: tabIcons[definition.kind],
            },
          }, tabComponents[definition.kind])
        }
        catch (error) {
          console.error(`[dsh-better-sidebar] ${definition.kind} tab registration failed`, error)
          continue
        }
        registeredTabs.set(definition.kind, {
          ...(typeof dispose === 'function'
? { dispose: dispose as () => void }
: {}),
        })
      }
      else if (!enabled && current !== undefined) {
        registeredTabs.delete(definition.kind)
        try {
          current.dispose?.()
        }
        catch (error) {
          console.error(`[dsh-better-sidebar] ${definition.kind} tab disposal failed`, error)
        }
      }
    }
  }
  const unsubscribeStore = backend.store.subscribe(syncTabs)
  const unsubscribeService = backend.service.subscribe(syncTabs)
  try {
    syncTabs()
    track(registerSlot({
      name: 'settings.section',
      id: 'better-sidebar',
      order: 100,
      priority: 100,
      meta: {
        label,
      },
    }, SettingsSlot))
    track(registerSlot({
      name: 'settings.section.icon',
      id: 'better-sidebar',
      priority: 100,
    }, SideCardIcon))
  }
  catch (error) {
    unsubscribeStore()
    unsubscribeService()
    for (const entry of registeredTabs.values()) {
      try {
        entry.dispose?.()
      }
      catch {
        // best effort during failed activation
      }
    }
    registeredTabs.clear()
    backend.dispose()
    throw error
  }

  return () => {
    unsubscribeStore()
    unsubscribeService()
    for (const entry of registeredTabs.values()) {
      try {
        entry.dispose?.()
      }
      catch (error) {
        console.error('[dsh-better-sidebar] desktop tab dispose failed', error)
      }
    }
    registeredTabs.clear()
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose()
      }
      catch (error) {
        console.error('[dsh-better-sidebar] desktop slot dispose failed', error)
      }
    }
    try {
      windowsRoot?.unmount()
    }
    catch {
      // already gone
    }
    windowsRoot = undefined
    windowsHost?.remove()
    windowsHost = undefined
    backend.dispose()
  }
}

export default apply

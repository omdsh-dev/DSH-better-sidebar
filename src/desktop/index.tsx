/**
 * DS Bot desktop UI entry (`package.json` → `dsBot.ui`).
 *
 * DS Bot's self-drawn desktop frontend does not mount DSH Web's `dsh.client`
 * module table. It loads this ESM module with a cordis-style UI context and
 * renders registered slots inside its own shell. The entry:
 *
 * - bridges DS Bot's prepared `sessions` / `workspaces` / `locale` services
 *   into the sidebar client runtime;
 * - registers one right-pane tab (`sidebar.right.pane.tab`) hosting the full
 *   workbench (files/editor, changes, tasks, side chat, clues, terminal);
 * - registers the Side card settings page + icon (`settings.section` /
 *   `settings.section.icon`).
 *
 * A self-contained React 18 root is mounted inside each DS Bot slot because
 * DS Bot's `ctx.get('react')` exposes only a small hook subset while the
 * existing sidebar components (and host primitives) use the full React API.
 */
import type { ReactElement } from 'react'
import type { DsBotHostContext } from './adapter.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { t } from '../client/locales/index.ts'
import { createDesktopBackend } from './backend.ts'
import { desktopModuleSystem } from './modules.ts'
import { DesktopPanel, DesktopSettings, DesktopWindows } from './shell.tsx'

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

function createPanelSlot(hostReact: HostReact, backend: ReturnType<typeof createDesktopBackend>) {
  return function BetterSidebarPanelSlot(props: HostSlotProps) {
    const hostRef = hostReact.useRef<HTMLDivElement | null>(null)
    const renderRef = hostReact.useRef<((next: HostSlotProps) => void) | null>(null)
    hostReact.useEffect(() => {
      const el = hostRef.current
      if (el === null)
        return
      const root = createRoot(el)
      const render = (next: HostSlotProps): void => {
        root.render(createElement(DesktopPanel, {
          ctx: backend.ctx,
          store: backend.store,
          service: backend.service,
          locale: backend.locale,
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
  if (
    hostReact === undefined
    || hostReact === null
    || typeof hostReact.createElement !== 'function'
    || typeof hostReact.useEffect !== 'function'
    || typeof ctx.slot !== 'function'
  ) {
    console.error('[dsh-better-sidebar] DS Bot desktop context is missing react/slot; UI will not mount')
    return undefined
  }

  const backend = createDesktopBackend(ctx, desktopModuleSystem)
  const PanelSlot = createPanelSlot(hostReact, backend)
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

  track(ctx.slot({
    name: 'sidebar.right.pane.tab',
    id: 'better-sidebar',
    order: 60,
    priority: 60,
    meta: {
      label,
      icon: SideCardIcon,
    },
  }, PanelSlot))
  track(ctx.slot({
    name: 'settings.section',
    id: 'better-sidebar',
    order: 100,
    priority: 100,
    meta: {
      label,
    },
  }, SettingsSlot))
  track(ctx.slot({
    name: 'settings.section.icon',
    id: 'better-sidebar',
    priority: 100,
  }, SideCardIcon))

  return () => {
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

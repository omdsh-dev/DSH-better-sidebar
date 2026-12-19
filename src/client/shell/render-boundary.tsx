import type { ErrorInfo, ReactNode } from 'react'
/**
 * The generic render error boundary for the sidebar tree: a render error in
 * the wrapped subtree shows a dismissible error strip (retry re-renders the
 * children) instead of blanking the shell. Used at two scopes:
 *
 * - ROOT (index.tsx, `css.boundaryError`): last-resort containment for
 *   errors in the sidebar shell itself (Workbench, drag layout, …) — a full
 *   swap keeps the page alive.
 * - PER-TAB (sidebar.tsx TabContent, `css.tabBoundaryError`): a crashing
 *   viewer/editor shows a strip inside ITS OWN pane; the workbench shell, the
 *   other tabs, and the panel itself stay alive (issue #31 — a tab crash
 *   must never take down the whole sidebar).
 *
 * The className prop selects the strip's geometry: the root's full-height
 * fixed rail vs. the tab's pane-filling block.
 */
import { Component } from 'react'
import { t } from '../locales/index.ts'
import { ActionButton } from '../ui/index.ts'

export class RenderBoundary extends Component<{ children?: ReactNode, className?: string }, { error: string | null }> {
  state = { error: null as string | null }

  static getDerivedStateFromError(error: unknown): { error: string } {
    return {
      error: error instanceof Error
        ? error.message
        : String(error),
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[dsh-better-sidebar] render error:', error, info.componentStack)
  }

  render(): ReactNode {
    if (this.state.error !== null) {
      return (
        <div className={this.props.className} role="alert">
          <span>
            dsh-better-sidebar:
            {this.state.error}
          </span>
          <ActionButton
            onClick={() => { this.setState({ error: null }) }}
          >
            {t('terminalRetry')}
          </ActionButton>
        </div>
      )
    }
    return this.props.children
  }
}

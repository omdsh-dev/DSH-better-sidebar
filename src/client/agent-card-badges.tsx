import type { ComponentType, ReactNode } from 'react'
import type { TasksAgentNode } from './tasks/tasks-model.ts'
import { Component, useSyncExternalStore } from 'react'
import css from './agent-card-badges.module.css'

/** A Tasks card exposes only the actual DSH session identity. */
export interface AgentCardBadgeProps {
  readonly sessionId: string
}

export type AgentCardBadgeComponent = ComponentType<AgentCardBadgeProps>

/** Inline, non-interactive content contributed to a Tasks agent card. */
export interface AgentCardBadgeDescriptor {
  readonly id: string
  readonly Component: AgentCardBadgeComponent
}

type Entry = AgentCardBadgeDescriptor & { readonly revision: number }

class BadgeBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    console.error('[agent-card-badges] contribution failed', error)
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function createAgentCardBadges(): {
  register: (descriptor: AgentCardBadgeDescriptor) => () => void
  Badges: AgentCardBadgeComponent
  dispose: () => void
} {
  let entries: readonly Entry[] = []
  let revision = 0
  let disposed = false
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const listener of [...listeners]) listener() }
  const getSnapshot = (): readonly Entry[] => entries
  const subscribe = (listener: () => void): (() => void) => {
    if (disposed)
      return () => {}
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  function register(entry: AgentCardBadgeDescriptor): () => void {
    if (disposed)
      throw new Error('Agent card badges service is disposed')
    if (entry.id.trim() === '')
      throw new Error('Agent card badge id must not be empty')
    if (entries.some(current => current.id === entry.id)) {
      throw new Error(`Agent card badge already registered: ${entry.id}`)
    }
    const registered = { id: entry.id, Component: entry.Component, revision: ++revision }
    entries = [...entries, registered]
    notify()
    return () => {
      if (!entries.includes(registered))
        return
      entries = entries.filter(current => current !== registered)
      notify()
    }
  }
  function Badges({ sessionId }: AgentCardBadgeProps): ReactNode {
    const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    if (snapshot.length === 0)
      return null
    return (
      <span className={css.badges}>
        {snapshot.map(entry => (
          <BadgeBoundary key={`${entry.id}:${entry.revision}:${sessionId}`}>
            <entry.Component sessionId={sessionId} />
          </BadgeBoundary>
        ))}
      </span>
    )
  }
  return {
    register,
    Badges,
    dispose() {
      if (disposed)
        return
      disposed = true
      entries = []
      notify()
      listeners.clear()
    },
  }
}

export function agentCardSessionId(node: Pick<TasksAgentNode, 'id' | 'depth' | 'childAddress'>): string | undefined {
  return node.childAddress?.childSessionId ?? (node.depth === 0
    ? node.id
    : undefined)
}

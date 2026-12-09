/**
 * Task role colors: a role is the same on a tree row and on its own canvas
 * badge, independent of label, phase, current session and execution state.
 * Vitest stubs CSS modules, so check the DOM hooks and the token rules separately.
 */
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { TasksGraph } from '../../src/client/tasks/TasksGraph.tsx'
import { TasksTree } from '../../src/client/tasks/TasksTree.tsx'
import type { TasksNode } from '../../src/client/tasks/tasks-model.ts'
import css from '../../src/client/tasks/task-card.module.css'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

const expectedKinds = { root: 'main', child: 'subagent', peer: 'teammate', run: 'workflow', group: 'fold' }
const agent = { kind: 'agent', label: 'Same label', current: false, state: 'done', activity: 'inactive' } as const
const nodes: TasksNode[] = [
  { ...agent, id: 'root', depth: 0, team: { role: 'lead', name: 'lead', status: 'idle' } },
  { ...agent, id: 'child', parentId: 'run', depth: 2, phase: { key: 'phase', index: 1 } },
  { ...agent, id: 'peer', parentId: 'root', depth: 1, current: true, state: 'error',
    team: { role: 'teammate', name: 'peer', status: 'idle' } },
  { kind: 'workflow', id: 'run', parentId: 'root', depth: 1,
    run: { runId: 'run', originSessionId: 'root', name: 'Same label', status: 'completed',
      startedAt: 0, startedSeq: 1, phases: [] } },
  { kind: 'fold', id: 'group', parentId: 'root', depth: 1, foldKind: 'done', count: 1,
    doneCount: 1, idleCount: 0, errorCount: 0, previews: ['Same label'], memberIds: ['hidden'] },
]

describe('Tasks graph and tree role colors', () => {
  it('exposes all five role hooks on the actual tree rows and graph badge path', () => {
    const noop = vi.fn()
    const common = { nodes, folded: true, onNodeInfo: noop, onWorkflowInfo: noop, onOpenTask: noop,
      onToggleFold: noop, onExpandGroup: noop, onModeChange: noop }
    const view = renderRoot(<>
      <TasksTree {...common} mode="tree" collapsedIds={new Set()} onToggleCollapse={noop}
        onCollapseAll={noop} onExpandAll={noop} />
      <TasksGraph {...common} mode="graph" rootId="root" onFoldNode={noop} />
    </>)
    try {
      for (const [id, kind] of Object.entries(expectedKinds)) {
        const row = view.container.querySelector(`[data-tree-node="${id}"][role="treeitem"]`)
        const card = view.container.querySelector(`[data-graph-node="${id}"]`)
        const badge = card?.querySelector(`:scope > .${css.cardTop} > .${css.cardBadges} > .${css.kindBadge}`)
        expect(row?.getAttribute('data-card-kind'), id).toBe(kind)
        expect(badge?.getAttribute('data-card-kind'), id).toBe(kind)
      }
    } finally { view.unmount() }
  })

  it('uses the same theme tokens for each role in the graph and the tree', () => {
    const rules: CSSStyleRule[] = []
    for (const file of ['src/client/tasks/graph-canvas.module.css', 'src/client/tasks/tasks-tree.module.css']) {
      const sheet = document.createElement('style')
      sheet.textContent = readFileSync(resolve(file), 'utf8')
      document.head.append(sheet)
      try {
        rules.push(...[...sheet.sheet!.cssRules].filter((rule): rule is CSSStyleRule => 'selectorText' in rule))
      } finally { sheet.remove() }
    }
    const business = 'var(--dsw-alias-state-business-primary)'
    const success = 'var(--dsw-alias-state-success-primary)'
    const error = 'var(--dsw-alias-state-error-primary)'
    const roles = { main: business, subagent: `color-mix(in oklch, ${success} 82%, ${business})`,
      teammate: `color-mix(in oklch, ${business} 72%, ${error})`, workflow: 'var(--dsw-alias-state-warn-primary)',
      fold: 'var(--dsw-alias-label-secondary)' }
    for (const [kind, accent] of Object.entries(roles)) {
      const attr = `[data-card-kind='${kind}']`
      for (const selector of [`.node:has(${attr})`, `.treeRow${attr}`]) {
        const rule = rules.find(r => r.selectorText.split(',').map(s => s.trim()).includes(selector))
        expect(rule?.selectorText, selector).toBeTruthy()
        // CSSOM may omit optional whitespace after commas in color-mix().
        const paint = rule?.style.getPropertyValue('--dsw-alias-tasks-role-accent')
        expect(paint?.replace(/,\s*/g, ','), selector).toBe(accent.replace(/,\s*/g, ','))
      }
    }
  })
})

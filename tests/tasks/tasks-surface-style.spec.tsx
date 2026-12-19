/**
 * Tasks graph/tree surface style contracts: both views stay on the host's
 * single low-key accent palette (role identity stays in the existing text
 * badges, not a private hue per role), and the tree/canvas keep measurable
 * breathing room between rows. Vitest stubs CSS modules, so the token and
 * spacing rules are checked against the stylesheet text and the pure layout
 * module.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GRAPH_GAP_X, GRAPH_GAP_Y } from '../../src/client/tasks/tasks-graph-layout.ts'

function readSheet(path: string): string {
  return readFileSync(resolve(path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

function block(styles: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(styles)
  if (match === null)
    throw new Error(`missing CSS block: ${selector}`)
  return match[1] ?? ''
}

describe('tasks graph and tree surface style', () => {
  it('keeps both views on the single low-key host palette', () => {
    const graph = readSheet('src/client/tasks/graph-canvas.module.css')
    const card = readSheet('src/client/tasks/task-card.module.css')
    const tree = readSheet('src/client/tasks/tasks-tree.module.css')
    for (const sheet of [graph, card, tree]) {
      expect(sheet).not.toMatch(/--dsw-alias-tasks-(?:role|phase)-/)
      expect(sheet).not.toMatch(/in oklch/)
    }
    // The canvas and tree must not grow a second, per-role color system.
    expect(graph).not.toMatch(/:has\(\[data-card-kind/)
    expect(tree).not.toMatch(/\[data-card-kind/)
    // The card surface uses the one official accent plus neutral inks/edges.
    expect(block(graph, '.node')).toContain('border: 1px solid var(--dsw-alias-border-l2);')
    expect(block(graph, '.node')).not.toMatch(/box-shadow/)
    expect(block(card, '.cardTop.depth0')).toContain('var(--dsw-alias-state-business-primary) 9%')
    expect(block(card, '.kindBadge')).toContain('var(--dsw-alias-border-l2)')
    expect(block(card, '.phaseBadge')).not.toMatch(/var\(--dsw-alias-state-(?:success|warn|error)/)
    // Tree rows stay transparent until hover/active (the native selected
    // fill), so they do not paint five colored strips.
    const row = block(tree, '.treeRow')
    expect(row).not.toMatch(/background|box-shadow/)
    expect(block(tree, '.treeRow:hover')).toContain('var(--dsw-alias-interactive-bg-hover)')
  })

  it('leaves vertical breathing room between tree rows and child levels', () => {
    const tree = readSheet('src/client/tasks/tasks-tree.module.css')
    expect(block(tree, '.treeView')).toContain('--ds-sidebar-tree-row-gap: 4px;')
    expect(block(tree, '.treeKids')).toContain('margin-top: var(--ds-sidebar-tree-row-gap);')
    expect(tree).toContain('.treeView > .treeChild + .treeChild,')
    expect(tree).toContain('.treeKids > .treeChild + .treeChild')
    // Keep the row padding rhythm that the text-line contracts rely on.
    expect(block(tree, '.treeRow')).toContain('padding: var(--ds-sidebar-tree-row-padding) 8px;')
  })

  it('keeps the canvas gutters at the dev baseline so fit scale and side space stay unchanged', () => {
    // Enlarging the vertical pitch shrinks the auto-fit scale and widens the
    // empty side gutters. The breathing-room fix lives in the tree only.
    expect(GRAPH_GAP_Y).toBe(53)
    expect(GRAPH_GAP_X).toBe(28)
  })
})

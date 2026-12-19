/**
 * Pure helpers for the Source Control Repositories tree: turn the host's flat
 * repository summaries into a parent/child tree and flatten the visible rows.
 * No React or DOM here, so the ordering and cycle handling are unit-testable.
 */
import type { GitRepository } from '../../shared/git-types.ts'

/** One repository node of the rendered tree. */
export interface RepositoryTreeNode {
  readonly repo: GitRepository
  readonly depth: number
  readonly children: readonly RepositoryTreeNode[]
}

interface MutableNode {
  readonly repo: GitRepository
  readonly children: MutableNode[]
}

/**
 * Compare checkout roots the way the Git lens does: slash direction and a
 *  Windows drive spelling's case fold, POSIX paths stay case-sensitive.
 */
export function repositoryTreeKey(root: string): string {
  const key = root.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-z]:\//i.test(key)
    ? key.toLowerCase()
    : key
}

/**
 * Build the parent/child tree. Sibling order follows discovery order, and a
 * malformed parent link (self, unknown root, or a cycle) leaves the repository
 * as a top-level row instead of hiding it or recursing forever.
 */
export function buildRepositoryTree(repositories: readonly GitRepository[]): readonly RepositoryTreeNode[] {
  const nodes = new Map<string, MutableNode>()
  for (const repo of repositories) {
    const key = repositoryTreeKey(repo.root)
    if (!nodes.has(key))
      nodes.set(key, { repo, children: [] })
  }
  const roots: MutableNode[] = []
  const createsCycle = (parent: MutableNode, child: MutableNode): boolean => {
    let cursor: MutableNode | undefined = parent
    const seen = new Set<MutableNode>()
    while (cursor !== undefined) {
      if (cursor === child || seen.has(cursor))
        return true
      seen.add(cursor)
      const nextKey: string | undefined = cursor.repo.parentRoot === undefined
        ? undefined
        : repositoryTreeKey(cursor.repo.parentRoot)
      cursor = nextKey === undefined
        ? undefined
        : nodes.get(nextKey)
    }
    return false
  }
  for (const repo of repositories) {
    const node = nodes.get(repositoryTreeKey(repo.root))!
    const parentKey = repo.parentRoot === undefined
      ? undefined
      : repositoryTreeKey(repo.parentRoot)
    const parent = parentKey === undefined || parentKey === repositoryTreeKey(repo.root)
      ? undefined
      : nodes.get(parentKey)
    if (parent !== undefined && !createsCycle(parent, node))
      parent.children.push(node)
    else roots.push(node)
  }
  const freeze = (node: MutableNode, depth: number): RepositoryTreeNode => ({
    repo: node.repo,
    depth,
    children: node.children.map(child => freeze(child, depth + 1)),
  })
  return roots.map(root => freeze(root, 0))
}

/**
 * Flatten the tree in display order, skipping children of collapsed nodes.
 * `isOpen` is consulted only for nodes that actually have children.
 */
export function visibleRepositoryRows(
  roots: readonly RepositoryTreeNode[],
  isOpen: (node: RepositoryTreeNode) => boolean,
): readonly RepositoryTreeNode[] {
  const rows: RepositoryTreeNode[] = []
  const visit = (node: RepositoryTreeNode): void => {
    rows.push(node)
    if (node.children.length === 0 || !isOpen(node))
      return
    for (const child of node.children) visit(child)
  }
  for (const root of roots) visit(root)
  return rows
}

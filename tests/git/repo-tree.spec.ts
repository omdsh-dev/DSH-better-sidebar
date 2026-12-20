import type { GitRepository } from '../../src/shared/git-types.ts'
/**
 * Pure tree helpers behind the Source Control Repositories disclosure: nested
 * submodule parents become indented children in discovery order, top-level
 * repositories stay expanded while nested repositories start collapsed, and a
 * malformed parent link never hides a repository.
 */
import { describe, expect, it } from 'vitest'
import { buildRepositoryTree, repositoryTreeKey, visibleRepositoryRows } from '../../src/client/changes/repo-tree.ts'

function repo(root: string, parentRoot?: string): GitRepository {
  return {
    root,
    name: root.split('/').at(-1) ?? root,
    kind: parentRoot === undefined
      ? 'repository'
      : 'submodule',
    ...(parentRoot === undefined
      ? {}
      : { parentRoot }),
    head: {
      type: 'branch',
      name: 'main',
      hash: 'a'.repeat(40),
    },
    hasRemotes: true,
  }
}

describe('repository tree', () => {
  it('nests submodules under their parent in discovery order and prunes collapsed children', () => {
    const repositories = [
      repo('C:/ws/app'),
      repo('C:/ws/app/libs/runtime', 'C:/ws/app'),
      repo('C:/ws/app/libs/runtime/vendor/electron', 'C:/ws/app/libs/runtime'),
      repo('C:/ws/app/libs/other', 'C:/ws/app'),
    ]
    const tree = buildRepositoryTree(repositories)
    expect(tree.map(node => [node.repo.name, node.depth])).toEqual([
      ['app', 0],
    ])
    expect(tree[0]!.children.map(node => node.repo.name)).toEqual(['runtime', 'other'])
    expect(tree[0]!.children[0]!.children.map(node => node.repo.name)).toEqual(['electron'])

    // VS Code's default: top-level repositories are expanded; nested ones are
    // collapsed until the user unfolds them.
    const expanded = visibleRepositoryRows(tree, node => node.depth === 0)
    expect(expanded.map(node => node.repo.name)).toEqual(['app', 'runtime', 'other'])
    const allOpen = visibleRepositoryRows(tree, () => true)
    expect(allOpen.map(node => node.repo.name)).toEqual(['app', 'runtime', 'electron', 'other'])
    const allClosed = visibleRepositoryRows(tree, node => node.depth === 0 && node.children.length === 0)
    expect(allClosed.map(node => node.repo.name)).toEqual(['app'])
  })

  it('matches Windows slash/case spellings and keeps POSIX case-sensitive', () => {
    expect(repositoryTreeKey('C:\\Work\\Repo\\')).toBe(repositoryTreeKey('c:/work/repo'))
    expect(repositoryTreeKey('/work/Repo')).not.toBe(repositoryTreeKey('/work/repo'))
    const tree = buildRepositoryTree([
      repo('C:\\Work\\App'),
      repo('c:/work/app/sub', 'c:/WORK/app'),
    ])
    expect(tree).toHaveLength(1)
    expect(tree[0]!.children).toHaveLength(1)
  })

  it('keeps unknown, self and cyclic parent links visible as top-level rows', () => {
    const repositories = [
      repo('C:/ws/a', 'C:/ws/missing'),
      repo('C:/ws/self', 'C:/ws/self'),
      repo('C:/ws/x', 'C:/ws/y'),
      repo('C:/ws/y', 'C:/ws/x'),
    ]
    const tree = buildRepositoryTree(repositories)
    const flat = visibleRepositoryRows(tree, () => true).map(node => node.repo.name)
    expect(flat.sort()).toEqual(['a', 'self', 'x', 'y'])
    // No node is dropped or rendered twice.
    expect(new Set(flat).size).toBe(4)
  })
})

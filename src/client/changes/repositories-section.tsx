import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import type { GitRepository, GitRepositoryHead } from '../../shared/git-types.ts'
import type { SessionScope } from '../shell/api.ts'
import type { RepositoryTreeNode } from './repo-tree.ts'
import {
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * The Source Control "Repositories" disclosure: VS Code's repository tree
 * between Changes and Graph. Each row carries the repository icon (selected
 * icon for the active plain repository, archive for a submodule, worktree
 * glyph for a linked checkout), its name, its HEAD (branch, tag or short
 * commit) and the sync/publish action. Clicking the HEAD opens a host Menu
 * with that repository's branches, so a submodule can switch branch without
 * changing the lens's active repository. There is deliberately no per-row
 * ellipsis menu.
 *
 * UI semantics reference: VS Code scmRepositoriesViewPane.ts,
 * scmRepositoryRenderer.ts and extensions/git statusbar.ts (not a runtime
 * dependency).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../locales/index.ts'
import { api } from '../shell/api.ts'
import { Menu, WorkbenchSection } from '../ui/index.ts'
import {
  buildRepositoryTree,
  repositoryTreeKey,
  visibleRepositoryRows,
} from './repo-tree.ts'
import css from './repositories.module.css'

export interface RepositoriesSectionProps {
  scope: SessionScope
  repositories: readonly GitRepository[]
  /** The resolved active repository root of the Changes/Graph lens. */
  activeRoot: string | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A checkout/sync/publish is in flight. */
  disabled: boolean
  onSelect: (root: string) => void
  onCheckout: (root: string, branch: string) => void
  onSync: (repo: GitRepository) => void
  onPublish: (repo: GitRepository) => void
}

interface BranchMenuState {
  readonly root: string
  readonly x: number
  readonly y: number
}

interface BranchListState {
  readonly root: string
  readonly current: string
  readonly names: readonly string[]
  readonly loading: boolean
  readonly failed: boolean
}

interface TrailingAction {
  readonly kind: 'sync' | 'publish'
  readonly enabled: boolean
  readonly title: string
  readonly run?: (repo: GitRepository) => void
}

/**
 * Small inline glyphs copied from VS Code's MIT-licensed codicons so the
 *  repository/HEAD/action icons match the reference without a new dependency.
 */
function Glyph(props: { size?: number, children: ReactNode }): ReactNode {
  const size = props.size ?? 14
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">{props.children}</svg>
}

const REPO_PATH = 'M12.5 12C12.776 12 13 11.776 13 11.5V3C13 1.895 12.105 1 11 1H5C3.895 1 3 1.895 3 3V13C3 14.105 3.895 15 5 15V15.5C5 15.702 5.122 15.885 5.309 15.962C5.495 16.039 5.711 15.997 5.854 15.854L6.5 15.208L7.146 15.854C7.242 15.95 7.37 16 7.5 16C7.564 16 7.63 15.987 7.691 15.962C7.878 15.885 8 15.702 8 15.5V15H12.5C12.776 15 13 14.776 13 14.5C13 14.224 12.776 14 12.5 14H8V13.5C8 13.224 7.776 13 7.5 13H5.5C5.224 13 5 13.224 5 13.5V14C4.448 14 4 13.552 4 13V12H12.5ZM4 3C4 2.448 4.448 2 5 2H11C11.552 2 12 2.448 12 3V11H4V3Z'
const REPO_SELECTED_PATH = 'M12.5 12C12.776 12 13 11.776 13 11.5V3C13 1.895 12.105 1 11 1H5C3.895 1 3 1.895 3 3V13C3 14.105 3.895 15 5 15V15.5C5 15.702 5.122 15.885 5.309 15.962C5.495 16.039 5.711 15.997 5.854 15.854L6.5 15.208L7.146 15.854C7.242 15.95 7.37 16 7.5 16C7.564 16 7.63 15.987 7.691 15.962C7.878 15.885 8 15.702 8 15.5V15H12.5C12.776 15 13 14.776 13 14.5C13 14.224 12.776 14 12.5 14H8V13.5C8 13.224 7.776 13 7.5 13H5.5C5.224 13 5 13.224 5 13.5V14C4.448 14 4 13.552 4 13V12H12.5ZM5.646 5.646C5.841 5.451 6.158 5.451 6.353 5.646L7.499 6.792L10.145 4.146C10.34 3.951 10.657 3.951 10.852 4.146C11.047 4.341 11.047 4.658 10.852 4.853L7.852 7.853C7.754 7.951 7.626 7.999 7.498 7.999C7.37 7.999 7.242 7.95 7.144 7.853L5.644 6.353C5.449 6.158 5.449 5.841 5.644 5.646H5.646Z'
const ARCHIVE_PATH = 'M6.5 8C6.22386 8 6 8.22386 6 8.5C6 8.77614 6.22386 9 6.5 9H9.5C9.77614 9 10 8.77614 10 8.5C10 8.22386 9.77614 8 9.5 8H6.5ZM1 3.5C1 2.67157 1.67157 2 2.5 2H13.5C14.3284 2 15 2.67157 15 3.5V4.5C15 5.15311 14.5826 5.70873 14 5.91465V11.5C14 12.8807 12.8807 14 11.5 14H4.5C3.11929 14 2 12.8807 2 11.5V5.91465C1.4174 5.70873 1 5.15311 1 4.5V3.5ZM2.5 3C2.22386 3 2 3.22386 2 3.5V4.5C2 4.77614 2.22386 5 2.5 5H13.5C13.7761 5 14 4.77614 14 4.5V3.5C14 3.22386 13.7761 3 13.5 3H2.5ZM3 6V11.5C3 12.3284 3.67157 13 4.5 13H11.5C12.3284 13 13 12.3284 13 11.5V6H3Z'
const WORKTREE_PATH = 'M12.854 14.8542L14.854 12.8542C15.049 12.6592 15.049 12.3422 14.854 12.1472L12.854 10.1472C12.659 9.95223 12.342 9.95223 12.147 10.1472C11.952 10.3422 11.952 10.6592 12.147 10.8542L13.293 12.0002H8.5C8.225 12.0002 8 11.7752 8 11.5002V5.50023C8 5.22523 8.225 5.00023 8.5 5.00023H13.293L12.147 6.14623C12.049 6.24423 12.001 6.37223 12.001 6.50023C12.001 6.62823 12.05 6.75623 12.147 6.85423C12.342 7.04923 12.659 7.04923 12.854 6.85423L14.854 4.85423C15.049 4.65923 15.049 4.34223 14.854 4.14723L12.854 2.14723C12.659 1.95223 12.342 1.95223 12.147 2.14723C11.952 2.34223 11.952 2.65923 12.147 2.85423L13.293 4.00023H8.5C7.673 4.00023 7 4.67323 7 5.50023V8.00023H1.5C1.224 8.00023 1 8.22423 1 8.50023C1 8.77623 1.224 9.00023 1.5 9.00023H7V11.5002C7 12.3272 7.673 13.0002 8.5 13.0002H13.293L12.147 14.1462C12.049 14.2442 12.001 14.3722 12.001 14.5002C12.001 14.6282 12.05 14.7562 12.147 14.8542C12.342 15.0492 12.659 15.0492 12.854 14.8542Z'
const BRANCH_PATH = 'M14 5.5C14 4.121 12.879 3 11.5 3C10.121 3 9 4.121 9 5.5C9 6.682 9.826 7.669 10.93 7.928C10.744 8.546 10.177 9 9.5 9H6.5C5.935 9 5.419 9.195 5 9.512V4.949C6.14 4.717 7 3.707 7 2.5C7 1.121 5.879 0 4.5 0C3.121 0 2 1.121 2 2.5C2 3.708 2.86 4.717 4 4.949V11.05C2.86 11.282 2 12.292 2 13.499C2 14.878 3.121 15.999 4.5 15.999C5.879 15.999 7 14.878 7 13.499C7 12.317 6.174 11.33 5.07 11.071C5.256 10.453 5.823 9.999 6.5 9.999H9.5C10.723 9.999 11.74 9.115 11.954 7.953C13.116 7.738 14 6.723 14 5.5ZM3 2.5C3 1.673 3.673 1 4.5 1C5.327 1 6 1.673 6 2.5C6 3.327 5.327 4 4.5 4C3.673 4 3 3.327 3 2.5ZM6 13.5C6 14.327 5.327 15 4.5 15C3.673 15 3 14.327 3 13.5C3 12.673 3.673 12 4.5 12C5.327 12 6 12.673 6 13.5ZM11.5 7C10.673 7 10 6.327 10 5.5C10 4.673 10.673 4 11.5 4C12.327 4 13 4.673 13 5.5C13 6.327 12.327 7 11.5 7Z'
const TAG_PATH = 'M11 6C10.4477 6 10 5.55228 10 5C10 4.44772 10.4477 4 11 4C11.5523 4 12 4.44772 12 5C12 5.55228 11.5523 6 11 6ZM2.58722 10.1357C1.80426 9.3566 1.80426 8.0934 2.58722 7.31428L7.32688 2.59785C7.70082 2.22574 8.20735 2.01572 8.73617 2.01353L11.9867 2.00002C13.1029 1.99538 14.008 2.89877 13.9999 4.00947L13.9755 7.3725C13.9717 7.89662 13.7608 8.3982 13.3884 8.76882L8.71865 13.4157C7.93569 14.1948 6.66627 14.1948 5.88331 13.4157L2.58722 10.1357ZM3.29605 8.01964C2.90458 8.4092 2.90458 9.0408 3.29606 9.43036L6.59214 12.7103C6.98362 13.0999 7.61834 13.0999 8.00982 12.7103L12.6795 8.06346C12.8658 7.87815 12.9712 7.62736 12.9731 7.3653L12.9975 4.00227C13.0016 3.44692 12.549 2.99522 11.9909 2.99754L8.74036 3.01105C8.47595 3.01215 8.22268 3.11716 8.03571 3.30321L3.29605 8.01964Z'
const COMMIT_PATH = 'M11.5 8C11.5 6.24 10.194 4.779 8.5 4.536V1.5C8.5 1.224 8.276 1 8 1C7.724 1 7.5 1.224 7.5 1.5V4.536C5.806 4.779 4.5 6.24 4.5 8C4.5 9.76 5.806 11.221 7.5 11.464V14.5C7.5 14.776 7.724 15 8 15C8.276 15 8.5 14.776 8.5 14.5V11.464C10.194 11.221 11.5 9.76 11.5 8ZM8 10.5C6.621 10.5 5.5 9.378 5.5 8C5.5 6.622 6.621 5.5 8 5.5C9.379 5.5 10.5 6.622 10.5 8C10.5 9.378 9.379 10.5 8 10.5Z'
const SYNC_PATH = 'M14 3.5V6.5C14 6.78 13.78 7 13.5 7H10.5C10.22 7 9.99999 6.78 9.99999 6.5C9.99999 6.22 10.22 6 10.5 6H12.58C11.78 4.17 10.01 3 7.99999 3C5.77999 3 3.79999 4.5 3.18999 6.64C3.12999 6.86 2.92999 7 2.70999 7C2.65999 7 2.61999 7 2.56999 6.98C2.29999 6.9 2.14999 6.63 2.22999 6.36C2.95999 3.79 5.32999 2 7.99999 2C10.05 2 11.91 3.02 13 4.69V3.5C13 3.22 13.22 3 13.5 3C13.78 3 14 3.22 14 3.5ZM13.42 9.02C13.16 8.95 12.88 9.1 12.8 9.37C12.19 11.51 10.22 13.01 7.98999 13.01C5.97999 13.01 4.20999 11.84 3.40999 10.01H5.48999C5.76999 10.01 5.98999 9.79 5.98999 9.51C5.98999 9.23 5.76999 9.01 5.48999 9.01H2.48999C2.20999 9.01 1.98999 9.23 1.98999 9.51V12.51C1.98999 12.79 2.20999 13.01 2.48999 13.01C2.76999 13.01 2.98999 12.79 2.98999 12.51V11.32C4.07999 12.98 5.93999 14.01 7.98999 14.01C10.66 14.01 13.03 12.22 13.76 9.65C13.84 9.38 13.68 9.11 13.41 9.03L13.42 9.02Z'
const CLOUD_UPLOAD_PATH = 'M11.5 7C9.015 7 7 9.015 7 11.5C7 13.985 9.015 16 11.5 16C13.985 16 16 13.985 16 11.5C16 9.015 13.985 7 11.5 7ZM13.854 11.854C13.659 12.049 13.342 12.049 13.147 11.854L12.001 10.708V14.001C12.001 14.277 11.777 14.501 11.501 14.501C11.225 14.501 11.001 14.277 11.001 14.001V10.708L9.855 11.854C9.66 12.049 9.343 12.049 9.148 11.854C8.953 11.659 8.953 11.342 9.148 11.147L11.148 9.147C11.196 9.099 11.251 9.063 11.31 9.039C11.368 9.015 11.432 9.001 11.498 9.001H11.504C11.571 9.001 11.634 9.015 11.692 9.039C11.75 9.063 11.805 9.099 11.852 9.145L11.855 9.148L13.855 11.148C14.05 11.343 14.05 11.66 13.855 11.855L13.854 11.854ZM4.25 12H6V13H4.25C2.455 13 1 11.545 1 9.75C1 8.029 2.338 6.62 4.03 6.507C4.273 4.53 5.958 3 8 3C9.862 3 11.411 4.278 11.857 6H10.811C10.397 4.838 9.303 4 8 4C6.343 4 5 5.343 5 7C5 7.276 4.776 7.5 4.5 7.5H4.25C3.007 7.5 2 8.507 2 9.75C2 10.993 3.007 12 4.25 12Z'

function RepositoryGlyph(props: { kind: GitRepository['kind'], selected: boolean }): ReactNode {
  if (props.kind === 'submodule')
    return <Glyph><path d={ARCHIVE_PATH} /></Glyph>
  if (props.kind === 'worktree')
    return <Glyph><path d={WORKTREE_PATH} /></Glyph>
  return <Glyph><path d={props.selected ? REPO_SELECTED_PATH : REPO_PATH} /></Glyph>
}

function HeadGlyph(props: { type: GitRepositoryHead['type'] }): ReactNode {
  if (props.type === 'tag')
    return <Glyph size={13}><path d={TAG_PATH} /></Glyph>
  if (props.type === 'commit')
    return <Glyph size={13}><path d={COMMIT_PATH} /></Glyph>
  return <Glyph size={13}><path d={BRANCH_PATH} /></Glyph>
}

export function RepositoriesSection(props: RepositoriesSectionProps): ReactNode {
  const { scope, repositories, activeRoot, open, onOpenChange, disabled, onSelect, onCheckout, onSync, onPublish } = props
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [branchMenu, setBranchMenu] = useState<BranchMenuState | null>(null)
  const [branchList, setBranchList] = useState<BranchListState | null>(null)
  const branchRequest = useRef<{ generation: number, controller: AbortController | null }>({ generation: 0, controller: null })
  const scopeKey = `${scope.sessionId}\u0000${scope.cwd ?? ''}`
  const lastScope = useRef(scopeKey)

  const closeBranchMenu = useCallback((): void => {
    branchRequest.current.generation += 1
    branchRequest.current.controller?.abort()
    branchRequest.current.controller = null
    setBranchMenu(null)
    setBranchList(null)
  }, [])

  useEffect(() => {
    if (lastScope.current === scopeKey)
      return
    lastScope.current = scopeKey
    closeBranchMenu()
    setOverrides({})
  }, [scopeKey, closeBranchMenu])

  useEffect(() => () => {
    branchRequest.current.generation += 1
    branchRequest.current.controller?.abort()
  }, [])

  const tree = useMemo(() => buildRepositoryTree(repositories), [repositories])
  const isOpen = useCallback((node: RepositoryTreeNode): boolean => {
    const key = repositoryTreeKey(node.repo.root)
    return overrides[key] ?? node.depth === 0
  }, [overrides])
  const rows = useMemo(() => visibleRepositoryRows(tree, isOpen), [tree, isOpen])

  const toggle = (node: RepositoryTreeNode): void => {
    const key = repositoryTreeKey(node.repo.root)
    setOverrides(previous => ({ ...previous, [key]: !(previous[key] ?? node.depth === 0) }))
  }

  const openBranchMenu = (repo: GitRepository, event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    if (disabled)
      return
    const rect = event.currentTarget.getBoundingClientRect()
    branchRequest.current.controller?.abort()
    const generation = branchRequest.current.generation + 1
    const controller = new AbortController()
    branchRequest.current = { generation, controller }
    setBranchMenu({ root: repo.root, x: rect.right, y: rect.bottom })
    setBranchList({
      root: repo.root,
      current: '',
      names: [],
      loading: true,
      failed: false,
    })
    const targetScope: SessionScope = { ...scope, repoRoot: repo.root }
    void api.gitBranch(targetScope, undefined, controller.signal).then((result) => {
      if (branchRequest.current.generation !== generation || controller.signal.aborted)
        return
      setBranchList({
        root: repo.root,
        current: result.current,
        names: result.names,
        loading: false,
        failed: false,
      })
    }).catch(() => {
      if (branchRequest.current.generation !== generation || controller.signal.aborted)
        return
      setBranchList({
        root: repo.root,
        current: '',
        names: [],
        loading: false,
        failed: true,
      })
    })
  }

  const trailingAction = (repo: GitRepository): TrailingAction | undefined => {
    const head = repo.head
    if (head === undefined)
      return undefined
    if (head.type === 'branch') {
      if (head.hash === '') {
        return {
          kind: 'sync',
          enabled: false,
          title: t('gitSyncUnavailable'),
        }
      }
      if (repo.upstream !== undefined) {
        return {
          kind: 'sync',
          enabled: true,
          title: t('gitSync'),
          run: onSync,
        }
      }
      if (repo.hasRemotes) {
        return {
          kind: 'publish',
          enabled: true,
          title: t('gitPublishBranch'),
          run: onPublish,
        }
      }
      return undefined
    }
    if (head.type === 'tag') {
      return repo.hasRemotes
        ? {
            kind: 'publish',
            enabled: false,
            title: t('gitPublishBranch'),
          }
        : undefined
    }
    return {
      kind: 'sync',
      enabled: false,
      title: t('gitDetached'),
    }
  }

  const menuItems = branchList === null
    ? []
    : branchList.loading
      ? [
          {
            id: 'loading',
            label: t('loading'),
            disabled: true,
          },
        ]
      : branchList.failed
        ? [
            {
              id: 'failed',
              label: t('error'),
              disabled: true,
            },
          ]
        : branchList.names.length === 0
          ? [
              {
                id: 'none',
                label: t('gitBranchesUnavailable'),
                disabled: true,
              },
            ]
          : branchList.names.map(name => ({ id: name, label: name, disabled }))

  const renderRow = (node: RepositoryTreeNode): ReactNode => {
    const { repo, depth } = node
    const active = activeRoot !== undefined && repositoryTreeKey(repo.root) === repositoryTreeKey(activeRoot)
    const expanded = isOpen(node)
    const hasChildren = node.children.length > 0
    const head = repo.head
    const trailing = trailingAction(repo)
    const menuOpen = branchMenu !== null && repositoryTreeKey(branchMenu.root) === repositoryTreeKey(repo.root)
    return (
      <div
        key={repo.root}
        className={css.repoRow}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={active}
        aria-expanded={hasChildren ? expanded : undefined}
        data-scm-repo-row={repo.root}
        data-repo-root={repo.root}
        data-repo-kind={repo.kind}
        data-repo-name={repo.name}
        data-repo-depth={depth}
        data-active={active ? 'true' : undefined}
        style={{ paddingLeft: 6 + depth * 16 }}
      >
        {hasChildren
          ? (
              <button
                type="button"
                className={css.repoDisclosure}
                data-repo-disclosure={repo.root}
                aria-expanded={expanded}
                aria-label={`${expanded
                  ? t('gitCollapseRepository')
                  : t('gitExpandRepository')} ${repo.name}`}
                onClick={(event) => { event.stopPropagation(); toggle(node) }}
              >
                <span className={css.repoChevron} data-open={expanded ? 'true' : undefined}>
                  {expanded
                    ? <IconChevronDownOutlineRegular size={12} />
                    : <IconChevronRightOutlineRegular size={12} />}
                </span>
              </button>
            )
          : <span className={css.repoDisclosure} aria-hidden="true" />}
        <button
          type="button"
          className={css.repoMain}
          title={repo.root}
          disabled={disabled && !active}
          aria-current={active ? 'true' : undefined}
          onClick={() => {
            if (!active)
              onSelect(repo.root)
          }}
        >
          <span className={css.repoIcon} data-kind={repo.kind} data-selected={active ? 'true' : undefined}>
            <RepositoryGlyph kind={repo.kind} selected={active} />
          </span>
          <span className={css.repoName}>{repo.name}</span>
        </button>
        {head !== undefined && (
          <button
            type="button"
            className={css.repoBranch}
            data-repo-branch={repo.root}
            data-head-type={head.type}
            title={`${t('branch')}: ${head.name}`}
            aria-label={`${t('branch')}: ${head.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={disabled}
            onClick={(event) => { openBranchMenu(repo, event) }}
          >
            <span className={css.repoHeadIcon}><HeadGlyph type={head.type} /></span>
            <span className={css.repoBranchName}>{head.name}</span>
          </button>
        )}
        {trailing !== undefined && (
          <button
            type="button"
            className={css.repoAction}
            data-repo-action={trailing.kind}
            data-repo-action-root={repo.root}
            title={trailing.title}
            aria-label={trailing.title}
            disabled={disabled || !trailing.enabled}
            onClick={(event) => {
              event.stopPropagation(); if (trailing.run !== undefined)
                trailing.run(repo)
            }}
          >
            {trailing.kind === 'sync'
              ? <Glyph size={14}><path d={SYNC_PATH} /></Glyph>
              : <Glyph size={14}><path d={CLOUD_UPLOAD_PATH} /></Glyph>}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className={css.root} data-repositories-section>
      <WorkbenchSection
        title={t('gitRepositories')}
        open={open}
        onOpenChange={onOpenChange}
        headerClassName={css.header}
        bodyClassName={css.body}
      >
        <div className={css.list} role="tree" aria-label={t('gitRepositories')} data-repo-tree>
          {rows.map(renderRow)}
        </div>
      </WorkbenchSection>
      <Menu
        open={branchMenu !== null}
        onClose={closeBranchMenu}
        portal
        compact
        autoFocus
        align="end"
        anchor={<span />}
        anchorPoint={branchMenu === null
          ? undefined
          : { x: branchMenu.x, y: branchMenu.y }}
        items={menuItems}
        selectedId={branchList?.current === ''
          ? undefined
          : branchList?.current}
        onSelect={(name) => {
          const target = branchList
          if (target === null)
            return
          closeBranchMenu()
          if (name !== target.current)
            onCheckout(target.root, name)
        }}
      />
    </div>
  )
}

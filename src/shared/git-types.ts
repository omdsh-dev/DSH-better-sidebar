/**
 * Shared Git wire types consumed by both the host Git layer and the browser
 * client (kept Node-free so client bundles never import from `src/host/`).
 */

/**
 * One commit's metadata, exactly what the details card renders (the graph
 *  page has the same shape; a history row does not, which is why the card can
 *  ask the host for it).
 */
export interface GitCommitInfo {
  /** Short hash (7 chars, display). */
  hash: string
  /**
   * Full 40-char hash (the card's copy chip, and the revision the content
   *  view reads a file from).
   */
  hashFull: string
  /** Full parent hashes in Git's order; root commits have none. */
  parents: string[]
  subject: string
  author: string
  /** ISO 8601 author date (`%ai`). */
  date: string
  /**
   * Decoration names in the graph's vocabulary (`main`, `origin/main`,
   *  `tag: v1`, `HEAD`), never Git's `HEAD -> main` arrow form.
   */
  refs: string[]
  /**
   * Raw message body (`%B`): the first line is the subject, the rest is the
   *  markdown block the card renders under it.
   */
  message: string
}

export interface GitGraphEntry {
  hash: string
  hashFull: string
  parents: string[]
  subject: string
  author: string
  date: string
  refs: string[]
  message: string
}

export interface GitGraphBranch {
  ref: string
  name: string
  hashFull: string
}

/**
 * One author identity of the inventory: the mailmap-resolved `Name <email>`
 *  key the filter matches on.
 */
export interface GitGraphAuthor { name: string, email: string }

export interface GitGraphOptions {
  branch?: string
  author?: string
  count?: number
  cursor?: string
}

export interface GitGraphResult {
  isRepo: boolean
  root?: string
  entries: GitGraphEntry[]
  branches: GitGraphBranch[]
  /**
   * Every author of the current scope (the branch filter applies), most
   *  active first. Independent of the author filter, so the picker keeps its
   *  options while one of them is selected.
   */
  authors: GitGraphAuthor[]
  hasMore: boolean
  nextCursor?: string
  snapshot: string
}

/** The HEAD summary of one repository row in the Source Control Repositories tree. */
export interface GitRepositoryHead {
  /** Branch, tag, or a detached commit. */
  type: 'branch' | 'tag' | 'commit'
  /** Branch name, tag name, or the 8-character commit hash. */
  name: string
  /** Full HEAD commit hash; empty for an unborn branch. */
  hash: string
}

/** One discovered repository of the workspace for the Repositories tree. */
export interface GitRepository {
  /** Absolute checkout root (the same spelling discovery returns). */
  root: string
  /** Display name: the repository directory's basename. */
  name: string
  /** Repository kind, matching VS Code's Source Control Repositories view. */
  kind: 'repository' | 'submodule' | 'worktree'
  /** Parent repository root for submodules and linked worktrees, when open. */
  parentRoot?: string
  /** HEAD summary; absent only when Git could not identify a HEAD. */
  head?: GitRepositoryHead
  /** Native tracking ref (e.g. origin/main); never inferred from a remote. */
  upstream?: string
  ahead?: number
  behind?: number
  /** Whether the repository has at least one configured remote. */
  hasRemotes: boolean
}

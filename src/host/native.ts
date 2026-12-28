import type { NativeExcludeSpec } from './fs/exclude-patterns.ts'
/**
 * Optional Rust N-API accelerator bridge for host-side filesystem and Git
 * hotpaths (`fs-tree`, `fs-search`, `git`).
 *
 * Loading is strictly optional and lazy: if `DSH_BETTER_SIDEBAR_DISABLE_NATIVE=1`
 * is set, or the compiled `.node` binary is absent, incompatible with the host
 * platform/ABI, or fails to load for any reason, {@link getNativeAddon} returns
 * `undefined` silently and every caller falls back to its pure-Node path.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** One directory row returned by the native `listDirectoryNative` binding. */
export interface NativeFsEntry {
  name: string
  path: string
  isDir: boolean
  hidden: boolean
  isSymlink: boolean
  broken: boolean
  compact?: boolean
}

/** One listed directory level returned by `listDirectoryNative`. */
export interface NativeFsListing {
  path: string
  entries: NativeFsEntry[]
  truncated: boolean
}

/** Permission failure payload returned when `searchFilesNative` cannot open its root. */
export interface NativePermissionError {
  code: string
  message: string
}

/** Input options passed to `searchFilesNative`. */
export interface NativeSearchOptions {
  root: string
  query: string
  maxMatches: number
  maxVisited: number
  parallel: boolean
  exclude?: NativeExcludeSpec
}

/** Output returned by `searchFilesNative`. */
export interface NativeSearchResult {
  matches: string[]
  dirs: string[]
  truncated: boolean
  rootPermissionError?: NativePermissionError
}

/** Line-count summary returned by `gitStatusNative`. */
export interface NativeGitLineCounts {
  binary: boolean
  additions: number
  deletions: number
}

/** One status entry returned by `gitStatusNative`. */
export interface NativeGitStatusEntry {
  path: string
  xy: string
  staged?: NativeGitLineCounts
  unstaged?: NativeGitLineCounts
}

/** Status snapshot returned by `gitStatusNative`. */
export interface NativeGitStatus {
  branch?: string
  upstream?: string
  ahead?: number
  behind?: number
  detached?: boolean
  operation?: string
  entries: NativeGitStatusEntry[]
  truncated: boolean
}

/**
 * Contract signature that the compiled Rust N-API addon must return from
 * `nativeContractSignature()`. Any mismatch (e.g. a stale `.node` left over
 * after updating TypeScript) causes {@link getNativeAddon} to reject the binary
 * before any native call and fall back cleanly to the pure-Node path.
 */
export const EXPECTED_NATIVE_CONTRACT_SIGNATURE
  = 'dsh-better-sidebar-native:v1:listDirectory|searchFiles|discoverRepoRoots|gitStatus'

/**
 * Runtime surface exported by the optional native addon. Prebuilt binaries
 * ship as `native/prebuilds/<platform>-<arch>/dsh_better_sidebar_native.node`;
 * a local `pnpm build:native` writes to the same path.
 */
export interface SidebarNativeAddon {
  nativeContractSignature: () => string
  listDirectoryNative: (path: string, maxEntries: number, exclude?: NativeExcludeSpec) => Promise<NativeFsListing>
  searchFilesNative: (options: NativeSearchOptions) => Promise<NativeSearchResult>
  discoverRepoRootsNative: (cwd: string, maxDepth: number, limit: number) => Promise<string[] | null>
  gitStatusNative: (root: string, limit: number) => Promise<NativeGitStatus | null>
}

const ADDON_FILENAME = 'dsh_better_sidebar_native.node'
const PACKAGE_NAME = 'dsh-better-sidebar'
const requireFromHere = createRequire(import.meta.url)

/** `undefined` = not attempted yet; `null` = attempted and unavailable. */
let cachedAddon: SidebarNativeAddon | null | undefined

/** Validate that a loaded module matches the expected contract signature and exports. */
export function isAddonShape(candidate: unknown): candidate is SidebarNativeAddon {
  if (candidate === null || typeof candidate !== 'object')
return false
  const record = candidate as Record<string, unknown>
  if (typeof record.nativeContractSignature !== 'function')
return false
  try {
    if ((record.nativeContractSignature as () => unknown)() !== EXPECTED_NATIVE_CONTRACT_SIGNATURE) {
      return false
    }
  }
 catch {
    return false
  }
  return typeof record.listDirectoryNative === 'function'
    && typeof record.searchFilesNative === 'function'
    && typeof record.discoverRepoRootsNative === 'function'
    && typeof record.gitStatusNative === 'function'
}

/** Locate the package root from source execution (`src/host/native.ts`) or a bundled host artifact (`lib/index.js` / `lib/clues.js`). */
function packageRootCandidates(here: string): string[] {
  const roots: string[] = []
  for (const candidate of [
resolve(here, '..', '..'),
resolve(here, '..'),
]) {
    try {
      const manifest = JSON.parse(readFileSync(resolve(candidate, 'package.json'), 'utf8')) as { name?: unknown }
      if (manifest.name === PACKAGE_NAME)
        roots.push(candidate)
    }
    catch {
      // Not a package root (source layout has one more level to climb).
    }
  }
  return roots
}

/** Ordered addon paths; an explicit env override is authoritative (and still failure-tolerant). */
function addonCandidates(): string[] {
  const explicit = process.env.DSH_BETTER_SIDEBAR_NATIVE_PATH
  if (explicit !== undefined && explicit !== '') {
    return [
resolve(explicit),
]
}
  const here = dirname(fileURLToPath(import.meta.url))
  return packageRootCandidates(here).flatMap(root => [
    // Packaged prebuild for the host platform/arch.
    resolve(root, 'native', 'prebuilds', `${process.platform}-${process.arch}`, ADDON_FILENAME),
    // Legacy/local build location kept for developers.
    resolve(root, 'native', ADDON_FILENAME),
  ])
}

function loadAddonOnce(): SidebarNativeAddon | null {
  const candidates = addonCandidates()
  for (const candidate of candidates) {
    try {
      const loaded: unknown = requireFromHere(candidate)
      if (isAddonShape(loaded))
        return loaded
    }
    catch {
      // Missing binary or incompatible ABI/arch: try next candidate or fall back cleanly.
    }
  }
  return null
}

/**
 * Return the loaded native N-API addon when available and enabled, or
 * `undefined` to trigger the pure-Node fallback.
 *
 * Checking `DSH_BETTER_SIDEBAR_DISABLE_NATIVE` on every call lets tests and
 * operators toggle fallback mode dynamically without restarting the process.
 * `DSH_BETTER_SIDEBAR_NATIVE_PATH` optionally points at a specific `.node`
 * binary (used by tests and custom deployments); loading failures still
 * resolve to `undefined` rather than throwing.
 */
export function getNativeAddon(): SidebarNativeAddon | undefined {
  if (process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE === '1')
    return undefined
  if (cachedAddon === undefined) {
    cachedAddon = loadAddonOnce()
  }
  return cachedAddon ?? undefined
}

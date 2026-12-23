/**
 * File-type → recommended viewer plugins for the unsupported-file pane.
 *
 * The catalog is the single source of truth (shell/plugins-viewers.ts): each
 * viewer entry declares the extensions it previews, so a new catalog addition
 * becomes recommendable without a second mapping table. Matching is by
 * lowercase filename suffix, which handles Windows backslashes, uppercase
 * extensions and compound suffixes such as `.pdb.gz` / `.sf.cif`.
 */
import type { PluginEntry } from '../shell/plugins-shared.ts'
import { builtinViewerPlugins } from '../shell/plugins-viewers.ts'

/** Lowercase basename of one POSIX or Windows path. */
function fileNameOf(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return path.slice(slash + 1).toLowerCase()
}

/**
 * Whether a lowercase filename ends with `.ext` and has a real basename before
 * the dot (a dotfile named `.glb` has no extension to recommend from).
 */
function matchesExtension(fileName: string, ext: string): boolean {
  return ext.length > 0
    && fileName.length > ext.length + 1
    && fileName.endsWith(`.${ext}`)
}

/**
 * Recommended viewer catalog entries for one opened file path, in catalog
 * order. A path whose type no listed viewer handles returns an empty list.
 */
export function viewerRecommendationsFor(
  path: string,
  catalog: readonly PluginEntry[] = builtinViewerPlugins,
): readonly PluginEntry[] {
  const fileName = fileNameOf(path)
  if (fileName === '')
    return []
  return catalog.filter(entry => entry.exts?.some(ext => matchesExtension(fileName, ext.toLowerCase())) === true)
}

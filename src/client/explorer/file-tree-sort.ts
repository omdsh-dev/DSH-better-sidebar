/**
 * Explorer row ordering: the client-side sort behind the tree header's sort
 * control.
 *
 * The host already returns every level directory-first, case-insensitively by
 * name (`fs-tree.ts`'s `compareEntries`), but {@link DEFAULT_FILE_TREE_SORT}
 * deliberately does NOT reproduce it: the client orders names number-aware
 * (`v2` before `v10`), so the default order differs from the host's as soon as a
 * name carries digits. "Type" groups by extension
 * (the part after the last dot, lowercased), the way VS Code's "Sort by Type"
 * does; a directory has no extension, so with "folders first" off it lands
 * with the extension-less files and both fall back to the name order.
 *
 * Sorting runs on a COPY: the level cache is shared per absolute path (two
 * sessions reading one directory share an entry), so a cached listing must
 * never be reordered in place.
 */

/** The two orderings the control offers ("by modified time" is a separate issue). */
export type FileTreeSortKey = 'name' | 'type'

/** One explorer sort choice: the key plus the folders-first switch. */
export interface FileTreeSort {
  key: FileTreeSortKey
  /** Directories before files, whatever the key says. */
  dirsFirst: boolean
}

/** The default choice — natural (number-aware) name order, NOT the host's arrival order. */
export const DEFAULT_FILE_TREE_SORT: FileTreeSort = { key: 'name', dirsFirst: true }

/**
 * The extension shown as a row's "type": the text after the LAST dot,
 * lowercased, `''` for a directory or a dot-less name (a leading dot is a
 * hidden file's marker, not an extension, so `.gitignore` has none).
 */
export function typeOf(name: string, isDir: boolean): string {
  if (isDir)
    return ''
  const at = name.lastIndexOf('.')
  return at <= 0
    ? ''
    : name.slice(at + 1).toLowerCase()
}

/**
 * Natural ("number-aware") name order: each name splits into alternating
 * non-digit and digit runs. Non-digit runs compare by lowercased code unit, so
 * the host's case tie-break survives (names differing only in case fall back to
 * their original code-point order, `A` before `a`); digit runs compare by value
 * through BigInt, so `v2` precedes `v10` and a 20-digit number keeps every digit.
 * Digit runs of equal value are ordered by leading-zero count (fewer first: `v1`
 * before `v01`), then by what follows. The fall-through below gives any two
 * distinct names a non-zero, antisymmetric result, and NaN is never returned.
 */
function compareName(a: { name: string }, b: { name: string }): number {
  const na = a.name
  const nb = b.name
  const la = na.toLowerCase()
  const lb = nb.toLowerCase()
  let i = 0
  let j = 0
  while (i < la.length && j < lb.length) {
    const ca = la.charCodeAt(i)
    const cb = lb.charCodeAt(j)
    if (ca >= 48 && ca <= 57 && cb >= 48 && cb <= 57) {
      let ie = i
      let je = j
      while (ie < la.length && la.charCodeAt(ie) >= 48 && la.charCodeAt(ie) <= 57) ie++
      while (je < lb.length && lb.charCodeAt(je) >= 48 && lb.charCodeAt(je) <= 57) je++
      const sa = la.slice(i, ie)
      const sb = lb.slice(j, je)
      const va = BigInt(sa)
      const vb = BigInt(sb)
      if (va !== vb) {
        return va < vb
          ? -1
          : 1
      }
      let za = 0
      let zb = 0
      while (sa.charCodeAt(za) === 48) za++
      while (sb.charCodeAt(zb) === 48) zb++
      if (za !== zb) {
        return za < zb
          ? -1
          : 1
      }
      i = ie
      j = je
      continue
    }
    if (ca !== cb) {
      return ca < cb
        ? -1
        : 1
    }
    i++
    j++
  }
  if (i < la.length)
    return 1
  if (j < lb.length)
    return -1
  if (na === nb)
    return 0
  return na < nb
    ? -1
    : 1
}

/**
 * Order one level's rows for display. The input is never mutated (the level
 * cache is shared). The default {@link DEFAULT_FILE_TREE_SORT} is a natural
 * (number-aware) name order, so it is deliberately NOT `fs-tree.ts`'s server
 * order as soon as a name carries digits — that is a client-side choice; the
 * server-side `compareEntries` is untouched.
 *
 * @param entries - the level's rows, in host order.
 * @param sort - the caller's choice (key + folders-first switch).
 * @returns a new array; the rows themselves are the same objects.
 */
export function sortEntries<T extends { name: string, isDir: boolean }>(
  entries: readonly T[],
  sort: FileTreeSort,
): T[] {
  return [...entries].sort((a, b) => {
    if (sort.dirsFirst && a.isDir !== b.isDir) {
      return a.isDir
        ? -1
        : 1
    }
    if (sort.key === 'type') {
      const ta = typeOf(a.name, a.isDir)
      const tb = typeOf(b.name, b.isDir)
      if (ta !== tb) {
        return ta < tb
          ? -1
          : 1
      }
    }
    return compareName(a, b)
  })
}

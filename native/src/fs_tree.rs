use std::cmp::Ordering;
use std::fs;
use std::path::MAIN_SEPARATOR;

use napi::bindgen_prelude::{AsyncTask, Env, Result as NapiResult, Task};
use napi_derive::napi;
use rayon::prelude::*;

use crate::exclude::{ExcludeMatcher, NativeExcludeSpec};

/// Maximum directory rows probed for the singleton breadcrumb fold mark per level.
/// Matches `COMPACT_PROBE_MAX` in `src/host/fs/fs-tree.ts`.
const COMPACT_PROBE_MAX: usize = 32;

/// Minimum probes before dispatching to Rayon (avoids threadpool wake-up cost on small dirs).
const PARALLEL_PROBE_THRESHOLD: usize = 16;

/// One explorer row returned by `listDirectoryNative`.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeFsEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub hidden: bool,
    pub is_symlink: bool,
    pub broken: bool,
    pub compact: Option<bool>,
}

/// One listed directory level returned by `listDirectoryNative`.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeFsListing {
    pub path: String,
    pub entries: Vec<NativeFsEntry>,
    pub truncated: bool,
}

/// Compare two strings in JavaScript UTF-16 code-unit order (ASCII fast path).
pub fn cmp_utf16(a: &str, b: &str) -> Ordering {
    if a.is_ascii() && b.is_ascii() {
        return a.as_bytes().cmp(b.as_bytes());
    }
    a.encode_utf16().cmp(b.encode_utf16())
}

/// Compare two names case-insensitively with original-case tie-break, matching
/// `compareEntries` in `src/host/fs/fs-tree.ts`.
pub fn cmp_entry_names(a: &str, b: &str) -> Ordering {
    if a.is_ascii() && b.is_ascii() {
        for (ba, bb) in a.as_bytes().iter().zip(b.as_bytes().iter()) {
            let ord = ba.to_ascii_lowercase().cmp(&bb.to_ascii_lowercase());
            if ord != Ordering::Equal {
                return ord;
            }
        }
        let len_ord = a.len().cmp(&b.len());
        if len_ord != Ordering::Equal {
            return len_ord;
        }
        return a.as_bytes().cmp(b.as_bytes());
    }
    let la = a.to_lowercase();
    let lb = b.to_lowercase();
    let ord = cmp_utf16(&la, &lb);
    if ord != Ordering::Equal {
        return ord;
    }
    cmp_utf16(a, b)
}

fn compare_entries(a: &NativeFsEntry, b: &NativeFsEntry) -> Ordering {
    if a.is_dir != b.is_dir {
        return if a.is_dir {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    cmp_entry_names(&a.name, &b.name)
}

/// Whether `dir` holds exactly one effective non-symlink child (ignoring dot-prefixed
/// entries and entries matched by `exclude`).
fn has_singleton_child(dir: &str, exclude: Option<&ExcludeMatcher>) -> bool {
    let entries = match fs::read_dir(dir) {
        Ok(it) => it,
        Err(_) => return false,
    };
    let sep = MAIN_SEPARATOR;
    let dir_prefix = if dir.ends_with(sep) {
        dir.to_owned()
    } else {
        format!("{dir}{sep}")
    };
    let mut only_is_symlink: Option<bool> = None;

    for entry_res in entries {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => return false,
        };
        let name = match entry.file_name().into_string() {
            Ok(s) => s,
            Err(_) => return false,
        };
        if name.starts_with('.') {
            continue;
        }
        if let Some(matcher) = exclude {
            let mut full = String::with_capacity(dir_prefix.len() + name.len());
            full.push_str(&dir_prefix);
            full.push_str(&name);
            if matcher.is_excluded(&full, &name) {
                continue;
            }
        }
        if only_is_symlink.is_some() {
            return false;
        }
        let is_symlink = match entry.file_type() {
            Ok(ft) => ft.is_symlink(),
            Err(_) => return false,
        };
        only_is_symlink = Some(is_symlink);
    }

    only_is_symlink == Some(false)
}

/// Synchronous core implementation of `listDirectory`.
pub fn list_directory_sync(
    path: &str,
    max_entries: usize,
    exclude: Option<&ExcludeMatcher>,
) -> Result<NativeFsListing, String> {
    let read_dir = fs::read_dir(path).map_err(|err| err.to_string())?;
    let sep = MAIN_SEPARATOR;
    let prefix = if path.ends_with(sep) {
        path.to_owned()
    } else {
        format!("{path}{sep}")
    };

    struct RawEntry {
        name: String,
        is_dir: bool,
        is_symlink: bool,
    }

    let mut visible: Vec<RawEntry> = Vec::new();
    for entry_res in read_dir {
        let entry = entry_res.map_err(|err| err.to_string())?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "non-utf8 filename".to_owned())?;

        if let Some(matcher) = exclude {
            let mut full_path = String::with_capacity(prefix.len() + name.len());
            full_path.push_str(&prefix);
            full_path.push_str(&name);
            if matcher.is_excluded(&full_path, &name) {
                continue;
            }
        }

        let ft = entry.file_type().map_err(|err| err.to_string())?;
        let is_symlink = ft.is_symlink();
        let is_dir = !is_symlink && ft.is_dir();

        visible.push(RawEntry {
            name,
            is_dir,
            is_symlink,
        });
    }

    let truncated = visible.len() > max_entries;
    if truncated {
        if max_entries == 0 {
            visible.clear();
        } else {
            // Deterministic O(n) selection so truncated pages do not depend on
            // filesystem readdir hash order (e.g. ext4 paginated clue listings).
            visible.select_nth_unstable_by(max_entries, |a, b| {
                if a.is_dir != b.is_dir {
                    return if a.is_dir {
                        Ordering::Less
                    } else {
                        Ordering::Greater
                    };
                }
                cmp_entry_names(&a.name, &b.name)
            });
            visible.truncate(max_entries);
        }
    }

    let mut rows: Vec<NativeFsEntry> = Vec::with_capacity(visible.len());
    for item in visible {
        let mut full_path = String::with_capacity(prefix.len() + item.name.len());
        full_path.push_str(&prefix);
        full_path.push_str(&item.name);
        let hidden = item.name.starts_with('.');
        rows.push(NativeFsEntry {
            name: item.name,
            path: full_path,
            is_dir: item.is_dir,
            hidden,
            is_symlink: item.is_symlink,
            broken: false,
            compact: None,
        });
    }

    // Probe symlink targets (follows link chains like Node `stat`).
    let symlink_indices: Vec<usize> = rows
        .iter()
        .enumerate()
        .filter_map(|(idx, row)| row.is_symlink.then_some(idx))
        .collect();

    if symlink_indices.len() >= PARALLEL_PROBE_THRESHOLD {
        let probed: Vec<(usize, Option<bool>)> = crate::pool::install(|| {
            symlink_indices
                .par_iter()
                .map(|&idx| {
                    let target_is_dir = fs::metadata(&rows[idx].path).ok().map(|m| m.is_dir());
                    (idx, target_is_dir)
                })
                .collect()
        });
        for (idx, target_is_dir) in probed {
            if let Some(row) = rows.get_mut(idx) {
                match target_is_dir {
                    Some(is_dir) => {
                        row.is_dir = is_dir;
                        row.broken = false;
                    }
                    None => {
                        row.broken = true;
                    }
                }
            }
        }
    } else {
        for idx in symlink_indices {
            if let Some(row) = rows.get_mut(idx) {
                match fs::metadata(&row.path) {
                    Ok(meta) => {
                        row.is_dir = meta.is_dir();
                        row.broken = false;
                    }
                    Err(_) => {
                        row.broken = true;
                    }
                }
            }
        }
    }

    // Mark singleton-directory rows (skipped on truncated levels, capped at COMPACT_PROBE_MAX).
    if !truncated {
        let compact_indices: Vec<usize> = rows
            .iter()
            .enumerate()
            .filter_map(|(idx, row)| (row.is_dir && !row.broken).then_some(idx))
            .take(COMPACT_PROBE_MAX)
            .collect();

        if compact_indices.len() >= PARALLEL_PROBE_THRESHOLD {
            let results: Vec<(usize, bool)> = crate::pool::install(|| {
                compact_indices
                    .par_iter()
                    .map(|&idx| (idx, has_singleton_child(&rows[idx].path, exclude)))
                    .collect()
            });
            for (idx, is_compact) in results {
                if is_compact {
                    if let Some(row) = rows.get_mut(idx) {
                        row.compact = Some(true);
                    }
                }
            }
        } else {
            for idx in compact_indices {
                let is_compact = rows
                    .get(idx)
                    .is_some_and(|row| has_singleton_child(&row.path, exclude));
                if is_compact {
                    if let Some(row) = rows.get_mut(idx) {
                        row.compact = Some(true);
                    }
                }
            }
        }
    }

    rows.sort_by(compare_entries);

    Ok(NativeFsListing {
        path: path.to_owned(),
        entries: rows,
        truncated,
    })
}

/// Async N-API task for `listDirectoryNative`.
pub struct ListDirectoryTask {
    path: String,
    max_entries: usize,
    exclude: Option<NativeExcludeSpec>,
}

impl ListDirectoryTask {
    pub fn new(path: String, max_entries: u32, exclude: Option<NativeExcludeSpec>) -> Self {
        Self {
            path,
            max_entries: max_entries as usize,
            exclude,
        }
    }
}

impl Task for ListDirectoryTask {
    type Output = NativeFsListing;
    type JsValue = NativeFsListing;

    fn compute(&mut self) -> NapiResult<Self::Output> {
        let compiled = match &self.exclude {
            Some(spec) => ExcludeMatcher::compile(spec).map_err(napi::Error::from_reason)?,
            None => None,
        };
        list_directory_sync(&self.path, self.max_entries, compiled.as_ref())
            .map_err(napi::Error::from_reason)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> NapiResult<Self::JsValue> {
        Ok(output)
    }
}

/// Asynchronous directory listing exposed to Node.js.
#[napi]
pub fn list_directory_native(
    path: String,
    max_entries: u32,
    exclude: Option<NativeExcludeSpec>,
) -> AsyncTask<ListDirectoryTask> {
    AsyncTask::new(ListDirectoryTask::new(path, max_entries, exclude))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(prefix: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn sorts_dirs_first_and_marks_compact_singletons() {
        let dir = make_temp_dir("dsh-native-tree");
        let chain = dir.join("Alpha").join("inner");
        let _ = fs::create_dir_all(&chain);
        let _ = fs::write(dir.join("Alpha").join(".DS_Store"), "junk");
        let _ = fs::create_dir_all(dir.join("beta"));
        let _ = fs::write(dir.join("beta").join("a.txt"), "a");
        let _ = fs::write(dir.join("beta").join("b.txt"), "b");
        let _ = fs::write(dir.join("z.txt"), "z");
        let _ = fs::write(dir.join("A.txt"), "a");
        let _ = fs::write(dir.join(".hidden"), "h");

        let path_str = dir.to_string_lossy().to_string();
        let listing = list_directory_sync(&path_str, 100, None);
        let _ = fs::remove_dir_all(&dir);

        let listing = match listing {
            Ok(l) => l,
            Err(e) => panic!("list_directory_sync failed: {e}"),
        };
        assert!(!listing.truncated);
        let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "beta", ".hidden", "A.txt", "z.txt"]);
        assert_eq!(listing.entries[0].compact, Some(true));
        assert_eq!(listing.entries[1].compact, None);
        assert!(listing.entries[2].hidden);
    }
}

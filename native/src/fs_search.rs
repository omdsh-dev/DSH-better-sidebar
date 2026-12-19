use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, MAIN_SEPARATOR};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

use napi::bindgen_prelude::{AsyncTask, Env, Result as NapiResult, Task};
use napi_derive::napi;
use rayon::prelude::*;

use crate::exclude::{ExcludeMatcher, NativeExcludeSpec};
use crate::fs_tree::cmp_utf16;

/// Noise directory names excluded from file search (case-insensitive).
/// Exact mirror of `SKIP_DIR_NAMES` in `src/host/fs/search-engines.ts`.
const SKIP_DIR_NAMES: &[&str] = &[
    ".git",
    "node_modules",
    ".pnpm-store",
    ".yarn",
    ".turbo",
    ".turbopack",
    ".next",
    ".nuxt",
    ".output",
    ".cache",
    ".parcel-cache",
    "coverage",
    "dist",
    "build",
    "out",
    ".worktrees",
    ".worktree",
    "target",
    "venv",
    ".venv",
    "__pycache__",
    ".umi",
    ".umi-production",
    ".dumi",
];

fn is_skip_dir_name(name: &str) -> bool {
    SKIP_DIR_NAMES
        .iter()
        .any(|skip| name.eq_ignore_ascii_case(skip))
}

/// Permission error details when the search root itself cannot be opened.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativePermissionError {
    pub code: String,
    pub message: String,
}

/// Input options for `searchFilesNative`.
#[napi(object)]
#[derive(Clone, Debug)]
pub struct NativeSearchOptions {
    pub root: String,
    pub query: String,
    pub max_matches: u32,
    pub max_visited: u32,
    pub parallel: bool,
    pub exclude: Option<NativeExcludeSpec>,
}

/// Output of `searchFilesNative`.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeSearchResult {
    pub matches: Vec<String>,
    pub dirs: Vec<String>,
    pub truncated: bool,
    pub root_permission_error: Option<NativePermissionError>,
}

/// Compiled case-insensitive substring matcher (zero-allocation ASCII fast path).
enum NeedleMatcher {
    Ascii {
        lower: Vec<u8>,
        first_lower: u8,
        first_upper: u8,
    },
    Unicode {
        lower: String,
    },
}

impl NeedleMatcher {
    fn new(needle_lower: &str) -> Self {
        if needle_lower.is_ascii() && !needle_lower.is_empty() {
            let bytes = needle_lower.as_bytes().to_vec();
            let first_lower = bytes[0];
            let first_upper = first_lower.to_ascii_uppercase();
            Self::Ascii {
                lower: bytes,
                first_lower,
                first_upper,
            }
        } else {
            Self::Unicode {
                lower: needle_lower.to_owned(),
            }
        }
    }

    #[inline]
    fn is_match(&self, haystack: &str) -> bool {
        match self {
            Self::Ascii {
                lower,
                first_lower,
                first_upper,
            } => {
                let h = haystack.as_bytes();
                let nlen = lower.len();
                if h.len() < nlen {
                    return false;
                }
                let mut offset = 0;
                let limit = h.len() - nlen + 1;
                while offset < limit {
                    let found = if first_lower == first_upper {
                        memchr::memchr(*first_lower, &h[offset..limit])
                    } else {
                        memchr::memchr2(*first_lower, *first_upper, &h[offset..limit])
                    };
                    let Some(pos) = found else {
                        return false;
                    };
                    let idx = offset + pos;
                    if h[idx..idx + nlen].eq_ignore_ascii_case(lower) {
                        return true;
                    }
                    offset = idx + 1;
                }
                false
            }
            Self::Unicode { lower } => haystack.to_lowercase().contains(lower.as_str()),
        }
    }
}

fn has_platform_separator(query: &str) -> bool {
    if cfg!(windows) {
        query.contains('/') || query.contains('\\')
    } else {
        query.contains('/')
    }
}

fn permission_code(err: &std::io::Error) -> Option<&'static str> {
    if err.kind() != ErrorKind::PermissionDenied {
        return None;
    }
    #[cfg(unix)]
    {
        // Linux/macOS: EPERM = 1, EACCES = 13.
        if err.raw_os_error() == Some(1) {
            return Some("EPERM");
        }
    }
    Some("EACCES")
}

fn is_directory_entry(abs_path: &Path, is_dir: bool, is_symlink: bool) -> bool {
    if is_dir {
        return true;
    }
    if !is_symlink {
        return false;
    }
    fs::metadata(abs_path).map(|m| m.is_dir()).unwrap_or(false)
}

/// Deterministic DFS walk matching `searchFilesPlain` in `src/host/fs/fs-search.ts`.
fn search_deterministic(
    root: &str,
    matcher: &NeedleMatcher,
    match_full_path: bool,
    max_matches: usize,
    max_visited: usize,
    exclude: Option<&ExcludeMatcher>,
) -> NativeSearchResult {
    struct State<'a> {
        matcher: &'a NeedleMatcher,
        match_full_path: bool,
        max_matches: usize,
        max_visited: usize,
        exclude: Option<&'a ExcludeMatcher>,
        matches: Vec<String>,
        dirs: Vec<String>,
        visited: usize,
        truncated: bool,
    }

    fn walk(dir: &Path, rel_dir: &str, state: &mut State<'_>) {
        if state.truncated {
            return;
        }
        let read_dir = match fs::read_dir(dir) {
            Ok(rd) => rd,
            Err(_) => return,
        };
        let mut entries: Vec<(String, std::fs::FileType)> = Vec::new();
        for item in read_dir {
            let Ok(entry) = item else { continue };
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            entries.push((name, ft));
        }
        entries.sort_by(|(a, _), (b, _)| cmp_utf16(a, b));

        for (name, ft) in entries {
            state.visited += 1;
            if state.visited > state.max_visited {
                state.truncated = true;
                return;
            }
            if is_skip_dir_name(&name) {
                continue;
            }
            let is_dir = ft.is_dir();
            let is_symlink = ft.is_symlink();
            let need_rel =
                state.match_full_path || state.exclude.is_some() || (is_dir && !is_symlink);

            let mut rel_path_opt: Option<String> = if need_rel {
                Some(if rel_dir.is_empty() {
                    name.clone()
                } else {
                    let mut s = String::with_capacity(rel_dir.len() + 1 + name.len());
                    s.push_str(rel_dir);
                    s.push('/');
                    s.push_str(&name);
                    s
                })
            } else {
                None
            };

            if let (Some(ex), Some(ref rel_path)) = (state.exclude, &rel_path_opt) {
                if ex.is_excluded_rel(rel_path, &name) {
                    continue;
                }
            }

            let hit = if state.match_full_path {
                rel_path_opt
                    .as_deref()
                    .is_some_and(|rp| state.matcher.is_match(rp))
            } else {
                state.matcher.is_match(&name)
            };

            let abs_path = if hit || (is_dir && !is_symlink) {
                Some(dir.join(&name))
            } else {
                None
            };

            if hit {
                let rel_path = rel_path_opt.take().unwrap_or_else(|| {
                    if rel_dir.is_empty() {
                        name.clone()
                    } else {
                        let mut s = String::with_capacity(rel_dir.len() + 1 + name.len());
                        s.push_str(rel_dir);
                        s.push('/');
                        s.push_str(&name);
                        s
                    }
                });
                if let Some(ref abs) = abs_path {
                    if is_directory_entry(abs, is_dir, is_symlink) {
                        state.dirs.push(rel_path.clone());
                    }
                }
                state.matches.push(rel_path.clone());
                if state.matches.len() >= state.max_matches {
                    state.truncated = true;
                    return;
                }
                rel_path_opt = Some(rel_path);
            }
            if is_dir && !is_symlink {
                if let (Some(abs), Some(rel_path)) = (abs_path, rel_path_opt) {
                    walk(&abs, &rel_path, state);
                    if state.truncated {
                        return;
                    }
                }
            }
        }
    }

    let root_path = Path::new(root);
    if let Err(err) = fs::read_dir(root_path) {
        if let Some(code) = permission_code(&err) {
            return NativeSearchResult {
                matches: Vec::new(),
                dirs: Vec::new(),
                truncated: false,
                root_permission_error: Some(NativePermissionError {
                    code: code.to_owned(),
                    message: err.to_string(),
                }),
            };
        }
        return NativeSearchResult {
            matches: Vec::new(),
            dirs: Vec::new(),
            truncated: false,
            root_permission_error: None,
        };
    }

    let mut state = State {
        matcher,
        match_full_path,
        max_matches,
        max_visited,
        exclude,
        matches: Vec::new(),
        dirs: Vec::new(),
        visited: 0,
        truncated: false,
    };

    walk(root_path, "", &mut state);
    state.matches.sort_by(|a, b| cmp_utf16(a, b));
    state.dirs.sort_by(|a, b| cmp_utf16(a, b));

    NativeSearchResult {
        matches: state.matches,
        dirs: state.dirs,
        truncated: state.truncated,
        root_permission_error: None,
    }
}

/// Multi-threaded parallel walk for `searchFiles` when no explicit `maxVisited` ordering
/// contract requires sequential DFS.
fn search_parallel(
    root: &str,
    matcher: &NeedleMatcher,
    match_full_path: bool,
    max_matches: usize,
    max_visited: usize,
    exclude: Option<&ExcludeMatcher>,
) -> NativeSearchResult {
    let root_path = Path::new(root);
    if let Err(err) = fs::read_dir(root_path) {
        if let Some(code) = permission_code(&err) {
            return NativeSearchResult {
                matches: Vec::new(),
                dirs: Vec::new(),
                truncated: false,
                root_permission_error: Some(NativePermissionError {
                    code: code.to_owned(),
                    message: err.to_string(),
                }),
            };
        }
        return NativeSearchResult {
            matches: Vec::new(),
            dirs: Vec::new(),
            truncated: false,
            root_permission_error: None,
        };
    }

    struct Shared<'a> {
        matcher: &'a NeedleMatcher,
        match_full_path: bool,
        max_matches: usize,
        max_visited: usize,
        exclude: Option<&'a ExcludeMatcher>,
        visited: AtomicUsize,
        match_count: AtomicUsize,
        stopped: AtomicBool,
        truncated: AtomicBool,
        results: Mutex<(Vec<String>, Vec<String>)>,
    }

    fn walk_par(dir: &Path, rel_dir: &str, shared: &Shared<'_>) {
        if shared.stopped.load(Ordering::Relaxed) {
            return;
        }
        let read_dir = match fs::read_dir(dir) {
            Ok(rd) => rd,
            Err(_) => return,
        };

        let mut local_matches: Vec<String> = Vec::new();
        let mut local_dirs: Vec<String> = Vec::new();
        let mut subdirs: Vec<(std::path::PathBuf, String)> = Vec::new();
        let mut local_visited = 0usize;

        for item in read_dir {
            let Ok(entry) = item else { continue };
            local_visited += 1;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if is_skip_dir_name(&name) {
                continue;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };

            let is_dir = ft.is_dir();
            let is_symlink = ft.is_symlink();
            let need_rel =
                shared.match_full_path || shared.exclude.is_some() || (is_dir && !is_symlink);

            let mut rel_path_opt: Option<String> = if need_rel {
                Some(if rel_dir.is_empty() {
                    name.clone()
                } else {
                    let mut s = String::with_capacity(rel_dir.len() + 1 + name.len());
                    s.push_str(rel_dir);
                    s.push('/');
                    s.push_str(&name);
                    s
                })
            } else {
                None
            };

            if let (Some(ex), Some(ref rel_path)) = (shared.exclude, &rel_path_opt) {
                if ex.is_excluded_rel(rel_path, &name) {
                    continue;
                }
            }

            let hit = if shared.match_full_path {
                rel_path_opt
                    .as_deref()
                    .is_some_and(|rp| shared.matcher.is_match(rp))
            } else {
                shared.matcher.is_match(&name)
            };

            let abs_path = if hit || (is_dir && !is_symlink) {
                Some(dir.join(&name))
            } else {
                None
            };

            if hit {
                let rel_path = rel_path_opt.take().unwrap_or_else(|| {
                    if rel_dir.is_empty() {
                        name.clone()
                    } else {
                        let mut s = String::with_capacity(rel_dir.len() + 1 + name.len());
                        s.push_str(rel_dir);
                        s.push('/');
                        s.push_str(&name);
                        s
                    }
                });
                if let Some(ref abs) = abs_path {
                    if is_directory_entry(abs, is_dir, is_symlink) {
                        local_dirs.push(rel_path.clone());
                    }
                }
                local_matches.push(rel_path.clone());
                let prev_matches = shared.match_count.fetch_add(1, Ordering::Relaxed);
                if prev_matches >= shared.max_matches {
                    shared.truncated.store(true, Ordering::Relaxed);
                    shared.stopped.store(true, Ordering::Relaxed);
                    break;
                }
                rel_path_opt = Some(rel_path);
            }

            if is_dir && !is_symlink {
                if let (Some(abs), Some(rel_path)) = (abs_path, rel_path_opt) {
                    subdirs.push((abs, rel_path));
                }
            }
        }

        if local_visited > 0 {
            let prev_visited = shared.visited.fetch_add(local_visited, Ordering::Relaxed);
            if prev_visited + local_visited > shared.max_visited {
                shared.truncated.store(true, Ordering::Relaxed);
                shared.stopped.store(true, Ordering::Relaxed);
            }
        }

        if !local_matches.is_empty() {
            if let Ok(mut guard) = shared.results.lock() {
                guard.0.extend(local_matches);
                guard.1.extend(local_dirs);
            }
        }

        if shared.stopped.load(Ordering::Relaxed) || subdirs.is_empty() {
            return;
        }

        if subdirs.len() == 1 {
            if let Some((sub_path, sub_rel)) = subdirs.into_iter().next() {
                walk_par(&sub_path, &sub_rel, shared);
            }
        } else {
            subdirs.into_par_iter().for_each(|(sub_path, sub_rel)| {
                walk_par(&sub_path, &sub_rel, shared);
            });
        }
    }

    let shared = Shared {
        matcher,
        match_full_path,
        max_matches,
        max_visited,
        exclude,
        visited: AtomicUsize::new(0),
        match_count: AtomicUsize::new(0),
        stopped: AtomicBool::new(false),
        truncated: AtomicBool::new(false),
        results: Mutex::new((Vec::new(), Vec::new())),
    };

    walk_par(root_path, "", &shared);

    let (mut matches, dirs_raw) = match shared.results.into_inner() {
        Ok(pair) => pair,
        Err(poisoned) => poisoned.into_inner(),
    };
    matches.sort_by(|a, b| cmp_utf16(a, b));
    let mut truncated = shared.truncated.load(Ordering::Relaxed);
    if matches.len() > max_matches {
        truncated = true;
        matches.truncate(max_matches);
    }
    let kept: HashSet<&str> = matches.iter().map(String::as_str).collect();
    let mut dirs: Vec<String> = dirs_raw
        .into_iter()
        .filter(|d| kept.contains(d.as_str()))
        .collect();
    dirs.sort_by(|a, b| cmp_utf16(a, b));
    dirs.dedup();

    NativeSearchResult {
        matches,
        dirs,
        truncated,
        root_permission_error: None,
    }
}

/// Core synchronous file search entrypoint.
pub fn search_files_sync(
    options: &NativeSearchOptions,
    exclude: Option<&ExcludeMatcher>,
) -> NativeSearchResult {
    let trimmed = options.query.trim();
    if trimmed.is_empty() {
        return NativeSearchResult {
            matches: Vec::new(),
            dirs: Vec::new(),
            truncated: false,
            root_permission_error: None,
        };
    }

    let needle_lower = trimmed.to_lowercase();
    let match_full_path = has_platform_separator(&needle_lower);
    let effective_needle = if match_full_path && MAIN_SEPARATOR == '\\' {
        needle_lower.replace('\\', "/")
    } else {
        needle_lower
    };

    let matcher = NeedleMatcher::new(&effective_needle);
    let max_matches = options.max_matches as usize;
    let max_visited = options.max_visited as usize;

    if options.parallel {
        search_parallel(
            &options.root,
            &matcher,
            match_full_path,
            max_matches,
            max_visited,
            exclude,
        )
    } else {
        search_deterministic(
            &options.root,
            &matcher,
            match_full_path,
            max_matches,
            max_visited,
            exclude,
        )
    }
}

/// Async N-API task for `searchFilesNative`.
pub struct SearchFilesTask {
    options: NativeSearchOptions,
}

impl Task for SearchFilesTask {
    type Output = NativeSearchResult;
    type JsValue = NativeSearchResult;

    fn compute(&mut self) -> NapiResult<Self::Output> {
        let compiled = match &self.options.exclude {
            Some(spec) => ExcludeMatcher::compile(spec).map_err(napi::Error::from_reason)?,
            None => None,
        };
        Ok(search_files_sync(&self.options, compiled.as_ref()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> NapiResult<Self::JsValue> {
        Ok(output)
    }
}

/// Asynchronous recursive file search exposed to Node.js.
#[napi]
pub fn search_files_native(options: NativeSearchOptions) -> AsyncTask<SearchFilesTask> {
    AsyncTask::new(SearchFilesTask { options })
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
    fn deterministic_and_parallel_match_names_and_paths() {
        let dir = make_temp_dir("dsh-native-search");
        let _ = fs::create_dir_all(dir.join("src"));
        let _ = fs::create_dir_all(dir.join("docs"));
        let _ = fs::create_dir_all(dir.join("node_modules").join("dep"));
        let _ = fs::create_dir_all(dir.join(".git").join("objects"));
        let _ = fs::write(dir.join("README.md"), "r");
        let _ = fs::write(dir.join("src").join("Index.TS"), "c");
        let _ = fs::write(dir.join("src").join("util.ts"), "c");
        let _ = fs::write(dir.join("docs").join("guide.md"), "d");
        let _ = fs::write(dir.join("node_modules").join("dep").join("guide.md"), "n");
        let _ = fs::write(dir.join(".git").join("objects").join("readme"), "g");

        let root = dir.to_string_lossy().to_string();
        for parallel in [false, true] {
            let res = search_files_sync(
                &NativeSearchOptions {
                    root: root.clone(),
                    query: ".md".to_owned(),
                    max_matches: 200,
                    max_visited: 100_000,
                    parallel,
                    exclude: None,
                },
                None,
            );
            assert_eq!(res.matches, vec!["README.md", "docs/guide.md"]);
            assert!(res.dirs.is_empty());
            assert!(!res.truncated);

            let path_res = search_files_sync(
                &NativeSearchOptions {
                    root: root.clone(),
                    query: "docs/guide".to_owned(),
                    max_matches: 200,
                    max_visited: 100_000,
                    parallel,
                    exclude: None,
                },
                None,
            );
            assert_eq!(path_res.matches, vec!["docs/guide.md"]);
            assert!(!path_res.truncated);
        }

        let _ = fs::remove_dir_all(&dir);
    }
}

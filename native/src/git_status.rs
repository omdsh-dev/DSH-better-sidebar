use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use napi::bindgen_prelude::{AsyncTask, Env, Result as NapiResult, Task};
use napi_derive::napi;
use rayon::prelude::*;

use crate::fs_tree::cmp_entry_names;

/// Upper bound on index entries for using in-process `libgit2` status.
/// Beyond this size, system `git`'s multi-threaded preload-index + untracked-cache
/// is faster than single-threaded `libgit2` scanning.
const GIT2_MAX_INDEX_ENTRIES: usize = 8_000;

/// Maximum byte length of explicit pathspec arguments passed to `git diff --numstat`.
const NUMSTAT_PATHSPEC_MAX_BYTES: usize = 8_000;

/// Maximum stdout bytes accepted from a single `git` command (8 MiB, matching `git.ts`).
const GIT_OUTPUT_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Line-count summary for one side (staged or unstaged) of a Git status entry.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeGitLineCounts {
    pub binary: bool,
    pub additions: u32,
    pub deletions: u32,
}

/// One parsed status entry matching `GitStatusEntry` in `src/host/git/git.ts`.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeGitStatusEntry {
    pub path: String,
    pub xy: String,
    pub staged: Option<NativeGitLineCounts>,
    pub unstaged: Option<NativeGitLineCounts>,
}

/// Status snapshot for one repository root, returned by `gitStatusNative`.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeGitStatus {
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    pub detached: Option<bool>,
    pub operation: Option<String>,
    pub entries: Vec<NativeGitStatusEntry>,
    pub truncated: bool,
}

/// Normalize a canonicalized path to match `git rev-parse --show-toplevel` and JS `realpath`.
fn format_canonical_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    #[cfg(windows)]
    {
        let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
        return stripped.replace('\\', "/");
    }
    #[cfg(not(windows))]
    {
        raw.into_owned()
    }
}

fn path_identity(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    #[cfg(windows)]
    {
        trimmed.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        trimmed.to_owned()
    }
}

/// Resolve the checkout-specific `.git` directory for `root`, handling both regular
/// repositories (`.git` directory) and linked worktrees / submodules (`.git` file with
/// `gitdir: <path>`).
fn resolve_git_dir(root: &Path) -> Option<PathBuf> {
    let dot_git = root.join(".git");
    let meta = fs::symlink_metadata(&dot_git).ok()?;
    if meta.is_dir() {
        return Some(dot_git);
    }
    if meta.is_file() || meta.file_type().is_symlink() {
        if let Ok(target_meta) = fs::metadata(&dot_git) {
            if target_meta.is_dir() {
                return Some(dot_git);
            }
        }
        let text = fs::read_to_string(&dot_git).ok()?;
        let first_line = text.lines().next()?.trim();
        let raw_dir = first_line.strip_prefix("gitdir:")?.trim();
        if raw_dir.is_empty() {
            return None;
        }
        let candidate = Path::new(raw_dir);
        let resolved = if candidate.is_absolute() {
            candidate.to_path_buf()
        } else {
            root.join(candidate)
        };
        if resolved.is_dir() {
            return Some(resolved);
        }
    }
    None
}

/// Detect an active merge or rebase operation in this checkout's Git directory.
/// Exact mirror of `currentOperation` in `src/host/git/git.ts`.
fn detect_operation(git_dir: &Path) -> Option<String> {
    if git_dir.join("rebase-merge").exists() {
        return Some("rebase".to_owned());
    }
    if git_dir.join("rebase-apply").join("rebasing").exists() {
        return Some("rebase".to_owned());
    }
    if git_dir.join("MERGE_HEAD").exists() {
        return Some("merge".to_owned());
    }
    None
}

/// Walk up from `cwd` to locate the enclosing Git repository root, returning `None`
/// if `cwd` is not inside a work tree.
fn find_enclosing_repo_root(cwd: &Path) -> Option<String> {
    // Reject paths inside a `.git` administrative directory (matching `--is-inside-work-tree`).
    for component in cwd.components() {
        if component.as_os_str() == ".git" {
            return None;
        }
    }
    let start = fs::canonicalize(cwd).ok()?;
    let mut current: Option<&Path> = Some(start.as_path());
    while let Some(dir) = current {
        if let Some(git_dir) = resolve_git_dir(dir) {
            // Confirm it looks like a valid gitdir (has HEAD) to avoid false positives.
            if git_dir.join("HEAD").exists() {
                return Some(format_canonical_path(dir));
            }
        }
        current = dir.parent();
    }
    None
}

/// Native implementation of `discoverRepoRoots` from `src/host/git/git.ts`.
/// Returns `None` when `cwd` does not exist on disk or Git environment overrides are active,
/// signalling the caller to fall back to the Node implementation.
pub fn discover_repo_roots_sync(
    cwd: &str,
    max_depth: usize,
    limit: usize,
) -> Option<Vec<String>> {
    if std::env::var_os("GIT_DIR").is_some() || std::env::var_os("GIT_WORK_TREE").is_some() {
        return None;
    }
    let cwd_path = Path::new(cwd);
    if !cwd_path.is_dir() {
        return None;
    }

    let mut roots: Vec<String> = Vec::new();
    let mut seen_identities: HashSet<String> = HashSet::new();

    if let Some(direct) = find_enclosing_repo_root(cwd_path) {
        seen_identities.insert(path_identity(&direct));
        roots.push(direct);
    }

    let mut level: Vec<PathBuf> = vec![cwd_path.to_path_buf()];
    for _depth in 1..=max_depth {
        if level.is_empty() {
            break;
        }
        let slice_len = level.len().min(limit);
        let current_slice = &level[..slice_len];

        let scan_dir = |dir: &PathBuf| -> (bool, Vec<String>) {
            let Ok(entries) = fs::read_dir(dir) else {
                return (false, Vec::new());
            };
            let mut has_git = false;
            let mut subdirs = Vec::new();
            for item in entries {
                let Ok(entry) = item else { continue };
                let Ok(name) = entry.file_name().into_string() else {
                    continue;
                };
                let Ok(ft) = entry.file_type() else {
                    continue;
                };
                if name == ".git" {
                    if ft.is_dir() || ft.is_file() || ft.is_symlink() {
                        has_git = true;
                    }
                } else if ft.is_dir()
                    && !ft.is_symlink()
                    && !name.starts_with('.')
                    && name != "node_modules"
                {
                    subdirs.push(name);
                }
            }
            subdirs.sort_by(|a, b| cmp_entry_names(a, b));
            (has_git, subdirs)
        };

        let scanned: Vec<(bool, Vec<String>)> = if current_slice.len() >= 4 {
            current_slice.par_iter().map(scan_dir).collect()
        } else {
            current_slice.iter().map(scan_dir).collect()
        };

        let mut next: Vec<PathBuf> = Vec::new();
        for (dir, (has_git, subdirs)) in current_slice.iter().zip(scanned) {
            if has_git && dir.as_path() != cwd_path {
                let resolved = fs::canonicalize(dir).unwrap_or_else(|_| dir.clone());
                let formatted = format_canonical_path(&resolved);
                let id = path_identity(&formatted);
                if seen_identities.insert(id) {
                    roots.push(formatted);
                }
            }
            for name in subdirs {
                next.push(dir.join(name));
            }
        }
        level = next;
    }

    Some(roots)
}

/// Async N-API task for `discoverRepoRootsNative`.
pub struct DiscoverRepoRootsTask {
    cwd: String,
    max_depth: usize,
    limit: usize,
}

impl Task for DiscoverRepoRootsTask {
    type Output = Option<Vec<String>>;
    type JsValue = Option<Vec<String>>;

    fn compute(&mut self) -> NapiResult<Self::Output> {
        Ok(discover_repo_roots_sync(
            &self.cwd,
            self.max_depth,
            self.limit,
        ))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> NapiResult<Self::JsValue> {
        Ok(output)
    }
}

/// Asynchronous repository root discovery exposed to Node.js.
#[napi]
pub fn discover_repo_roots_native(
    cwd: String,
    max_depth: u32,
    limit: u32,
) -> AsyncTask<DiscoverRepoRootsTask> {
    AsyncTask::new(DiscoverRepoRootsTask {
        cwd,
        max_depth: max_depth as usize,
        limit: limit as usize,
    })
}

/// Compute per-path line stats from a `git2::Diff`.
fn collect_diff_line_counts(diff: &git2::Diff<'_>) -> HashMap<String, NativeGitLineCounts> {
    let mut map = HashMap::new();
    let num_deltas = diff.deltas().len();
    for idx in 0..num_deltas {
        let Some(delta) = diff.get_delta(idx) else {
            continue;
        };
        let path_opt = delta
            .new_file()
            .path()
            .or_else(|| delta.old_file().path())
            .and_then(|p| p.to_str())
            .map(|s| s.replace('\\', "/"));
        let Some(path) = path_opt else { continue };

        if delta.flags().is_binary() {
            map.insert(
                path,
                NativeGitLineCounts {
                    binary: true,
                    additions: 0,
                    deletions: 0,
                },
            );
            continue;
        }
        if let Ok(Some(patch)) = git2::Patch::from_diff(diff, idx) {
            if patch.delta().flags().is_binary() {
                map.insert(
                    path,
                    NativeGitLineCounts {
                        binary: true,
                        additions: 0,
                        deletions: 0,
                    },
                );
            } else if let Ok((_, additions, deletions)) = patch.line_stats() {
                map.insert(
                    path,
                    NativeGitLineCounts {
                        binary: false,
                        additions: additions as u32,
                        deletions: deletions as u32,
                    },
                );
            }
        }
    }
    map
}

fn check_renames_enabled(repo: &git2::Repository) -> bool {
    let Ok(cfg) = repo.config() else {
        return true;
    };
    if let Ok(val) = cfg.get_bool("status.renames") {
        return val;
    }
    if let Ok(val) = cfg.get_bool("diff.renames") {
        return val;
    }
    true
}

/// Upper bound on index file size (~8k entries) for fast-skipping `libgit2` open.
const GIT2_MAX_INDEX_BYTES: u64 = 1024 * 1024;

/// Fast in-process `libgit2` status implementation (zero subprocess spawns).
/// Returns `None` if the repo uses unsupported extensions, has submodules, or exceeds
/// `GIT2_MAX_INDEX_ENTRIES` so the caller transparently uses the Rust CLI path.
fn git_status_via_git2(
    root: &Path,
    git_dir: &Path,
    limit: usize,
    operation: Option<String>,
) -> Option<NativeGitStatus> {
    // Submodule status rules have subtle git-specific flags; use the CLI path when present.
    if root.join(".gitmodules").exists() {
        return None;
    }
    // Cheap stat gate so large monorepo indexes never pay `libgit2` open/parse cost.
    if let Ok(meta) = fs::metadata(git_dir.join("index")) {
        if meta.len() > GIT2_MAX_INDEX_BYTES {
            return None;
        }
    }

    let repo = git2::Repository::open(root).ok()?;
    let index = repo.index().ok()?;
    if index.len() > GIT2_MAX_INDEX_ENTRIES {
        return None;
    }
    drop(index);

    // Branch / detached / upstream / ahead-behind metadata.
    let mut branch: Option<String> = None;
    let mut upstream: Option<String> = None;
    let mut ahead: Option<u32> = None;
    let mut behind: Option<u32> = None;
    let mut detached = false;

    if let Ok(head_ref) = repo.find_reference("HEAD") {
        match head_ref.kind() {
            Some(git2::ReferenceType::Symbolic) => {
                if let Some(target_ref) = head_ref.symbolic_target() {
                    let short = target_ref
                        .strip_prefix("refs/heads/")
                        .unwrap_or(target_ref)
                        .to_owned();
                    branch = Some(short);

                    if let Ok(up_buf) = repo.branch_upstream_name(target_ref) {
                        if let Some(up_full) = up_buf.as_str() {
                            let up_short = up_full
                                .strip_prefix("refs/remotes/")
                                .or_else(|| up_full.strip_prefix("refs/heads/"))
                                .unwrap_or(up_full)
                                .to_owned();
                            upstream = Some(up_short);
                            if let (Ok(resolved_head), Ok(up_oid)) =
                                (head_ref.resolve(), repo.refname_to_id(up_full))
                            {
                                if let Some(head_oid) = resolved_head.target() {
                                    if let Ok((a, b)) = repo.graph_ahead_behind(head_oid, up_oid) {
                                        ahead = Some(a as u32);
                                        behind = Some(b as u32);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Some(git2::ReferenceType::Direct) => {
                detached = true;
            }
            None => {}
        }
    } else if git_dir.join("HEAD").exists() {
        // Unreadable HEAD ref: defer to CLI path.
        return None;
    }

    let renames_enabled = check_renames_enabled(&repo);
    let mut status_opts = git2::StatusOptions::new();
    status_opts
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .renames_head_to_index(renames_enabled)
        .renames_index_to_workdir(false)
        .update_index(false);

    let statuses = repo.statuses(Some(&mut status_opts)).ok()?;

    for entry in statuses.iter() {
        if entry.status().is_conflicted() {
            // Unmerged paths use Git's combined-diff numstat semantics; delegate to the
            // Rust CLI path so staged/unstaged line counts match `git diff --numstat`.
            return None;
        }
    }

    let mut tracked_entries: Vec<(String, String, bool)> =
        Vec::with_capacity(statuses.len().min(limit + 1));
    let mut untracked_entries: Vec<(String, String, bool)> = Vec::new();
    let mut has_staged = false;
    let mut has_unstaged = false;
    let mut index_new_count = 0usize;
    let mut index_deleted_count = 0usize;

    for entry in statuses.iter() {
        let st = entry.status();
        if st.is_ignored() || st.is_empty() {
            continue;
        }
        let path = entry
            .head_to_index()
            .and_then(|d| d.new_file().path().or_else(|| d.old_file().path()))
            .or_else(|| {
                entry
                    .index_to_workdir()
                    .and_then(|d| d.new_file().path().or_else(|| d.old_file().path()))
            })
            .and_then(|p| p.to_str())
            .or_else(|| entry.path())
            .map(|s| s.replace('\\', "/"));
        let Some(path) = path else { continue };

        if st.is_conflicted() {
            return None;
        }

        if st.is_index_new() {
            index_new_count += 1;
        }
        if st.is_index_deleted() {
            index_deleted_count += 1;
        }

        let x = if st.is_index_renamed() {
            'R'
        } else if st.is_index_new() {
            'A'
        } else if st.is_index_deleted() {
            'D'
        } else if st.is_index_modified() {
            'M'
        } else if st.is_index_typechange() {
            'T'
        } else {
            ' '
        };

        let y = if st.is_wt_deleted() {
            'D'
        } else if st.is_wt_modified() {
            'M'
        } else if st.is_wt_typechange() {
            'T'
        } else if st.is_wt_renamed() {
            'R'
        } else {
            ' '
        };

        if st.is_wt_new() && x == ' ' {
            untracked_entries.push((path, "??".to_owned(), false));
        } else {
            if x != ' ' {
                has_staged = true;
            }
            if y != ' ' {
                has_unstaged = true;
            }
            let mut xy = String::with_capacity(2);
            xy.push(x);
            xy.push(y);
            tracked_entries.push((path.clone(), xy, false));
            // If deleted from index AND present as untracked in worktree, git emits both.
            if st.is_wt_new() && x == 'D' {
                untracked_entries.push((path, "??".to_owned(), false));
            }
        }
    }

    // libgit2 caps status rename detection at 200 candidates and skips exact-OID pairing
    // past that cap; delegate mass add+delete batches to the Rust CLI path for exact parity.
    if renames_enabled && index_new_count > 0 && index_deleted_count > 0 && index_new_count + index_deleted_count > 180 {
        return None;
    }

    // Match `git status --porcelain=v2` ordering: tracked/conflicted paths sorted first,
    // followed by untracked (`??`) paths sorted lexicographically.
    tracked_entries.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    untracked_entries.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let mut parsed_entries = tracked_entries;
    parsed_entries.extend(untracked_entries);

    let truncated = parsed_entries.len() > limit;
    if truncated {
        parsed_entries.truncate(limit);
    }

    // Compute per-side line counts only when tracked changes exist.
    let staged_counts = if has_staged {
        let head_tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
        let mut diff_opts = git2::DiffOptions::new();
        if let Ok(mut diff) = repo.diff_tree_to_index(head_tree.as_ref(), None, Some(&mut diff_opts))
        {
            if renames_enabled {
                let mut find_opts = git2::DiffFindOptions::new();
                find_opts.renames(true);
                let _ = diff.find_similar(Some(&mut find_opts));
            }
            collect_diff_line_counts(&diff)
        } else {
            HashMap::new()
        }
    } else {
        HashMap::new()
    };

    let unstaged_counts = if has_unstaged {
        let mut diff_opts = git2::DiffOptions::new();
        if let Ok(diff) = repo.diff_index_to_workdir(None, Some(&mut diff_opts)) {
            collect_diff_line_counts(&diff)
        } else {
            HashMap::new()
        }
    } else {
        HashMap::new()
    };

    let entries = parsed_entries
        .into_iter()
        .map(|(path, xy, is_conflict)| {
            let (staged, unstaged) = if is_conflict || xy == "??" {
                (None, None)
            } else {
                (
                    staged_counts.get(&path).cloned(),
                    unstaged_counts.get(&path).cloned(),
                )
            };
            NativeGitStatusEntry {
                path,
                xy,
                staged,
                unstaged,
            }
        })
        .collect();

    Some(NativeGitStatus {
        branch,
        upstream,
        ahead,
        behind,
        detached: Some(detached),
        operation,
        entries,
        truncated,
    })
}

/// Run a `git` command with streaming NUL-field and byte caps, mirroring `spawnGit` in `git.ts`.
fn run_git_bytes(
    root: &Path,
    args: &[&str],
    safe_dirs: &[String],
    max_nul_fields: Option<usize>,
) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(root)
        .arg("--no-pager")
        .arg("-c")
        .arg("color.ui=false")
        .arg("-c")
        .arg("core.quotePath=false");
    for dir in safe_dirs {
        cmd.arg("-c").arg(format!("safe.directory={dir}"));
    }
    cmd.args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| "git stdout unavailable".to_owned())?;
    let stderr_pipe = child.stderr.take();

    // Drain stderr on a helper thread so a verbose stderr never deadlocks the stdout pipe.
    let stderr_handle = std::thread::spawn(move || -> Vec<u8> {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stderr_pipe {
            let mut chunk = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if buf.len() + n > GIT_OUTPUT_MAX_BYTES {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
        }
        buf
    });

    let mut out = Vec::new();
    let mut nul_count = 0usize;
    let mut field_capped = false;
    let mut chunk = [0u8; 32 * 1024];

    loop {
        let n = stdout_pipe.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        if out.len() + n > GIT_OUTPUT_MAX_BYTES {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stderr_handle.join();
            return Err(format!("git output exceeded {GIT_OUTPUT_MAX_BYTES} bytes"));
        }
        out.extend_from_slice(&chunk[..n]);
        if let Some(cap) = max_nul_fields {
            nul_count += memchr::memchr_iter(0, &chunk[..n]).count();
            if nul_count >= cap {
                field_capped = true;
                let _ = child.kill();
                break;
            }
        }
    }

    drop(stdout_pipe);
    let status = child.wait().map_err(|e| e.to_string())?;
    let stderr_bytes = stderr_handle.join().unwrap_or_default();

    if field_capped || status.success() {
        Ok(out)
    } else {
        Err(String::from_utf8_lossy(&stderr_bytes).trim().to_owned())
    }
}

fn refused_repository_from_stderr(stderr: &str) -> Option<String> {
    let marker = "detected dubious ownership in repository at '";
    let start = stderr.find(marker)? + marker.len();
    let rest = &stderr[start..];
    let end = rest.find('\'')?;
    let path = &rest[..end];
    if path.is_empty() {
        None
    } else {
        Some(path.to_owned())
    }
}

fn run_git_with_ownership_retry(
    root: &Path,
    args: &[&str],
    max_nul_fields: Option<usize>,
) -> Result<Vec<u8>, String> {
    match run_git_bytes(root, args, &[], max_nul_fields) {
        Ok(out) => Ok(out),
        Err(err) if err.to_ascii_lowercase().contains("dubious ownership") => {
            let root_str = root.to_string_lossy().into_owned();
            let mut safe = Vec::new();
            if let Some(refused) = refused_repository_from_stderr(&err) {
                if refused != root_str {
                    safe.push(refused);
                }
            }
            safe.push(root_str);
            run_git_bytes(root, args, &safe, max_nul_fields)
        }
        Err(err) => Err(err),
    }
}

struct ParsedPorcelainV2 {
    branch: Option<String>,
    upstream: Option<String>,
    ahead: Option<u32>,
    behind: Option<u32>,
    detached: Option<bool>,
    entries: Vec<(String, String)>,
    numstat_paths: Option<Vec<String>>,
}

/// Zero-copy parser for `git status --porcelain=v2 --branch -z`, matching
/// `parseStatusPorcelainV2Z` + `numstatPathsof` in `src/host/git/git.ts`.
fn parse_porcelain_v2_z(raw: &[u8]) -> ParsedPorcelainV2 {
    let mut branch: Option<String> = None;
    let mut upstream: Option<String> = None;
    let mut ahead: Option<u32> = None;
    let mut behind: Option<u32> = None;
    let mut detached: Option<bool> = None;
    let mut entries: Vec<(String, String)> = Vec::new();
    let mut pathspec: Vec<String> = Vec::new();
    let mut pathspec_bytes: usize = 0;
    let mut pathspec_overflow = false;

    let mut add_pathspec = |p: &str| {
        if pathspec_overflow || p.is_empty() {
            return;
        }
        pathspec_bytes += p.len() + 1;
        if pathspec_bytes > NUMSTAT_PATHSPEC_MAX_BYTES {
            pathspec_overflow = true;
            pathspec.clear();
            return;
        }
        pathspec.push(p.to_owned());
    };

    let fields: Vec<&[u8]> = raw.split(|&b| b == 0).collect();
    let mut idx = 0;
    while idx < fields.len() {
        let field = fields[idx];
        idx += 1;
        if field.is_empty() {
            continue;
        }
        if field.starts_with(b"# ") {
            let line = String::from_utf8_lossy(field);
            if let Some(head) = line.strip_prefix("# branch.head ") {
                let is_detached = head == "(detached)";
                detached = Some(is_detached);
                if !is_detached {
                    branch = Some(head.to_owned());
                }
            } else if let Some(up) = line.strip_prefix("# branch.upstream ") {
                upstream = Some(up.to_owned());
            } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
                let mut parts = ab.split(' ');
                if let (Some(a_str), Some(b_str), None) =
                    (parts.next(), parts.next(), parts.next())
                {
                    if let (Some(a_num), Some(b_num)) = (
                        a_str.strip_prefix('+').and_then(|s| s.parse::<u32>().ok()),
                        b_str.strip_prefix('-').and_then(|s| s.parse::<u32>().ok()),
                    ) {
                        ahead = Some(a_num);
                        behind = Some(b_num);
                    }
                }
            }
            continue;
        }
        if let Some(rest) = field.strip_prefix(b"? ") {
            let path = String::from_utf8_lossy(rest).into_owned();
            entries.push((path, "??".to_owned()));
            continue;
        }
        let fixed_spaces = if field.starts_with(b"1 ") {
            8
        } else if field.starts_with(b"2 ") {
            9
        } else if field.starts_with(b"u ") {
            10
        } else {
            continue;
        };
        if field.len() < 4 {
            continue;
        }
        let mut space_count = 0usize;
        let mut path_start = None;
        for pos in memchr::memchr_iter(b' ', field) {
            space_count += 1;
            if space_count == fixed_spaces {
                path_start = Some(pos + 1);
                break;
            }
        }
        let Some(start) = path_start else { continue };
        let path_bytes = &field[start..];
        if path_bytes.is_empty() {
            continue;
        }
        let x = if field[2] == b'.' { ' ' } else { field[2] as char };
        let y = if field[3] == b'.' { ' ' } else { field[3] as char };
        let mut xy = String::with_capacity(2);
        xy.push(x);
        xy.push(y);
        let path = String::from_utf8_lossy(path_bytes).into_owned();

        add_pathspec(&path);
        if field.starts_with(b"2 ") {
            if let Some(origin_bytes) = fields.get(idx) {
                idx += 1;
                if !origin_bytes.is_empty() {
                    let origin = String::from_utf8_lossy(origin_bytes);
                    add_pathspec(&origin);
                }
            }
        }
        entries.push((path, xy));
    }

    ParsedPorcelainV2 {
        branch,
        upstream,
        ahead,
        behind,
        detached,
        entries,
        numstat_paths: if pathspec_overflow {
            None
        } else {
            Some(pathspec)
        },
    }
}

/// Zero-copy parser for `git diff --numstat -z`, matching `parseNumstat` in `git.ts`.
fn parse_numstat_z(raw: &[u8]) -> HashMap<String, NativeGitLineCounts> {
    let mut counts = HashMap::new();
    if raw.is_empty() {
        return counts;
    }
    let records: Vec<&[u8]> = raw.split(|&b| b == 0).collect();
    let mut idx = 0;
    while idx < records.len() {
        let rec = records[idx];
        idx += 1;
        if rec.is_empty() {
            continue;
        }
        let Some(tab1) = memchr::memchr(b'\t', rec) else {
            continue;
        };
        let Some(tab2_rel) = memchr::memchr(b'\t', &rec[tab1 + 1..]) else {
            continue;
        };
        let tab2 = tab1 + 1 + tab2_rel;
        let added = &rec[..tab1];
        let deleted = &rec[tab1 + 1..tab2];
        let mut path_bytes = &rec[tab2 + 1..];
        if path_bytes.is_empty() {
            // NUL-framed rename: origin and new path are the next two fields.
            let renamed = records.get(idx + 1).copied();
            idx += 2;
            let Some(new_path) = renamed else { continue };
            path_bytes = new_path;
        }
        if path_bytes.is_empty() {
            continue;
        }
        let path = String::from_utf8_lossy(path_bytes).into_owned();
        if added == b"-" || deleted == b"-" {
            counts.insert(
                path,
                NativeGitLineCounts {
                    binary: true,
                    additions: 0,
                    deletions: 0,
                },
            );
            continue;
        }
        let add_ok = std::str::from_utf8(added)
            .ok()
            .and_then(|s| s.parse::<u32>().ok());
        let del_ok = std::str::from_utf8(deleted)
            .ok()
            .and_then(|s| s.parse::<u32>().ok());
        if let (Some(additions), Some(deletions)) = (add_ok, del_ok) {
            counts.insert(
                path,
                NativeGitLineCounts {
                    binary: false,
                    additions,
                    deletions,
                },
            );
        }
    }
    counts
}

/// Rust-native CLI orchestration path for repositories that exceed `GIT2_MAX_INDEX_ENTRIES`
/// or use extensions unsupported by `libgit2` (e.g. `extensions.worktreeConfig`).
/// Eliminates the `git rev-parse --absolute-git-dir` spawn and parses NUL-framed outputs
/// in zero-copy Rust.
fn git_status_via_cli(
    root: &Path,
    limit: usize,
    operation: Option<String>,
) -> Option<NativeGitStatus> {
    let max_nul_fields = (limit + 1) * 2;
    let raw = run_git_with_ownership_retry(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "--ahead-behind",
            "-z",
            "--untracked-files=all",
        ],
        Some(max_nul_fields),
    )
    .ok()?;

    let parsed = parse_porcelain_v2_z(&raw);

    let (unstaged_counts, staged_counts) = match &parsed.numstat_paths {
        Some(paths) if paths.is_empty() => (HashMap::new(), HashMap::new()),
        pathspec_opt => {
            let mut unstaged_args: Vec<&str> = Vec::new();
            let mut staged_args: Vec<&str> = Vec::new();
            if pathspec_opt.is_some() {
                unstaged_args.push("--literal-pathspecs");
                staged_args.push("--literal-pathspecs");
            }
            unstaged_args.extend(["diff", "--numstat", "-z"]);
            staged_args.extend(["diff", "--cached", "--numstat", "-z"]);
            if let Some(paths) = pathspec_opt {
                unstaged_args.push("--");
                staged_args.push("--");
                for p in paths {
                    unstaged_args.push(p.as_str());
                    staged_args.push(p.as_str());
                }
            }
            let (u_bytes, s_bytes) = std::thread::scope(|s| {
                let u_handle = s.spawn(|| {
                    run_git_with_ownership_retry(root, &unstaged_args, None).unwrap_or_default()
                });
                let s_handle = s.spawn(|| {
                    run_git_with_ownership_retry(root, &staged_args, None).unwrap_or_default()
                });
                (
                    u_handle.join().unwrap_or_default(),
                    s_handle.join().unwrap_or_default(),
                )
            });
            (parse_numstat_z(&u_bytes), parse_numstat_z(&s_bytes))
        }
    };

    let truncated = parsed.entries.len() > limit;
    let bounded = if truncated {
        &parsed.entries[..limit]
    } else {
        &parsed.entries[..]
    };

    let entries = bounded
        .iter()
        .map(|(path, xy)| NativeGitStatusEntry {
            path: path.clone(),
            xy: xy.clone(),
            staged: staged_counts.get(path).cloned(),
            unstaged: unstaged_counts.get(path).cloned(),
        })
        .collect();

    Some(NativeGitStatus {
        branch: parsed.branch,
        upstream: parsed.upstream,
        ahead: parsed.ahead,
        behind: parsed.behind,
        detached: parsed.detached,
        operation,
        entries,
        truncated,
    })
}

/// Core synchronous Git status entrypoint for one resolved repository root.
pub fn git_status_sync(root: &str, limit: usize) -> Option<NativeGitStatus> {
    if std::env::var_os("GIT_DIR").is_some() || std::env::var_os("GIT_WORK_TREE").is_some() {
        return None;
    }
    let root_path = Path::new(root);
    if !root_path.is_dir() {
        return None;
    }
    let git_dir = resolve_git_dir(root_path)?;
    let operation = detect_operation(&git_dir);

    if let Some(status) = git_status_via_git2(root_path, &git_dir, limit, operation.clone()) {
        return Some(status);
    }
    git_status_via_cli(root_path, limit, operation)
}

/// Async N-API task for `gitStatusNative`.
pub struct GitStatusTask {
    root: String,
    limit: usize,
}

impl Task for GitStatusTask {
    type Output = Option<NativeGitStatus>;
    type JsValue = Option<NativeGitStatus>;

    fn compute(&mut self) -> NapiResult<Self::Output> {
        Ok(git_status_sync(&self.root, self.limit))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> NapiResult<Self::JsValue> {
        Ok(output)
    }
}

/// Asynchronous Git status + per-side numstat exposed to Node.js.
#[napi]
pub fn git_status_native(root: String, limit: u32) -> AsyncTask<GitStatusTask> {
    AsyncTask::new(GitStatusTask {
        root,
        limit: limit as usize,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2_and_numstat_z() {
        let raw = [
            "# branch.oid deadbeef",
            "# branch.head feature/topic",
            "# branch.upstream upstream/review",
            "# branch.ab +2 -3",
            "1 .M N... 100644 100644 100644 abc abc src/space name.ts",
            "2 R. N... 100644 100644 100644 abc abc R100 src/new name.ts",
            "src/old name.ts",
            "u UU N... 100644 100644 100644 100644 abc abc abc src/conflict.ts",
            "? newdir/line\nbreak.ts",
            "",
        ]
        .join("\0");

        let parsed = parse_porcelain_v2_z(raw.as_bytes());
        assert_eq!(parsed.branch.as_deref(), Some("feature/topic"));
        assert_eq!(parsed.upstream.as_deref(), Some("upstream/review"));
        assert_eq!(parsed.ahead, Some(2));
        assert_eq!(parsed.behind, Some(3));
        assert_eq!(parsed.detached, Some(false));
        assert_eq!(
            parsed.entries,
            vec![
                ("src/space name.ts".to_owned(), " M".to_owned()),
                ("src/new name.ts".to_owned(), "R ".to_owned()),
                ("src/conflict.ts".to_owned(), "UU".to_owned()),
                ("newdir/line\nbreak.ts".to_owned(), "??".to_owned()),
            ]
        );
        assert_eq!(
            parsed.numstat_paths,
            Some(vec![
                "src/space name.ts".to_owned(),
                "src/new name.ts".to_owned(),
                "src/old name.ts".to_owned(),
                "src/conflict.ts".to_owned(),
            ])
        );

        let numstat = "12\t4\tsrc/a.ts\x00-\t-\tassets/logo.png\x000\t0\t\x00src/old.ts\x00src/new.ts\x00";
        let counts = parse_numstat_z(numstat.as_bytes());
        assert_eq!(
            counts.get("src/a.ts"),
            Some(&NativeGitLineCounts {
                binary: false,
                additions: 12,
                deletions: 4
            })
        );
        assert_eq!(
            counts.get("assets/logo.png"),
            Some(&NativeGitLineCounts {
                binary: true,
                additions: 0,
                deletions: 0
            })
        );
        assert_eq!(
            counts.get("src/new.ts"),
            Some(&NativeGitLineCounts {
                binary: false,
                additions: 0,
                deletions: 0
            })
        );
    }
}

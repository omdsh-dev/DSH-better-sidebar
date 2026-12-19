use napi_derive::napi;
use regex::Regex;

/// One compiled exclude pattern passed from JS (`compileExcludePatterns`).
#[napi(object)]
#[derive(Clone, Debug)]
pub struct NativeExcludePattern {
    /// `"name"`, `"path"`, or `"suffix"`.
    pub kind: String,
    /// Normalized glob body (already trimmed, slash-normalized, and prefix-stripped).
    pub body: String,
}

/// Complete exclude matcher specification passed across N-API.
#[napi(object)]
#[derive(Clone, Debug)]
pub struct NativeExcludeSpec {
    pub root: String,
    pub case_insensitive: bool,
    pub patterns: Vec<NativeExcludePattern>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PatternKind {
    Name,
    Path,
    Suffix,
}

#[derive(Clone, Debug)]
struct CompiledPattern {
    kind: PatternKind,
    regex: Regex,
}

/// Relationship between a caller's traversal directory and `ExcludeMatcher`'s root.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RootRelation {
    /// Traversal root equals `exclude.root`: root-relative paths match `exclude.root` directly.
    SameRoot,
    /// Traversal root is a subdirectory under `exclude.root` at the given `'/'`-separated prefix.
    Subdir(String),
    /// Traversal root is outside (or an ancestor of) `exclude.root`: resolve against full paths.
    Other,
}

/// Compiled native exclude matcher matching `src/host/fs/exclude-patterns.ts`.
#[derive(Clone, Debug)]
pub struct ExcludeMatcher {
    root_norm: String,
    case_insensitive: bool,
    needs_rel: bool,
    patterns: Vec<CompiledPattern>,
}

impl ExcludeMatcher {
    /// Compile a `NativeExcludeSpec` into an `ExcludeMatcher`.
    /// Returns `None` if no valid patterns were provided or if any regex fails to compile.
    pub fn compile(spec: &NativeExcludeSpec) -> Result<Option<Self>, String> {
        let mut compiled = Vec::with_capacity(spec.patterns.len());
        for item in &spec.patterns {
            let kind = match item.kind.as_str() {
                "name" => PatternKind::Name,
                "path" => PatternKind::Path,
                "suffix" => PatternKind::Suffix,
                other => return Err(format!("unknown exclude pattern kind: {other}")),
            };
            let regex = glob_to_regex(&item.body, spec.case_insensitive)?;
            compiled.push(CompiledPattern { kind, regex });
        }
        if compiled.is_empty() {
            return Ok(None);
        }
        let needs_rel = compiled.iter().any(|p| p.kind != PatternKind::Name);
        let root_norm = normalize_path_lexical(&spec.root, cfg!(windows));
        Ok(Some(Self {
            root_norm,
            case_insensitive: spec.case_insensitive,
            needs_rel,
            patterns: compiled,
        }))
    }

    /// Whether any pattern requires a root-relative path (`path` or `suffix`).
    pub fn needs_rel(&self) -> bool {
        self.needs_rel
    }

    /// Classify `traversal_root` relative to this matcher's configured root.
    pub fn root_relation(&self, traversal_root: &str) -> RootRelation {
        match relative_to_root(
            &self.root_norm,
            traversal_root,
            self.case_insensitive,
            cfg!(windows),
        ) {
            Some(rel) if rel.is_empty() => RootRelation::SameRoot,
            Some(rel) => RootRelation::Subdir(rel),
            None => RootRelation::Other,
        }
    }

    /// Test whether `entry_path` (with basename `name`) matches any exclude pattern.
    pub fn is_excluded(&self, entry_path: &str, name: &str) -> bool {
        let mut rel_cached: Option<Option<String>> = None;
        for pattern in &self.patterns {
            match pattern.kind {
                PatternKind::Name => {
                    if pattern.regex.is_match(name) {
                        return true;
                    }
                }
                PatternKind::Path => {
                    if !self.needs_rel {
                        continue;
                    }
                    let rel = rel_cached.get_or_insert_with(|| {
                        relative_to_root(
                            &self.root_norm,
                            entry_path,
                            self.case_insensitive,
                            cfg!(windows),
                        )
                    });
                    if let Some(rel_str) = rel.as_deref() {
                        if !rel_str.is_empty() && pattern.regex.is_match(rel_str) {
                            return true;
                        }
                    }
                }
                PatternKind::Suffix => {
                    if pattern.regex.is_match(name) {
                        return true;
                    }
                    if !self.needs_rel {
                        continue;
                    }
                    let rel = rel_cached.get_or_insert_with(|| {
                        relative_to_root(
                            &self.root_norm,
                            entry_path,
                            self.case_insensitive,
                            cfg!(windows),
                        )
                    });
                    if let Some(rel_str) = rel.as_deref() {
                        if !rel_str.is_empty() && matches_suffix_runs(&pattern.regex, rel_str) {
                            return true;
                        }
                    }
                }
            }
        }
        false
    }

    /// Fast-path test when the caller already has the `exclude.root`-relative `'/'`-separated
    /// path (for example during recursive search under `root`).
    pub fn is_excluded_rel(&self, rel_path: &str, name: &str) -> bool {
        for pattern in &self.patterns {
            match pattern.kind {
                PatternKind::Name => {
                    if pattern.regex.is_match(name) {
                        return true;
                    }
                }
                PatternKind::Path => {
                    if !rel_path.is_empty() && pattern.regex.is_match(rel_path) {
                        return true;
                    }
                }
                PatternKind::Suffix => {
                    if pattern.regex.is_match(name) {
                        return true;
                    }
                    if !rel_path.is_empty() && matches_suffix_runs(&pattern.regex, rel_path) {
                        return true;
                    }
                }
            }
        }
        false
    }

    /// Fast-path test when traversing a subdirectory (`prefix`) under `exclude.root`.
    pub fn is_excluded_under_prefix(&self, prefix: &str, rel_path: &str, name: &str) -> bool {
        let mut full_rel = String::with_capacity(prefix.len() + 1 + rel_path.len());
        full_rel.push_str(prefix);
        if !rel_path.is_empty() {
            full_rel.push('/');
            full_rel.push_str(rel_path);
        }
        self.is_excluded_rel(&full_rel, name)
    }
}

/// Test any trailing segment run of `rel` that contains at least two segments
/// (the single trailing segment `name` was already tested by the caller).
fn matches_suffix_runs(regex: &Regex, rel: &str) -> bool {
    if !rel.contains('/') {
        return false;
    }
    if regex.is_match(rel) {
        return true;
    }
    for slash_idx in memchr::memchr_iter(b'/', rel.as_bytes()) {
        let tail = &rel[slash_idx + 1..];
        if tail.contains('/') && regex.is_match(tail) {
            return true;
        }
    }
    false
}

/// Compile one normalized glob body to an anchored `Regex`, matching JS `globToRegExp`.
fn glob_to_regex(body: &str, case_insensitive: bool) -> Result<Regex, String> {
    let mut out = String::with_capacity(body.len() * 2 + 8);
    if case_insensitive {
        out.push_str("(?i)");
    }
    out.push('^');
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '*' {
            if chars.get(i + 1) == Some(&'*') {
                out.push_str(".*");
                i += 2;
            } else {
                out.push_str("[^/]*");
                i += 1;
            }
            continue;
        }
        if ch == '?' {
            out.push_str("[^/]");
            i += 1;
            continue;
        }
        if matches!(
            ch,
            '.' | '+' | '^' | '$' | '{' | '}' | '(' | ')' | '|' | '[' | ']' | '\\'
        ) {
            out.push('\\');
        }
        out.push(ch);
        i += 1;
    }
    out.push('$');
    Regex::new(&out).map_err(|err| err.to_string())
}

/// Lexically normalize separators for prefix-based relative path computation.
/// Collapses duplicate slashes while preserving a leading `"//"` UNC prefix when
/// `unify_backslashes` is enabled (Windows).
fn normalize_path_lexical(path: &str, unify_backslashes: bool) -> String {
    let mut out = String::with_capacity(path.len());
    let mut prev_slash = false;
    let mut chars = path.chars().peekable();

    // Preserve Windows UNC leading `\\` or `//` as `//`.
    if unify_backslashes {
        let mut leading_slashes = 0usize;
        while let Some(&ch) = chars.peek() {
            if ch == '/' || ch == '\\' {
                chars.next();
                leading_slashes += 1;
            } else {
                break;
            }
        }
        if leading_slashes >= 2 {
            out.push_str("//");
            prev_slash = true;
        } else if leading_slashes == 1 {
            out.push('/');
            prev_slash = true;
        }
    }

    for ch in chars {
        let mapped = if unify_backslashes && ch == '\\' {
            '/'
        } else {
            ch
        };
        if mapped == '/' {
            if !prev_slash {
                out.push('/');
                prev_slash = true;
            }
        } else {
            out.push(mapped);
            prev_slash = false;
        }
    }

    // Trim trailing slashes unless the entire path is `/` or `//`.
    while out.len() > 1 && out.ends_with('/') && !(unify_backslashes && out == "//") {
        out.pop();
    }
    out
}

/// Compute the `'/'`-separated relative path of `entry_path` under `root_norm`.
/// Returns `None` if `entry_path` is outside `root_norm` (i.e. `path.relative` starts with `..`).
fn relative_to_root(
    root_norm: &str,
    entry_path: &str,
    case_insensitive: bool,
    unify_backslashes: bool,
) -> Option<String> {
    let entry_norm = normalize_path_lexical(entry_path, unify_backslashes);

    if root_norm == "/" {
        if entry_norm == "/" {
            return Some(String::new());
        }
        if let Some(rest) = entry_norm.strip_prefix('/') {
            return Some(rest.to_owned());
        }
        return None;
    }

    if entry_norm.len() == root_norm.len() {
        let eq = if case_insensitive {
            entry_norm.eq_ignore_ascii_case(root_norm)
        } else {
            entry_norm == root_norm
        };
        return eq.then(String::new);
    }

    // Checking the ASCII `'/'` byte at `root_norm.len()` first guarantees a valid
    // UTF-8 char boundary (`b'/'` is never a UTF-8 continuation byte) and prevents
    // any slice panic when `entry_norm` has multi-byte UTF-8 characters spanning
    // `root_norm.len()`.
    if entry_norm.len() > root_norm.len()
        && entry_norm.as_bytes().get(root_norm.len()) == Some(&b'/')
        && entry_norm.is_char_boundary(root_norm.len())
    {
        let prefix = &entry_norm[..root_norm.len()];
        let eq = if case_insensitive {
            prefix.eq_ignore_ascii_case(root_norm)
        } else {
            prefix == root_norm
        };
        if eq {
            return Some(entry_norm[root_norm.len() + 1..].to_owned());
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_matcher(root: &str, case_insensitive: bool, specs: &[(&str, &str)]) -> ExcludeMatcher {
        let spec = NativeExcludeSpec {
            root: root.to_owned(),
            case_insensitive,
            patterns: specs
                .iter()
                .map(|(kind, body)| NativeExcludePattern {
                    kind: (*kind).to_owned(),
                    body: (*body).to_owned(),
                })
                .collect(),
        };
        match ExcludeMatcher::compile(&spec) {
            Ok(Some(m)) => m,
            other => panic!("expected matcher, got {other:?}"),
        }
    }

    #[test]
    fn matches_name_path_and_suffix_patterns() {
        let m = make_matcher(
            "/work/project",
            false,
            &[
                ("name", "*.log"),
                ("path", "build/out"),
                ("suffix", "cache/tmp"),
                ("suffix", ".git"),
            ],
        );
        assert!(m.is_excluded("/work/project/app.log", "app.log"));
        assert!(m.is_excluded("/work/project/deep/app.log", "app.log"));
        assert!(!m.is_excluded("/work/project/app.txt", "app.txt"));

        assert!(m.is_excluded("/work/project/build/out", "out"));
        assert!(!m.is_excluded("/work/project/src/build/out", "out"));

        assert!(m.is_excluded("/work/project/cache/tmp", "tmp"));
        assert!(m.is_excluded("/work/project/deep/cache/tmp", "tmp"));
        assert!(!m.is_excluded("/work/project/deep/cache/other", "other"));
        assert!(m.is_excluded("/work/project/deep/.git", ".git"));
    }

    #[test]
    fn outside_root_does_not_match_path_patterns() {
        let m = make_matcher("/work/project", false, &[("path", "build/out")]);
        assert!(!m.is_excluded("/work/other/build/out", "out"));
    }

    #[test]
    fn multibyte_utf8_outside_root_never_panics_on_char_boundary() {
        // "/work/proj" is 10 bytes; in "/work/中文目录/a.txt", byte 10 falls inside '文'.
        let m = make_matcher("/work/proj", false, &[("path", "build/out")]);
        assert!(!m.is_excluded("/work/中文目录/a.txt", "a.txt"));
        let m_ci = make_matcher("/work/proj", true, &[("path", "build/out")]);
        assert!(!m_ci.is_excluded("/work/中文目录/a.txt", "a.txt"));
    }

    #[test]
    fn root_slash_and_duplicate_slashes_normalize_cleanly() {
        assert_eq!(
            relative_to_root("/", "//build/out", false, false),
            Some("build/out".to_owned())
        );
        assert_eq!(
            relative_to_root("/", "/", false, false),
            Some(String::new())
        );
        let root_norm = normalize_path_lexical("/work//project/", false);
        assert_eq!(root_norm, "/work/project");
        assert_eq!(
            relative_to_root(&root_norm, "/work/project//build/out/", false, false),
            Some("build/out".to_owned())
        );
    }

    #[test]
    fn windows_drive_and_unc_roots_resolve_relative_paths() {
        let drive_root = normalize_path_lexical(r"C:\", true);
        assert_eq!(drive_root, "C:");
        assert_eq!(
            relative_to_root(&drive_root, r"c:\build\out", true, true),
            Some("build/out".to_owned())
        );

        let repo_root = normalize_path_lexical(r"C:\Repo\", true);
        assert_eq!(repo_root, "C:/Repo");
        assert_eq!(
            relative_to_root(&repo_root, r"c:\repo\Build\Out", true, true),
            Some("Build/Out".to_owned())
        );
        assert_eq!(
            relative_to_root(&repo_root, r"D:\repo\Build\Out", true, true),
            None
        );

        let unc_root = normalize_path_lexical(r"\\server\share\repo\", true);
        assert_eq!(unc_root, "//server/share/repo");
        assert_eq!(
            relative_to_root(&unc_root, r"\\SERVER\SHARE\repo\build\out", true, true),
            Some("build/out".to_owned())
        );
        assert_eq!(
            relative_to_root(&unc_root, r"\\server\other\repo\build\out", true, true),
            None
        );
    }

    #[test]
    fn root_relation_and_under_prefix_matching() {
        let m = make_matcher(
            "/work/project",
            false,
            &[("path", "packages/sub/secret"), ("suffix", "cache/tmp")],
        );
        assert_eq!(m.root_relation("/work/project"), RootRelation::SameRoot);
        assert_eq!(
            m.root_relation("/work/project/packages/sub"),
            RootRelation::Subdir("packages/sub".to_owned())
        );
        assert_eq!(m.root_relation("/work"), RootRelation::Other);
        assert!(m.is_excluded_under_prefix("packages/sub", "secret", "secret"));
        assert!(!m.is_excluded_under_prefix("packages/sub", "keep", "keep"));
        assert!(m.is_excluded_under_prefix("packages/sub", "cache/tmp", "tmp"));
    }

    #[test]
    fn case_insensitive_mode_matches_windows_semantics() {
        let m = make_matcher("/work", true, &[("name", "Thumbs.db")]);
        assert!(m.is_excluded("/work/thumbs.db", "thumbs.db"));
    }
}

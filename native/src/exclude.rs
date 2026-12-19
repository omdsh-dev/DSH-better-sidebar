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
        let root_norm = normalize_root_for_rel(&spec.root);
        Ok(Some(Self {
            root_norm,
            case_insensitive: spec.case_insensitive,
            needs_rel,
            patterns: compiled,
        }))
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
                        relative_to_root(&self.root_norm, entry_path, self.case_insensitive)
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
                        relative_to_root(&self.root_norm, entry_path, self.case_insensitive)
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

    /// Fast-path test when the caller already has the root-relative `'/'`-separated path
    /// (for example during recursive search under `root`).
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

fn normalize_root_for_rel(root: &str) -> String {
    let unified = if cfg!(windows) {
        root.replace('\\', "/")
    } else {
        root.to_owned()
    };
    let trimmed = unified.trim_end_matches('/');
    if trimmed.is_empty() && unified.starts_with('/') {
        "/".to_owned()
    } else {
        trimmed.to_owned()
    }
}

/// Compute the `'/'`-separated relative path of `entry_path` under `root_norm`.
/// Returns `None` if `entry_path` is outside `root_norm` (i.e. `path.relative` starts with `..`).
fn relative_to_root(root_norm: &str, entry_path: &str, case_insensitive: bool) -> Option<String> {
    let entry_owned;
    let entry = if cfg!(windows) && entry_path.contains('\\') {
        entry_owned = entry_path.replace('\\', "/");
        entry_owned.as_str()
    } else {
        entry_path
    };
    let entry_trimmed = if entry.len() > 1 {
        entry.trim_end_matches('/')
    } else {
        entry
    };

    if root_norm == "/" {
        if let Some(rest) = entry_trimmed.strip_prefix('/') {
            return Some(rest.to_owned());
        }
        return None;
    }

    if entry_trimmed.len() == root_norm.len() {
        let eq = if case_insensitive {
            entry_trimmed.eq_ignore_ascii_case(root_norm)
        } else {
            entry_trimmed == root_norm
        };
        if eq {
            return Some(String::new());
        }
        return None;
    }

    if entry_trimmed.len() > root_norm.len() {
        let prefix = &entry_trimmed[..root_norm.len()];
        let eq = if case_insensitive {
            prefix.eq_ignore_ascii_case(root_norm)
        } else {
            prefix == root_norm
        };
        if eq && entry_trimmed.as_bytes().get(root_norm.len()) == Some(&b'/') {
            return Some(entry_trimmed[root_norm.len() + 1..].to_owned());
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
    fn case_insensitive_mode_matches_windows_semantics() {
        let m = make_matcher("/work", true, &[("name", "Thumbs.db")]);
        assert!(m.is_excluded("/work/thumbs.db", "thumbs.db"));
    }
}

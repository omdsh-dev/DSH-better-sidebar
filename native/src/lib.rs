mod exclude;
mod fs_search;
mod fs_tree;
mod git_status;
mod pool;

/// Contract signature checked by the TypeScript loader before dispatching any
/// native call. Bump whenever any N-API input/output struct or method changes
/// so stale `.node` binaries fall back cleanly to the pure-Node implementation.
pub const NATIVE_CONTRACT_SIGNATURE: &str =
    "dsh-better-sidebar-native:v1:listDirectory|searchFiles|discoverRepoRoots|gitStatus";

/// Return the compiled addon's N-API contract signature.
#[napi_derive::napi]
pub fn native_contract_signature() -> &'static str {
    NATIVE_CONTRACT_SIGNATURE
}

#[napi_derive::module_init]
fn init_bounded_tokio_runtime() {
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(2, 4);
    if let Ok(rt) = napi::tokio::runtime::Builder::new_multi_thread()
        .worker_threads(workers)
        .max_blocking_threads(8)
        .thread_name("dsh-sb-rt")
        .enable_all()
        .build()
    {
        napi::bindgen_prelude::create_custom_tokio_runtime(rt);
    }
}

pub use exclude::{NativeExcludePattern, NativeExcludeSpec};
pub use fs_search::{
    search_files_native, NativePermissionError, NativeSearchOptions, NativeSearchResult,
};
pub use fs_tree::{list_directory_native, NativeFsEntry, NativeFsListing};
pub use git_status::{
    discover_repo_roots_native, git_status_native, NativeGitLineCounts, NativeGitStatus,
    NativeGitStatusEntry,
};

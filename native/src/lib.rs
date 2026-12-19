mod exclude;
mod fs_search;
mod fs_tree;
mod git_status;
mod pool;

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

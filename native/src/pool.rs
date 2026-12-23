use std::sync::OnceLock;

/// Upper bound on worker threads spawned by the addon's private Rayon pool.
/// Prevents high-core hosts (e.g. 128-core Linux servers) from spawning hundreds
/// of threads and exhausting container pid limits on the first parallel walk.
const MAX_RAYON_THREADS: usize = 8;

/// Minimum worker threads when parallelism is available.
const MIN_RAYON_THREADS: usize = 2;

static RAYON_POOL: OnceLock<Option<rayon::ThreadPool>> = OnceLock::new();

fn build_pool() -> Option<rayon::ThreadPool> {
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(MIN_RAYON_THREADS, MAX_RAYON_THREADS);
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .thread_name(|idx| format!("dsh-sb-ray-{idx}"))
        .build()
        .ok()
}

/// Run `op` inside the addon's bounded Rayon thread pool (at most 8 workers),
/// falling back to inline execution on the caller thread if pool creation fails.
pub fn install<R: Send>(op: impl FnOnce() -> R + Send) -> R {
    match RAYON_POOL.get_or_init(build_pool) {
        Some(pool) => pool.install(op),
        None => op(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pool_is_bounded_and_executes_work() {
        let count = install(rayon::current_num_threads);
        assert!((1..=MAX_RAYON_THREADS).contains(&count));
    }
}

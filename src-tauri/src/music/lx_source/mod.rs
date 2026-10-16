pub mod commands;
pub mod importer;
pub use commands::{
    lx_get_play_url, lx_import_source, lx_list_sources, lx_search, lx_set_source_status,
};
pub use importer::lx_pick_source_file;
pub mod broker;
#[cfg(windows)]
pub mod job;
pub mod protocol;
pub mod store;
#[cfg(windows)]
pub mod supervisor;
#[cfg(not(windows))]
pub mod supervisor {
    #[derive(Default)]
    pub struct Supervisor;
    pub struct Pending;
    impl Pending {
        pub async fn wait(self) -> Result<String, String> {
            Err("sandbox_unavailable".into())
        }
    }
    impl Supervisor {
        pub async fn cancel_source_and_wait(&self, _source: &str) -> Result<(), String> {
            Ok(())
        }
        pub fn cancel_source(&self, _source: &str) {}
        pub fn cancel_owner(&self, _owner: Option<&str>) {}
        pub fn start_lx(
            &self,
            _exe: std::path::PathBuf,
            _owner: String,
            _source: String,
            _script: String,
            _policy: super::broker::Policy,
            _operation: super::protocol::Operation,
        ) -> Result<Pending, String> {
            Err("sandbox_unavailable".into())
        }
    }
}

#[derive(Default)]
pub struct RegistryLock(tokio::sync::Mutex<()>);

#[cfg(test)]
mod tests;

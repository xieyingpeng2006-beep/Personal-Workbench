//! Shutdown must not depend on the async server lock or a reusable numeric PID.
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use tokio::process::{Child, Command};

#[derive(Default)]
struct State {
    closing: bool,
    child: Weak<Mutex<Child>>,
}

#[derive(Default)]
pub(crate) struct ChildSlot(Mutex<State>);

pub(crate) struct ManagedChild(Arc<Mutex<Child>>);

impl ChildSlot {
    // Hold only during spawn and registration, never during startup IO or health checks.
    pub(crate) fn spawn(&self, command: &mut Command) -> std::io::Result<ManagedChild> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.closing || state.child.upgrade().is_some() {
            return Err(std::io::Error::other("后台进程正在退出或已启动"));
        }
        let child = Arc::new(Mutex::new(command.kill_on_drop(true).spawn()?));
        state.child = Arc::downgrade(&child);
        Ok(ManagedChild(child))
    }

    pub(crate) fn shutdown(&self) {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        state.closing = true;
        if let Some(child) = state.child.upgrade() {
            let _ = ManagedChild(child).start_kill();
        }
    }
}

impl ManagedChild {
    pub(crate) fn lock(&self) -> MutexGuard<'_, Child> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn try_wait(&self) -> std::io::Result<Option<std::process::ExitStatus>> {
        self.lock().try_wait()
    }

    fn start_kill(&self) -> std::io::Result<()> {
        let mut child = self.lock();
        if child.try_wait()?.is_none() {
            child.start_kill()?;
        }
        Ok(())
    }

    pub(crate) async fn stop(&self) -> std::io::Result<()> {
        self.start_kill()?;
        // Keep ownership on timeout. Do not replace a model until its process is gone.
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while self.try_wait()?.is_none() {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            Ok(())
        })
        .await?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sleeper() -> Command {
        #[cfg(windows)]
        let cmd = {
            let mut cmd = Command::new("ping.exe");
            cmd.args(["-n", "30", "127.0.0.1"])
                .creation_flags(0x08000000);
            cmd
        };
        #[cfg(not(windows))]
        let cmd = {
            let mut cmd = Command::new("sleep");
            cmd.arg("30");
            cmd
        };
        cmd
    }

    #[tokio::test]
    async fn shutdown_during_startup_stops_only_owned_child_and_rejects_restart() {
        let owner = ChildSlot::default();
        let process = owner
            .spawn(sleeper().stdout(std::process::Stdio::null()))
            .unwrap();
        assert!(owner.spawn(&mut sleeper()).is_err());
        owner.shutdown();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while process.try_wait().unwrap().is_none() {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        owner.shutdown();
        drop(process);
        assert!(owner.spawn(&mut sleeper()).is_err());
    }

    #[tokio::test]
    async fn stopped_child_releases_registration_for_next_launch() {
        let owner = ChildSlot::default();
        for _ in 0..2 {
            let process = owner
                .spawn(sleeper().stdout(std::process::Stdio::null()))
                .unwrap();
            process.stop().await.unwrap();
            assert!(process.try_wait().unwrap().is_some());
        }
        assert!(owner.0.lock().unwrap().child.upgrade().is_none());
    }
}

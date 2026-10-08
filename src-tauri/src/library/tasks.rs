use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

enum Slot {
    Running(Arc<AtomicBool>),
    Committing(Arc<AtomicBool>),
    Cancelled(Instant),
}

type Slots = HashMap<(String, String), Slot>;

#[derive(Clone, Default)]
pub struct ScanTasks(Arc<Mutex<Slots>>);

pub struct Registration {
    tasks: ScanTasks,
    key: (String, String),
    cancelled: Arc<AtomicBool>,
}

fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 128 {
        Err("[invalid_response] 无效的扫描请求 ID".into())
    } else {
        Ok(())
    }
}

fn prune(slots: &mut Slots) {
    slots.retain(|_, slot| match slot {
        Slot::Running(_) | Slot::Committing(_) => true,
        Slot::Cancelled(time) => time.elapsed() < Duration::from_secs(120),
    });
}

impl ScanTasks {
    pub fn begin(&self, window: &str, id: &str) -> Result<Registration, String> {
        validate_id(id)?;
        let mut slots = self.0.lock().map_err(|_| "[service] 扫描状态不可用")?;
        prune(&mut slots);
        let key = (window.to_string(), id.to_string());
        match slots.get(&key) {
            Some(Slot::Running(_) | Slot::Committing(_)) => {
                return Err("[service] 扫描请求 ID 已在使用".into())
            }
            Some(Slot::Cancelled(_)) => {
                slots.remove(&key);
                return Err("[cancelled] 扫描已取消".into());
            }
            None => {}
        }
        if slots.len() >= 1024 {
            return Err("[service] 扫描任务数量超限".into());
        }
        if slots
            .values()
            .filter(|slot| matches!(slot, Slot::Running(_) | Slot::Committing(_)))
            .count()
            >= 4
        {
            return Err("[service] 同时扫描任务数量超限".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        slots.insert(key.clone(), Slot::Running(cancelled.clone()));
        Ok(Registration {
            tasks: self.clone(),
            key,
            cancelled,
        })
    }

    pub fn cancel(&self, window: &str, id: &str) -> Result<(), String> {
        validate_id(id)?;
        let mut slots = self.0.lock().map_err(|_| "[service] 扫描状态不可用")?;
        prune(&mut slots);
        let key = (window.to_string(), id.to_string());
        match slots.get(&key) {
            Some(Slot::Running(cancelled)) => cancelled.store(true, Ordering::Release),
            Some(Slot::Committing(_)) => return Err("[storage] 导入正在提交，请等待完成".into()),
            Some(Slot::Cancelled(_)) => {}
            None => {
                if slots.len() >= 1024 {
                    return Err("[service] 扫描任务数量超限".into());
                }
                slots.insert(key, Slot::Cancelled(Instant::now()));
            }
        }
        Ok(())
    }
}

impl Registration {
    pub fn cancelled(&self) -> &AtomicBool {
        &self.cancelled
    }
    pub fn flag(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    pub fn begin_commit(&self) -> Result<(), String> {
        let mut slots = self
            .tasks
            .0
            .lock()
            .map_err(|_| "[service] 扫描状态不可用")?;
        if self.cancelled.load(Ordering::Acquire) {
            return Err("[cancelled] 导入已取消".into());
        }
        slots.insert(self.key.clone(), Slot::Committing(self.cancelled.clone()));
        Ok(())
    }

    pub fn finish<T>(self, result: Result<T, String>) -> Result<T, String> {
        // Serialize completion with cancel. Imports seal cancellation before
        // their SQL commit; committed success cannot become a cancelled result.
        let mut slots = self
            .tasks
            .0
            .lock()
            .map_err(|_| "[service] 扫描状态不可用")?;
        let result = if self.cancelled.load(Ordering::Acquire) {
            Err("[cancelled] 扫描已取消".into())
        } else {
            result
        };
        slots.remove(&self.key);
        drop(slots);
        result
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        if let Ok(mut slots) = self.tasks.0.lock() {
            if matches!(slots.get(&self.key), Some(Slot::Running(flag) | Slot::Committing(flag)) if Arc::ptr_eq(flag, &self.cancelled))
            {
                slots.remove(&self.key);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn early_cancel_is_scoped_and_consumed() {
        let tasks = ScanTasks::default();
        tasks.cancel("main", "a").unwrap();
        assert!(tasks
            .begin("main", "a")
            .err()
            .unwrap()
            .starts_with("[cancelled]"));
        let other = tasks.begin("other", "a").unwrap();
        assert_eq!(other.finish(Ok(42)).unwrap(), 42);
        tasks.begin("main", "a").unwrap().finish(Ok(())).unwrap();
        assert!(tasks.0.lock().unwrap().is_empty());
    }

    #[test]
    fn active_cancel_wins_over_successful_preview() {
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "a").unwrap();
        tasks.cancel("main", "a").unwrap();
        assert!(registration.cancelled().load(Ordering::Acquire));
        assert!(registration
            .finish(Ok(42))
            .unwrap_err()
            .starts_with("[cancelled]"));
        assert!(tasks.0.lock().unwrap().is_empty());
    }

    #[test]
    fn duplicate_job_and_invalid_ids_are_rejected() {
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "a").unwrap();
        assert!(tasks.begin("main", "a").is_err());
        assert!(tasks.begin("main", "").is_err());
        assert!(tasks.cancel("main", &"x".repeat(129)).is_err());
        drop(registration);
        assert!(tasks.0.lock().unwrap().is_empty());
    }

    #[test]
    fn old_drop_cannot_remove_a_new_registration() {
        let tasks = ScanTasks::default();
        let old = tasks.begin("main", "a").unwrap();
        tasks.0.lock().unwrap().remove(&old.key);
        let new = tasks.begin("main", "a").unwrap();
        drop(old);
        assert!(tasks.begin("main", "a").is_err());
        new.finish(Ok(())).unwrap();
    }

    #[test]
    fn workers_are_bounded_and_failed_results_clean_up() {
        let tasks = ScanTasks::default();
        let registrations: Vec<_> = (0..4)
            .map(|n| tasks.begin("main", &n.to_string()).unwrap())
            .collect();
        assert!(tasks.begin("main", "extra").is_err());
        drop(registrations);
        let registration = tasks.begin("main", "failed").unwrap();
        assert_eq!(
            registration
                .finish::<()>(Err("scan failed".into()))
                .unwrap_err(),
            "scan failed"
        );
        assert!(tasks.0.lock().unwrap().is_empty());
    }

    #[test]
    fn cancellation_is_rejected_after_commit_seal_and_success_is_not_discarded() {
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "commit").unwrap();
        registration.begin_commit().unwrap();
        assert!(tasks.cancel("main", "commit").is_err());
        assert_eq!(registration.finish(Ok(42)).unwrap(), 42);
        assert!(tasks.0.lock().unwrap().is_empty());
        let registration = tasks.begin("main", "cancel").unwrap();
        tasks.cancel("main", "cancel").unwrap();
        assert!(registration.begin_commit().is_err());
    }
}

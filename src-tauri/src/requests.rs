use futures_util::future::{AbortHandle, Abortable};
use std::{
    collections::HashMap,
    future::Future,
    sync::Mutex,
    time::{Duration, Instant},
};

enum Slot {
    Active(AbortHandle),
    Cancelled(Instant),
}

#[derive(Default)]
pub struct Requests(Mutex<HashMap<(String, String), Slot>>);

struct Registration<'a> {
    requests: &'a Requests,
    key: (String, String),
}
impl Drop for Registration<'_> {
    fn drop(&mut self) {
        if let Ok(mut slots) = self.requests.0.lock() {
            slots.remove(&self.key);
        }
    }
}

impl Requests {
    pub fn cancel(&self, window: &str, id: &str) -> Result<(), String> {
        let mut slots = self.0.lock().map_err(|_| "请求状态不可用")?;
        Self::prune(&mut slots);
        let key = (window.to_string(), id.to_string());
        if let Some(Slot::Active(handle)) = slots.get(&key) {
            handle.abort();
        } else {
            // Cancellation can arrive before the start command is dispatched.
            if slots.len() >= 1024 {
                return Err("请求状态数量超限".into());
            }
            slots.insert(key, Slot::Cancelled(Instant::now()));
        }
        Ok(())
    }

    fn prune(slots: &mut HashMap<(String, String), Slot>) {
        slots.retain(|_, slot| match slot {
            Slot::Active(_) => true,
            Slot::Cancelled(time) => time.elapsed() < Duration::from_secs(120),
        });
    }

    pub async fn run<T>(
        &self,
        window: &str,
        id: Option<String>,
        future: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let Some(id) = id else {
            return future.await;
        };
        if id.is_empty() || id.len() > 128 {
            return Err("无效的请求 ID".into());
        }
        let key = (window.to_string(), id);
        let (handle, registration) = AbortHandle::new_pair();
        {
            let mut slots = self.0.lock().map_err(|_| "请求状态不可用")?;
            Self::prune(&mut slots);
            match slots.get(&key) {
                Some(Slot::Cancelled(_)) => {
                    slots.remove(&key);
                    return Err("请求已取消".into());
                }
                Some(Slot::Active(_)) => return Err("请求 ID 已在使用".into()),
                None => {}
            }
            slots.insert(key.clone(), Slot::Active(handle));
        }
        let _guard = Registration {
            requests: self,
            key,
        };
        Abortable::new(future, registration)
            .await
            .map_err(|_| "请求已取消".to_string())?
    }
}

#[tauri::command]
pub fn cancel_request(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    request_id: String,
) -> Result<(), String> {
    requests.cancel(window.label(), &request_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{future, poll};
    #[test]
    fn aborts_pending_work_and_cleans_registration() {
        tauri::async_runtime::block_on(async {
            let requests = Requests::default();
            let task = requests.run(
                "main",
                Some("a".into()),
                future::pending::<Result<(), String>>(),
            );
            futures_util::pin_mut!(task);
            assert!(poll!(&mut task).is_pending());
            requests.cancel("main", "a").unwrap();
            assert_eq!(task.await.unwrap_err(), "请求已取消");
            assert!(requests.0.lock().unwrap().is_empty());
        });
    }
    #[test]
    fn early_cancel_is_scoped_to_window_and_request() {
        tauri::async_runtime::block_on(async {
            let requests = Requests::default();
            requests.cancel("main", "a").unwrap();
            assert_eq!(
                requests
                    .run("main", Some("a".into()), async { Ok(1) })
                    .await
                    .unwrap_err(),
                "请求已取消"
            );
            assert_eq!(
                requests
                    .run("other", Some("a".into()), async { Ok(2) })
                    .await
                    .unwrap(),
                2
            );
        });
    }
}

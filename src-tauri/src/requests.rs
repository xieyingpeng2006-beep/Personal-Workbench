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

pub(crate) async fn read_limited_bytes(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|len| len > max_bytes as u64)
    {
        return Err(format!("响应体超过大小上限（{max_bytes} 字节）"));
    }
    let mut data = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "响应体读取失败或已中断".to_string())?
    {
        if data.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!("响应体超过大小上限（{max_bytes} 字节）"));
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

pub(crate) async fn read_limited_json<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
    max_bytes: usize,
    parse_err: &str,
) -> Result<T, String> {
    let bytes = read_limited_bytes(response, max_bytes).await?;
    serde_json::from_slice(&bytes).map_err(|_| parse_err.to_string())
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

    #[test]
    fn read_limited_bytes_rejects_oversized_response_bodies() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut req = [0u8; 1024];
            let _ = socket.read(&mut req);
            let body = "0123456789abcdef";
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });
        tauri::async_runtime::block_on(async {
            let resp = reqwest::Client::new()
                .get(format!("http://{addr}"))
                .send()
                .await
                .unwrap();
            assert!(read_limited_bytes(resp, 8).await.is_err());
        });
        server.join().unwrap();
    }
}

//! Optional official membership information, independent of session validity.
use serde::Serialize;
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};
use tokio::{sync::Mutex, task::JoinHandle};

#[derive(Clone, Copy, Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Membership {
    Regular,
    Vip,
    Svip,
}

struct Entry {
    revision: String,
    started: Instant,
    value: Option<Membership>,
    task: Option<JoinHandle<Option<Membership>>>,
}
#[derive(Default)]
pub(super) struct Cache(Mutex<HashMap<String, Entry>>);
impl Drop for Cache {
    fn drop(&mut self) {
        for entry in self.0.get_mut().values_mut() {
            if let Some(task) = entry.task.take() {
                task.abort();
            }
        }
    }
}
impl Cache {
    pub(super) async fn read(
        &self,
        platform: &str,
        revision: &str,
        cookie: &str,
        verified: bool,
    ) -> Option<Membership> {
        let mut entries = self.0.lock().await;
        if !verified {
            if let Some(entry) = entries.remove(platform) {
                if let Some(task) = entry.task {
                    task.abort();
                }
            }
            return None;
        }
        let stale = entries.get(platform).is_none_or(|entry| {
            entry.revision != revision || entry.started.elapsed() >= Duration::from_secs(600)
        });
        if stale {
            if let Some(entry) = entries.remove(platform) {
                if let Some(task) = entry.task {
                    task.abort();
                }
            }
            let source = platform.to_owned();
            let credential = cookie.to_owned();
            let task = tokio::spawn(async move {
                tokio::time::timeout(Duration::from_secs(8), async {
                    let cookie = super::candidate_cookie(&source, &credential).ok()?;
                    match source.as_str() {
                        "netease" => super::super::netease::membership(&cookie)
                            .await
                            .ok()
                            .flatten(),
                        "qqmusic" => super::super::qqmusic::membership(&cookie)
                            .await
                            .ok()
                            .flatten(),
                        "kugou" => super::super::kugou_account::membership(&cookie)
                            .await
                            .ok()
                            .flatten(),
                        _ => None,
                    }
                })
                .await
                .ok()
                .flatten()
            });
            entries.insert(
                platform.into(),
                Entry {
                    revision: revision.into(),
                    started: Instant::now(),
                    value: None,
                    task: Some(task),
                },
            );
        }
        let entry = entries.get_mut(platform)?;
        if entry.task.as_ref().is_some_and(|task| task.is_finished()) {
            entry.value = entry.task.take()?.await.ok().flatten();
        }
        entry.value
    }
}

pub(crate) fn netease(data: &serde_json::Value) -> Option<Membership> {
    match data["profile"]["vipType"].as_u64()? {
        0 => Some(Membership::Regular),
        _ => Some(Membership::Vip),
    }
}
pub(crate) fn kugou(data: &serde_json::Value) -> Option<Membership> {
    // vip.kugou.com's loginModule uses role, not producttype (the purchased SKU).
    // Authentication failures can still be HTTP 200. Never infer regular from a
    // missing/unknown role, or promote a music package (31/33) to VIP.
    if data["errno"].as_u64() != Some(0) || data["error_code"].as_u64() != Some(0) {
        return None;
    }
    match data["role"].as_u64()? {
        0 => Some(Membership::Regular),
        1 | 2 | 11 | 13 => Some(Membership::Vip),
        _ => None,
    }
}
pub(crate) fn qqmusic(data: &serde_json::Value) -> Option<Membership> {
    // Official getVipLogo uses HugeVip for SVIP; iSuperVip is a diamond VIP variant.
    if data["HugeVip"].as_u64() == Some(1) {
        return Some(Membership::Svip);
    }
    let flags: Vec<_> = ["iVipFlag", "iSuperVip", "ieight", "itwelve"]
        .iter()
        .map(|key| data[*key].as_u64())
        .collect();
    if flags.iter().any(|v| v.is_some_and(|v| v > 0)) {
        return Some(Membership::Vip);
    }
    flags
        .iter()
        .all(|v| *v == Some(0))
        .then_some(Membership::Regular)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn kugou_requires_authenticated_explicit_membership_role() {
        for role in [1, 2, 11, 13] {
            assert_eq!(
                kugou(&json!({"errno":0,"error_code":0,"role":role})),
                Some(Membership::Vip)
            );
        }
        assert_eq!(
            kugou(&json!({"errno":0,"error_code":0,"role":0})),
            Some(Membership::Regular)
        );
        for data in [
            json!({}),
            json!({"errno":105,"error_code":20017}),
            json!({"errno":105,"error_code":20017,"role":11}),
            json!({"errno":0,"role":11}),
            json!({"error_code":0,"role":11}),
            json!({"errno":0,"error_code":0,"producttype":"6"}),
            json!({"errno":0,"error_code":0,"role":31}),
            json!({"errno":0,"error_code":0,"role":33}),
            json!({"errno":0,"error_code":0,"role":99}),
        ] {
            assert_eq!(kugou(&data), None);
        }
    }
    #[test]
    fn losing_verification_clears_membership_and_cancels_pending_lookup() {
        tauri::async_runtime::block_on(async {
            let cache = Cache::default();
            let task = tokio::spawn(std::future::pending());
            let abort = task.abort_handle();
            cache.0.lock().await.insert(
                "qqmusic".into(),
                Entry {
                    revision: "old".into(),
                    started: Instant::now(),
                    value: Some(Membership::Vip),
                    task: Some(task),
                },
            );
            assert_eq!(cache.read("qqmusic", "new", "", false).await, None);
            assert!(cache.0.lock().await.is_empty());
            tokio::time::timeout(Duration::from_secs(1), async {
                while !abort.is_finished() {
                    tokio::task::yield_now().await;
                }
            })
            .await
            .expect("membership lookup must be cancelled");
        });
    }
    #[test]
    fn missing_membership_is_never_reported_as_regular() {
        assert_eq!(
            netease(&json!({"profile":{"vipType":0}})),
            Some(Membership::Regular)
        );
        assert_eq!(
            netease(&json!({"profile":{"vipType":11}})),
            Some(Membership::Vip)
        );
        assert_eq!(netease(&json!({"profile":{}})), None);
        assert_eq!(qqmusic(&json!({})), None);
        assert_eq!(qqmusic(&json!({"iVipFlag":0})), None);
        assert_eq!(
            qqmusic(&json!({"iVipFlag":0,"iSuperVip":0,"ieight":0,"itwelve":0})),
            Some(Membership::Regular)
        );
        assert_eq!(qqmusic(&json!({"iVipFlag":1})), Some(Membership::Vip));
        assert_eq!(qqmusic(&json!({"iSuperVip":1})), Some(Membership::Vip));
        assert_eq!(qqmusic(&json!({"HugeVip":1})), Some(Membership::Svip));
    }
}

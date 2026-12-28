//! Read-only personal cloud lists. All requests stay on the official gateway.
use super::*;
use serde_json::json;
use std::collections::HashSet;

struct Session {
    cookie: String,
    user: u64,
    token: String,
}
impl Session {
    async fn read(app: &tauri::AppHandle) -> Result<Self, String> {
        let cookie = read_cookie(app, "kugou").await?.unwrap_or_default();
        let fields = cookie_fields(&cookie);
        let user = fields
            .get("KugooID")
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|v| *v > 0);
        let token = fields.get("t").filter(|s| !s.is_empty());
        match (user, token) {
            (Some(user), Some(token)) => Ok(Self {
                cookie,
                user,
                token: token.clone(),
            }),
            _ => Err("[auth_required] 请先登录酷狗账号，再同步个人歌单".into()),
        }
    }
    async fn request(&self, path: &str, mut body: Value) -> Result<Value, String> {
        body["userid"] = self.user.into();
        body["token"] = self.token.clone().into();
        let body = serde_json::to_string(&body).map_err(|_| invalid())?;
        let fields = cookie_fields(&self.cookie);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| invalid())?
            .as_millis()
            .to_string();
        let mid = fields.get("kg_mid").cloned().unwrap_or_else(|| {
            MID.get_or_init(|| uuid::Uuid::new_v4().simple().to_string())
                .clone()
        });
        let mut params: BTreeMap<String, String> = [
            ("appid", "1014".into()),
            ("srcappid", "2919".into()),
            ("clientver", "20000".into()),
            ("clienttime", stamp.clone()),
            ("uuid", stamp),
            ("mid", mid),
            ("plat", "1".into()),
            ("dfid", fields.get("kg_dfid").cloned().unwrap_or("-".into())),
            ("userid", self.user.to_string()),
            ("token", self.token.clone()),
        ]
        .into_iter()
        .map(|(k, v)| (k.into(), v))
        .collect();
        let joined = params
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<String>();
        params.insert(
            "signature".into(),
            format!(
                "{:x}",
                md5::compute(format!(
                    "{WEB_SIGNING_SALT}{joined}{body}{WEB_SIGNING_SALT}"
                ))
            ),
        );
        let mut r = mclient()?
            .post(format!("https://gateway.kugou.com{path}"))
            .query(&params)
            .header("x-router", "cloudlist.service.kugou.com")
            .header("Content-Type", "application/json")
            .header("Referer", "https://www.kugou.com/")
            .timeout(Duration::from_secs(8))
            .body(body)
            .send()
            .await
            .map_err(|_| "[network] 酷狗个人歌单读取失败".to_string())?;
        if !r.status().is_success() {
            return Err("[upstream_rejected] 酷狗个人歌单暂不可用".into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = r.chunk().await.map_err(|_| invalid())? {
            if bytes.len() + chunk.len() > 4 * 1024 * 1024 {
                return Err(invalid());
            }
            bytes.extend_from_slice(&chunk);
        }
        let raw: Value = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if matches!(number(&raw["error_code"]), Some(20017 | 20028)) {
            return Err("[auth_required] 酷狗个人歌单需要有效会话，请重新验证账号".into());
        }
        if number(&raw["status"]) != Some(1) || number(&raw["error_code"]) != Some(0) {
            return Err("[upstream_rejected] 酷狗暂未返回个人歌单，请稍后重试".into());
        }
        let data = raw.get("data").ok_or_else(invalid)?;
        if number(&data["userid"]) != Some(self.user) {
            return Err(invalid());
        }
        Ok(data.clone())
    }
}

fn cloud_id(id: &str) -> Result<u64, String> {
    id.strip_prefix("cloud_")
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|s| s.parse().ok())
        .ok_or_else(invalid)
}
fn playlist(v: &Value) -> Result<Playlist, String> {
    let id = number(&v["listid"]).ok_or_else(invalid)?;
    let name = clean(&v["name"]);
    let count = number(&v["count"])
        .filter(|n| *n <= 10000)
        .ok_or_else(invalid)?;
    if name.trim().is_empty() {
        return Err(invalid());
    }
    Ok(Playlist {
        id: format!("cloud_{id}"),
        name,
        track_count: count,
        cover_img_url: image(&v["pic"]),
        creator: clean(&v["list_create_username"]),
        play_count: None,
        source: "kugou",
    })
}
fn list_page(data: &Value) -> Result<(&Vec<Value>, u64), String> {
    let total = ["list_count", "collect_count", "album_count"]
        .into_iter()
        .try_fold(0u64, |n, k| n.checked_add(number(&data[k])?))
        .filter(|n| *n <= 10000)
        .ok_or_else(invalid)?;
    let rows = data["info"].as_array().ok_or_else(invalid)?;
    Ok((rows, total))
}
async fn lists(session: &Session) -> Result<Vec<Playlist>, String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut expected = None;
    for page in 1..=200 {
        let data = session
            .request(
                "/v7/get_all_list",
                json!({"total_ver":0,"type":2,"page":page,"pagesize":50}),
            )
            .await?;
        let (rows, total) = list_page(&data)?;
        if expected.is_some_and(|n| n != total) {
            return Err(invalid());
        }
        expected = Some(total);
        for row in rows {
            let item = playlist(row)?;
            if !seen.insert(item.id.clone()) {
                return Err("[invalid_response] 酷狗歌单分页重复，请刷新后重试".into());
            }
            if number(&row["is_del"]) == Some(0) && number(&row["type"]) == Some(0) {
                out.push(item);
            }
        }
        if seen.len() as u64 == total {
            return Ok(out);
        }
        if rows.is_empty() || seen.len() as u64 > total {
            return Err(invalid());
        }
    }
    Err(invalid())
}
pub(super) async fn list(app: &tauri::AppHandle) -> Result<Vec<Playlist>, String> {
    tokio::time::timeout(Duration::from_secs(30), async {
        lists(&Session::read(app).await?).await
    })
    .await
    .map_err(|_| "[timeout] 酷狗个人歌单读取超时".to_string())?
}

fn track(v: &Value) -> Result<MusicItem, String> {
    let id = number(&v["mixsongid"])
        .filter(|n| *n > 0)
        .ok_or_else(invalid)?;
    let hash = text(&v["hash"]);
    if hash.len() != 32 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid());
    }
    let artist = v["singerinfo"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|v| clean(&v["name"]))
                .filter(|n| !n.is_empty())
                .collect::<Vec<_>>()
                .join("、")
        })
        .unwrap_or_default();
    let raw_name = clean(&v["name"]);
    let name = raw_name
        .strip_prefix(&format!("{artist} - "))
        .unwrap_or(&raw_name)
        .to_string();
    if name.trim().is_empty() {
        return Err(invalid());
    }
    Ok(MusicItem {
        source: "kugou".into(),
        id: format!("mix_{id}_{}", hash.to_uppercase()),
        name,
        artist,
        album: clean(&v["albuminfo"]["name"]),
        pic: cover_candidates(v).into_iter().next().unwrap_or_default(),
        duration_ms: number(&v["timelen"])
            .filter(|n| *n <= i64::MAX as u64)
            .ok_or_else(invalid)? as i64,
        fee: i64::from(number(&v["media_pay_type"]).is_some_and(|n| n > 0)),
    })
}
fn detail_page(
    data: &Value,
    user: u64,
    id: u64,
    total: u64,
    page: u64,
) -> Result<Vec<&Value>, String> {
    if number(&data["userid"]) != Some(user)
        || number(&data["listid"]) != Some(id)
        || number(&data["count"]) != Some(total)
        || number(&data["page"]) != Some(page)
    {
        return Err(invalid());
    }
    if total == 0
        && (data.get("info").is_some_and(Value::is_null)
            || data["info"].as_object().is_some_and(|v| v.is_empty()))
    {
        return Ok(Vec::new());
    }
    Ok(data["info"]
        .as_array()
        .ok_or_else(invalid)?
        .iter()
        .collect())
}
pub(super) async fn detail(app: &tauri::AppHandle, pid: &str) -> Result<Detail, String> {
    let id = cloud_id(pid)?;
    tokio::time::timeout(Duration::from_secs(45), async {
        let session = Session::read(app).await?;
        let meta = lists(&session).await?.into_iter().find(|p| p.id == pid).ok_or_else(invalid)?;
        let mut all = Vec::new(); let mut seen = HashSet::new(); let mut version = None;
        for page in 1..=200 {
            let data = session.request("/v4/get_list_all_file", json!({"listid":id,"area_code":1,"show_relate_goods":0,"pagesize":50,"allplatform":1,"show_cover":1,"type":0,"page":page})).await?;
            let current = number(&data["list_ver"]).ok_or_else(invalid)?;
            if version.is_some_and(|v| v != current) { return Err("[invalid_response] 酷狗歌单已变化，请刷新后重试".into()); } version = Some(current);
            let rows = detail_page(&data, session.user, id, meta.track_count, page)?;
            let empty = rows.is_empty();
            for row in rows {
                let file_id = text(&row["fileid"]);
                if file_id.is_empty() || !seen.insert(file_id) { return Err("[invalid_response] 酷狗歌曲分页重复，暂不替换播放队列".into()); }
                all.push(row.clone());
            }
            if all.len() as u64 == meta.track_count {
                // Official parallel-save order is not guaranteed across pages; sort the
                // complete set exactly like Android before exposing page/queue order.
                let ordered = order_kugou_rows(all, true);
                let songs = ordered.iter().map(track).collect::<Result<Vec<_>, _>>()?;
                return Ok(Detail { id: meta.id, name: meta.name, track_count: meta.track_count, cover_img_url: meta.cover_img_url, creator: meta.creator, play_count: None, songs, complete: true, notice: String::new() });
            }
            if empty || all.len() as u64 > meta.track_count { return Err("[unavailable] 酷狗未返回完整歌单，请刷新后重试".into()); }
        }
        Err(invalid())
    }).await.map_err(|_| "[timeout] 酷狗完整歌单读取超时".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn personal_lists_and_tracks_keep_separate_identity_and_metadata() {
        let p = playlist(&json!({"listid":0,"name":"我的收藏","count":0,"pic":"https://imge.kugou.com/cover.jpg"})).unwrap();
        assert_eq!(p.id, "cloud_0");
        assert_eq!(cloud_id(&p.id).unwrap(), 0);
        assert!(cloud_id("123").is_err());
        assert!(playlist(&json!({"listid":1,"name":"缺曲数"})).is_err());
        let t = track(&json!({"mixsongid":123,"hash":"0123456789abcdef0123456789abcdef","name":"歌手 - 歌名","singerinfo":[{"name":"歌手"}],"albuminfo":{"name":"专辑"},"timelen":243000,"media_pay_type":3,"cover":"https://imge.kugou.com/cover.jpg"})).unwrap();
        assert_eq!(t.id, "mix_123_0123456789ABCDEF0123456789ABCDEF");
        assert_eq!(t.name, "歌名");
        assert_eq!(t.duration_ms, 243000);
        assert_eq!(t.fee, 1);
    }
    #[test]
    fn pages_reject_wrong_account_playlist_count_and_page() {
        let d = json!({"userid":1,"listid":2,"count":0,"page":1,"info":{}});
        assert!(detail_page(&d, 1, 2, 0, 1).unwrap().is_empty());
        let mut empty = d.clone();
        empty["info"] = Value::Null;
        assert!(detail_page(&empty, 1, 2, 0, 1).unwrap().is_empty());
        empty["count"] = 1.into();
        assert!(detail_page(&empty, 1, 2, 1, 1).is_err());
        for (user, id, total, page) in [(9, 2, 0, 1), (1, 9, 0, 1), (1, 2, 1, 1), (1, 2, 0, 2)] {
            assert!(detail_page(&d, user, id, total, page).is_err());
        }
        assert!(list_page(&json!({"info":[]})).is_err());
        assert_eq!(
            list_page(&json!({"list_count":0,"collect_count":0,"album_count":0,"info":[]}))
                .unwrap()
                .1,
            0
        );
    }
    #[test]
    fn cloud_pages_are_ordered_after_collection_and_use_album_or_union_artwork() {
        let row = |file: &str, mix: u64, name: &str, sort: i64| json!({
            "fileid": file, "mixsongid": mix, "hash": "0123456789abcdef0123456789abcdef",
            "name": format!("歌手 - {name}"), "singerinfo": [{"name": "歌手"}],
            "albuminfo": {"name": "专辑"}, "timelen": 1000, "sort": sort
        });
        let mut first = row("f1", 11, "一", 1);
        first["albuminfo"]["cover"] = json!("http://imge.kugou.com/stdmusic/{size}/one.jpg");
        let mut third = row("f3", 31, "三", 3);
        third["cover"] = json!("https://imge.kugou.com.evil.test/x.jpg");
        let mut second = row("f2", 21, "二", 2);
        second["cover"] = json!("https://bad.test/x.jpg");
        second["trans_param"] = json!({"union_cover": "https://c1.kgimg.com/{size}/union.jpg"});
        let mut fourth = row("f4", 41, "四", 4);
        fourth["album"] = json!({"sizable_cover": "https://kgimg.com/custom/%7Bsize%7D/four.jpg"});
        // Page one arrives as sort 3,1 and page two as sort 4,2.
        let rows: Vec<Value> = [third, first, fourth, second].into_iter().collect();
        let ordered = order_kugou_rows(rows, true);
        let songs = ordered.iter().map(track).collect::<Result<Vec<_>, _>>().unwrap();
        assert_eq!(
            songs.iter().map(|song| song.name.as_str()).collect::<Vec<_>>(),
            ["一", "二", "三", "四"]
        );
        assert_eq!(songs[0].pic, "https://imge.kugou.com/stdmusic/480/one.jpg");
        assert_eq!(songs[1].pic, "https://c1.kgimg.com/480/union.jpg");
        assert!(songs[2].pic.is_empty());
        assert_eq!(songs[3].pic, "https://kgimg.com/custom/480/four.jpg");
    }
}

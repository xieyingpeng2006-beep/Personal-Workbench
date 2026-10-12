use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
fn decode(data: &Value) -> Result<String, String> {
    if data["status"].as_i64() != Some(200) {
        return Err("[service] 酷狗歌词服务未返回成功状态".into());
    }
    let raw = data["content"]
        .as_str()
        .ok_or("[invalid_response] 酷狗歌词内容缺失")?;
    let bytes = STANDARD
        .decode(raw)
        .map_err(|_| "[invalid_response] 酷狗歌词编码异常")?;
    String::from_utf8(bytes).map_err(|_| "[invalid_response] 酷狗歌词不是 UTF-8".into())
}
pub(in crate::music) async fn lyric(hash: &str) -> Result<String, String> {
    super::validate_hash(hash)?;
    tokio::time::timeout(super::KUGOU_TOTAL_BUDGET, async {
        let data = super::json(
            super::mclient()?
                .get("https://lyrics.kugou.com/search")
                .query(&[
                    ("ver", "1"),
                    ("man", "yes"),
                    ("client", "pc"),
                    ("hash", hash),
                ]),
        )
        .await?;
        if data["status"].as_i64() != Some(200) {
            return Err("[service] 酷狗歌词搜索失败".into());
        }
        let rows = data["candidates"]
            .as_array()
            .ok_or("[invalid_response] 酷狗歌词候选列表缺失")?;
        let Some(row) = rows.first() else {
            return Ok(String::new());
        };
        let id = row["id"]
            .as_str()
            .ok_or("[invalid_response] 酷狗歌词 ID 缺失")?;
        let access = row["accesskey"]
            .as_str()
            .ok_or("[invalid_response] 酷狗歌词凭据缺失")?;
        let data = super::json(
            super::mclient()?
                .get("https://lyrics.kugou.com/download")
                .query(&[
                    ("ver", "1"),
                    ("client", "pc"),
                    ("id", id),
                    ("accesskey", access),
                    ("fmt", "lrc"),
                    ("charset", "utf8"),
                ]),
        )
        .await?;
        decode(&data)
    })
    .await
    .map_err(|_| "[timeout] 酷狗歌词请求超时")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lyrics_decode_zero_time_and_reject_bad_status_or_encoding() {
        let text = "[00:00.00]测试\n[00:02]歌词";
        assert_eq!(
            decode(&serde_json::json!({"status":200,"content":STANDARD.encode(text)})).unwrap(),
            text
        );
        for data in [
            serde_json::json!({"status":403}),
            serde_json::json!({"status":200,"content":"%%%"}),
            serde_json::json!({"status":200,"content":STANDARD.encode([255])}),
        ] {
            assert!(decode(&data).is_err());
        }
    }
}

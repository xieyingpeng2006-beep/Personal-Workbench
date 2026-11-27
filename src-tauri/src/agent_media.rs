//! Work files are durable opaque blobs, never executable paths or model context.
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::Manager;

const LIMIT: usize = 32 * 1024 * 1024;
#[derive(Serialize)]
pub struct Asset {
    id: String,
    bytes: usize,
}
fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|_| "无法打开本地文件库")?
        .join("work-files");
    fs::create_dir_all(&path).map_err(|_| "无法创建本地文件库")?;
    Ok(path)
}
fn asset_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.len() != 64
        || !id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err("无效文件引用".into());
    }
    Ok(root.join(id))
}
fn store(root: &Path, bytes: &[u8]) -> Result<Asset, String> {
    static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITES.lock().map_err(|_| "文件库正在恢复，请重试")?;
    if bytes.len() > LIMIT {
        return Err("单文件上限为 32 MB".into());
    }
    let id = format!("{:x}", Sha256::digest(bytes));
    let path = asset_path(root, &id)?;
    if !path.exists() || read(root, &id).is_err() {
        let total = fs::read_dir(root)
            .map_err(|_| "无法读取文件库")?
            .try_fold(0u64, |sum, e| {
                e.and_then(|e| e.metadata())
                    .map(|m| sum.saturating_add(m.len()))
            })
            .map_err(|_| "无法读取文件库容量")?;
        if total + bytes.len() as u64 > 1024 * 1024 * 1024 {
            return Err("本地 Work 文件库已达 1 GB，请先备份并整理文件库".into());
        }
        crate::files::atomic_write(&path, bytes)?;
    }
    Ok(Asset {
        id,
        bytes: bytes.len(),
    })
}
fn read(root: &Path, id: &str) -> Result<Vec<u8>, String> {
    let file = fs::File::open(asset_path(root, id)?).map_err(|_| "原文件不存在，请重新添加附件")?;
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "原文件读取失败")?;
    if bytes.len() > LIMIT || format!("{:x}", Sha256::digest(&bytes)) != id {
        return Err("原文件校验失败".into());
    }
    Ok(bytes)
}
#[tauri::command]
pub async fn agent_file_store(app: tauri::AppHandle, data: String) -> Result<Asset, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if data.len() > LIMIT.div_ceil(3) * 4 {
            return Err("单文件上限为 32 MB".into());
        }
        store(
            &root,
            &base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|_| "文件编码无效")?,
        )
    })
    .await
    .map_err(|_| "文件保存中断")?
}
#[tauri::command]
pub async fn agent_file_read(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        read(&root, &id).map(|b| base64::engine::general_purpose::STANDARD.encode(b))
    })
    .await
    .map_err(|_| "文件读取中断")?
}
#[tauri::command]
pub async fn agent_audio_info(
    app: tauri::AppHandle,
    id: String,
) -> Result<serde_json::Value, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        use lofty::{file::{AudioFile, TaggedFileExt}, tag::Accessor};
        let bytes = read(&root, &id)?;
        let file = lofty::probe::Probe::new(std::io::Cursor::new(bytes))
            .options(lofty::config::ParseOptions::new().read_cover_art(false))
            .guess_file_type().map_err(|_| "无法识别音频格式")?.read().map_err(|_| "无法读取音频标签")?;
        let tag = file.primary_tag().or_else(|| file.first_tag());
        Ok(serde_json::json!({"durationSeconds":file.properties().duration().as_secs_f64(),"sampleRate":file.properties().sample_rate(),"channels":file.properties().channels(),"title":tag.and_then(|t| t.title()).map(|s|s.to_string()),"artist":tag.and_then(|t|t.artist()).map(|s|s.to_string()),"album":tag.and_then(|t|t.album()).map(|s|s.to_string())}))
    }).await.map_err(|_| "音频信息读取中断")?
}
fn key_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| "无法读取音频服务设置")?;
    fs::create_dir_all(&dir).map_err(|_| "无法保存音频服务设置")?;
    Ok(dir.join("elevenlabs.key"))
}
fn audio_key(path: &Path, update: Option<&str>) -> Result<Option<String>, String> {
    #[cfg(not(target_os = "macos"))]
    const HEADER: &[u8] = b"\0Hourchord-DPAPI\0";
    #[cfg(target_os = "macos")]
    const HEADER: &[u8] = b"\0Hourchord-Keychain\0";
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| "音频密钥暂不可用")?;
    let key = match update.map(str::trim) {
        Some("") => {
            return match fs::remove_file(path) {
                Ok(()) => Ok(None),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(_) => Err("删除密钥失败".into()),
            };
        }
        Some(key) => key.to_owned(),
        None => {
            let bytes = match fs::read(path) {
                Ok(bytes) => bytes,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(_) => return Err("读取密钥失败".into()),
            };
            if let Some(cipher) = bytes.strip_prefix(HEADER) {
                return String::from_utf8(crate::llm_providers::protect(cipher, false)?)
                    .map(Some).map_err(|_| "音频密钥已损坏".into());
            }
            // Earlier versions stored the key directly. Replace it atomically on first use.
            let legacy = std::str::from_utf8(&bytes).map_err(|_| "音频密钥已损坏")?.trim();
            if legacy.is_empty() { return Ok(None); }
            legacy.to_owned()
        }
    };
    if key.len() > 512 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("密钥格式无效".into());
    }
    let cipher = crate::llm_providers::protect(key.as_bytes(), true)?;
    crate::files::atomic_write(path, &[HEADER, cipher.as_slice()].concat())?;
    Ok(Some(key))
}
#[tauri::command]
pub fn agent_audio_key(app: tauri::AppHandle, key: Option<String>) -> Result<bool, String> {
    Ok(audio_key(&key_path(&app)?, key.as_deref())?.is_some())
}
fn music_body(prompt: &str, seconds: u32, instrumental: bool) -> Result<serde_json::Value, String> {
    if prompt.trim().is_empty() || prompt.chars().count() > 4100 || !(3..=600).contains(&seconds) {
        return Err("歌曲描述需为 1–4100 字，时长为 3–600 秒".into());
    }
    Ok(
        serde_json::json!({"prompt":prompt,"music_length_ms":seconds * 1000,"force_instrumental":instrumental}),
    )
}
fn multipart(bytes: &[u8]) -> (String, Vec<u8>) {
    let boundary = format!("wb-{}", uuid::Uuid::new_v4());
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"model_id\"\r\n\r\nscribe_v2\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio\"\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}
async fn response_bytes(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    if !response.status().is_success() {
        return Err(format!(
            "ElevenLabs 请求失败（HTTP {}），请检查密钥权限、余额及请求内容",
            response.status().as_u16()
        ));
    }
    let mut out = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "音频服务响应中断")? {
        if out.len() + chunk.len() > limit {
            return Err("音频服务响应超过容量上限".into());
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}
#[tauri::command]
pub async fn agent_audio_request(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: String,
    operation: String,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let app = window.app_handle().clone();
    requests.run(window.label(), Some(request_id), async move {
        let key = audio_key(&key_path(&app)?, None)?.ok_or("请先在设置中填写 ElevenLabs API Key")?;
        let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(600)).build().map_err(|_| "无法创建音频服务连接")?;
        let root = root(&app)?;
        if operation == "generate_music" {
            let prompt = args["prompt"].as_str().ok_or("缺少歌曲描述")?;
            let seconds = args["seconds"].as_u64().and_then(|n| u32::try_from(n).ok()).ok_or("需要歌曲时长")?;
            let body = music_body(prompt, seconds, args["instrumental"].as_bool().unwrap_or(false))?;
            let response = client.post("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128").header("xi-api-key", key.trim()).json(&body).send().await.map_err(|_| "歌曲生成连接失败或超时，请先检查服务记录，避免重复计费")?;
            let bytes = response_bytes(response, LIMIT).await?;
            if !(bytes.starts_with(b"ID3") || (bytes.len() > 2 && bytes[0] == 0xff && bytes[1] & 0xe0 == 0xe0)) { return Err("音频服务未返回有效 MP3".into()); }
            let asset = store(&root, &bytes)?;
            Ok(serde_json::json!({"id":asset.id,"bytes":asset.bytes}))
        } else if operation == "transcribe_audio" {
            let bytes = read(&root, args["sourceId"].as_str().ok_or("缺少音频文件引用")?)?;
            let (content_type, body) = multipart(&bytes);
            let response = client.post("https://api.elevenlabs.io/v1/speech-to-text").header("xi-api-key", key.trim()).header("Content-Type", content_type).body(body).send().await.map_err(|_| "转录连接失败或超时，请先检查服务记录，避免重复计费")?;
            let value: serde_json::Value = serde_json::from_slice(&response_bytes(response, 2 * 1024 * 1024).await?).map_err(|_| "转录响应格式无效")?;
            let text = value["text"].as_str().ok_or("服务未返回转录文本")?;
            Ok(serde_json::json!({"text":text,"language":value["language_code"],"words":value["words"]}))
        } else { Err("不支持的音频操作".into()) }
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn migrates_legacy_audio_keys_and_supports_replacement_and_removal() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("elevenlabs.key");
        let legacy = "synthetic-legacy-key";
        fs::write(&path, legacy).unwrap();
        assert_eq!(audio_key(&path, None).unwrap().as_deref(), Some(legacy));
        let stored = fs::read(&path).unwrap();
        assert!(!stored.windows(legacy.len()).any(|s| s == legacy.as_bytes()));
        assert_eq!(audio_key(&path, None).unwrap().as_deref(), Some(legacy));
        assert_eq!(fs::read(&path).unwrap(), stored);
        audio_key(&path, Some("synthetic-new")).unwrap();
        assert_eq!(audio_key(&path, None).unwrap().as_deref(), Some("synthetic-new"));
        assert!(audio_key(&path, Some("bad key")).is_err());
        assert_eq!(audio_key(&path, None).unwrap().as_deref(), Some("synthetic-new"));
        audio_key(&path, Some("")).unwrap();
        assert!(audio_key(&path, None).unwrap().is_none());
    }
    #[test]
    fn blobs_roundtrip_deduplicate_and_reject_escape_or_corruption() {
        let dir = std::env::temp_dir().join(format!("wb-assets-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let a = store(&dir, b"\0any binary\xff").unwrap();
        assert_eq!(store(&dir, b"\0any binary\xff").unwrap().id, a.id);
        assert_eq!(read(&dir, &a.id).unwrap(), b"\0any binary\xff");
        assert!(read(&dir, "../key").is_err());
        fs::write(asset_path(&dir, &a.id).unwrap(), b"changed").unwrap();
        assert!(read(&dir, &a.id).is_err());
        assert_eq!(store(&dir, b"\0any binary\xff").unwrap().id, a.id);
        assert_eq!(read(&dir, &a.id).unwrap(), b"\0any binary\xff");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn audio_contracts_are_bounded_and_binary_safe() {
        assert!(music_body("song", 2, false).is_err());
        assert!(music_body("song", 601, false).is_err());
        assert_eq!(
            music_body("vocal song", 90, false).unwrap()["force_instrumental"],
            false
        );
        let (_, body) = multipart(b"\0\xff\r\n");
        assert!(body.windows(4).any(|p| p == b"\0\xff\r\n"));
        assert!(body.windows(9).any(|p| p == b"scribe_v2"));
    }
    #[test]
    fn service_errors_never_expose_response_bodies_and_size_is_bounded() {
        use std::io::Write;
        for (status, body, limit, expected) in [
            (401, "secret-provider-body", 100, "HTTP 401"),
            (200, "too large", 2, "容量上限"),
        ] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = [0; 4096];
                let _ = socket.read(&mut request);
                write!(socket, "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            });
            tauri::async_runtime::block_on(async {
                let response = reqwest::Client::new()
                    .get(format!("http://{address}"))
                    .send()
                    .await
                    .unwrap();
                let error = response_bytes(response, limit).await.unwrap_err();
                assert!(error.contains(expected));
                assert!(!error.contains("secret-provider-body"));
            });
            server.join().unwrap();
        }
    }
}

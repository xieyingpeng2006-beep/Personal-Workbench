//! Work files are durable opaque blobs, never executable paths or model context.
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const LIMIT: usize = 32 * 1024 * 1024;
const JOURNAL_AUDIO_LIMIT: usize = 64 * 1024 * 1024;
const JOURNAL_AUDIO_CHUNK_LIMIT: usize = 4 * 1024 * 1024;
const LIBRARY_QUOTA: u64 = 1024 * 1024 * 1024;
const MAX_PENDING_AUDIO_UPLOADS: usize = 8;
const PENDING_UPLOAD_TTL: Duration = Duration::from_secs(30 * 60);

static WRITES: Mutex<()> = Mutex::new(());

struct PendingAudioUpload {
    temp_path: PathBuf,
    bytes: usize,
    header: Vec<u8>,
    hasher: Sha256,
    last_touched: Instant,
}

impl Drop for PendingAudioUpload {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.temp_path);
    }
}

#[derive(Default)]
pub struct AudioUploads(Mutex<HashMap<String, PendingAudioUpload>>);

/// 启动时清理上次异常退出遗留的 `.tmp-audio-*.part` 临时录音文件，防止长期侵占 1 GiB 文件库配额。
pub fn cleanup_stale_audio_uploads(app: &tauri::AppHandle) {
    let Ok(dir) = root(app) else { return };
    let Ok(entries) = fs::read_dir(&dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if (name.starts_with(".tmp-audio-") && name.ends_with(".part"))
            || (name.starts_with(".commit-") && name.ends_with(".tmp"))
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}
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
fn library_bytes(root: &Path, skip_path: Option<&Path>) -> Result<u64, String> {
    fs::read_dir(root)
        .map_err(|_| "无法读取文件库")?
        .try_fold(0u64, |sum, e| {
            let entry = e?;
            if let Some(skip) = skip_path {
                if entry.path() == skip {
                    return Ok(sum);
                }
            }
            entry.metadata().map(|m| sum.saturating_add(m.len()))
        })
        .map_err(|_| "无法读取文件库容量".into())
}

fn store(root: &Path, bytes: &[u8]) -> Result<Asset, String> {
    let _guard = WRITES.lock().map_err(|_| "文件库正在恢复，请重试")?;
    if bytes.len() > LIMIT {
        return Err("单文件上限为 32 MB".into());
    }
    let id = format!("{:x}", Sha256::digest(bytes));
    let path = asset_path(root, &id)?;
    if !path.exists() || read(root, &id).is_err() {
        let total = library_bytes(root, None)?;
        if total + bytes.len() as u64 > LIBRARY_QUOTA {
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
fn read_with_audio_support(root: &Path, id: &str) -> Result<Vec<u8>, String> {
    let file = fs::File::open(asset_path(root, id)?).map_err(|_| "原文件不存在，请重新添加附件")?;
    let mut bytes = Vec::new();
    file.take(JOURNAL_AUDIO_LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "原文件读取失败")?;
    if bytes.len() > JOURNAL_AUDIO_LIMIT {
        return Err("原文件校验失败".into());
    }
    if bytes.len() > LIMIT && !is_valid_wav(&bytes) {
        return Err("原文件校验失败".into());
    }
    if format!("{:x}", Sha256::digest(&bytes)) != id {
        return Err("原文件校验失败".into());
    }
    Ok(bytes)
}

fn begin_journal_audio_upload(uploads: &AudioUploads, root: &Path) -> Result<String, String> {
    let mut map = uploads.0.lock().map_err(|_| "录音缓存正在恢复，请重试")?;
    let now = Instant::now();
    map.retain(|_, entry| now.duration_since(entry.last_touched) < PENDING_UPLOAD_TTL);
    if map.len() >= MAX_PENDING_AUDIO_UPLOADS {
        return Err("进行中的录音保存过多，请稍后重试".into());
    }
    let upload_id = uuid::Uuid::new_v4().to_string();
    let temp_path = root.join(format!(".tmp-audio-{upload_id}.part"));
    fs::File::create(&temp_path).map_err(|_| "无法创建临时录音文件，请检查磁盘空间")?;
    map.insert(
        upload_id.clone(),
        PendingAudioUpload {
            temp_path,
            bytes: 0,
            header: Vec::with_capacity(44),
            hasher: Sha256::new(),
            last_touched: now,
        },
    );
    Ok(upload_id)
}

fn append_journal_audio_upload(
    uploads: &AudioUploads,
    upload_id: &str,
    chunk: &[u8],
) -> Result<usize, String> {
    if chunk.len() > JOURNAL_AUDIO_CHUNK_LIMIT {
        return Err("单次音频分块超过 4 MB 上限".into());
    }
    let mut map = uploads.0.lock().map_err(|_| "录音缓存正在恢复，请重试")?;
    let now = Instant::now();
    map.retain(|_, entry| now.duration_since(entry.last_touched) < PENDING_UPLOAD_TTL);
    let Some(pending) = map.get_mut(upload_id) else {
        return Err("录音写入会话已失效，请重试保存".into());
    };
    let next_total = pending.bytes.saturating_add(chunk.len());
    if next_total > JOURNAL_AUDIO_LIMIT {
        map.remove(upload_id);
        return Err("单条录音超过 64 MB（最长 30 分钟）上限，请分段录制".into());
    }
    let mut file = fs::OpenOptions::new()
        .append(true)
        .open(&pending.temp_path)
        .map_err(|_| "写入临时录音文件失败，请检查磁盘空间")?;
    if file.write_all(chunk).is_err() {
        map.remove(upload_id);
        return Err("写入录音数据失败，可能磁盘空间不足".into());
    }
    if pending.header.len() < 44 {
        let need = (44 - pending.header.len()).min(chunk.len());
        pending.header.extend_from_slice(&chunk[..need]);
    }
    pending.hasher.update(chunk);
    pending.bytes = next_total;
    pending.last_touched = now;
    Ok(next_total)
}

fn finish_journal_audio_upload_with_quota(
    uploads: &AudioUploads,
    root: &Path,
    upload_id: &str,
    quota: u64,
) -> Result<Asset, String> {
    let pending = {
        let mut map = uploads.0.lock().map_err(|_| "录音缓存正在恢复，请重试")?;
        map.remove(upload_id)
            .ok_or_else(|| "录音写入会话已失效，请重试保存".to_string())?
    };
    if pending.bytes == 0 || !is_valid_wav(&pending.header) {
        return Err("录音文件不是有效的 PCM WAV 格式，未落盘".into());
    }
    if pending.bytes > JOURNAL_AUDIO_LIMIT {
        return Err("单条录音超过 64 MB（最长 30 分钟）上限，请分段录制".into());
    }
    let id = format!("{:x}", pending.hasher.clone().finalize());
    let dest = asset_path(root, &id)?;
    let _guard = WRITES.lock().map_err(|_| "文件库正在恢复，请重试")?;
    if !dest.exists() || read_with_audio_support(root, &id).is_err() {
        let total = library_bytes(root, Some(&pending.temp_path))?;
        if total + pending.bytes as u64 > quota {
            return Err("本地 Work 文件库已达 1 GB，请先备份并整理文件库".into());
        }
        if let Ok(file) = fs::OpenOptions::new().write(true).open(&pending.temp_path) {
            let _ = file.sync_all();
        }
        if fs::rename(&pending.temp_path, &dest).is_err() {
            // 先拷贝到同目录临时文件再原子替换，避免拷贝中断把损坏半成品留在目标路径。
            let stage = root.join(format!(".commit-{}.tmp", uuid::Uuid::new_v4()));
            let copy_res = (|| -> std::io::Result<()> {
                let mut src = fs::File::open(&pending.temp_path)?;
                let mut dst = fs::File::create(&stage)?;
                std::io::copy(&mut src, &mut dst)?;
                dst.sync_all()?;
                drop(dst);
                fs::rename(&stage, &dest)?;
                Ok(())
            })();
            if copy_res.is_err() {
                let _ = fs::remove_file(&stage);
                return Err("落盘录音文件失败，请检查磁盘空间".into());
            }
        }
    }
    Ok(Asset {
        id,
        bytes: pending.bytes,
    })
}

fn abort_journal_audio_upload(uploads: &AudioUploads, upload_id: &str) -> Result<(), String> {
    let mut map = uploads.0.lock().map_err(|_| "录音缓存正在恢复，请重试")?;
    map.remove(upload_id);
    Ok(())
}

#[tauri::command]
pub async fn agent_journal_audio_begin(app: tauri::AppHandle) -> Result<String, String> {
    let root_dir = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let uploads = app.state::<AudioUploads>();
        begin_journal_audio_upload(&uploads, &root_dir)
    })
    .await
    .map_err(|_| "初始化录音写入失败")?
}

#[tauri::command]
pub async fn agent_journal_audio_append(
    app: tauri::AppHandle,
    upload_id: String,
    chunk: String,
) -> Result<usize, String> {
    if chunk.len() > JOURNAL_AUDIO_CHUNK_LIMIT.div_ceil(3) * 4 {
        return Err("单次音频分块超过 4 MB 上限".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(chunk)
            .map_err(|_| "音频分块编码无效")?;
        let uploads = app.state::<AudioUploads>();
        append_journal_audio_upload(&uploads, &upload_id, &decoded)
    })
    .await
    .map_err(|_| "写入录音分块失败")?
}

#[tauri::command]
pub async fn agent_journal_audio_finish(
    app: tauri::AppHandle,
    upload_id: String,
) -> Result<Asset, String> {
    let root_dir = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let uploads = app.state::<AudioUploads>();
        finish_journal_audio_upload_with_quota(&uploads, &root_dir, &upload_id, LIBRARY_QUOTA)
    })
    .await
    .map_err(|_| "完成录音落盘失败")?
}

#[tauri::command]
pub async fn agent_journal_audio_abort(
    app: tauri::AppHandle,
    upload_id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let uploads = app.state::<AudioUploads>();
        abort_journal_audio_upload(&uploads, &upload_id)
    })
    .await
    .map_err(|_| "中止录音写入失败")?
}

#[tauri::command]
pub async fn agent_journal_audio_export(
    window: tauri::Window,
    id: String,
    name: String,
) -> Result<serde_json::Value, String> {
    let clean_name = name.trim().to_string();
    if clean_name.is_empty()
        || clean_name.encode_utf16().count() > 240
        || clean_name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || clean_name.ends_with(['.', ' '])
    {
        return Err("无效文件名".into());
    }
    let app = window.app_handle().clone();
    let root_dir = root(&app)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || read_with_audio_support(&root_dir, &id))
        .await
        .map_err(|_| "音频读取中断")??;
    let dialog_app = app.clone();
    let file_name = if clean_name.to_ascii_lowercase().ends_with(".wav") {
        clean_name
    } else {
        format!("{clean_name}.wav")
    };
    let path = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title("导出录音笔记 WAV")
            .set_file_name(file_name)
            .blocking_save_file()
    })
    .await
    .map_err(|_| "导出对话框中断")?;
    let Some(path) = path else {
        return Ok(serde_json::json!({ "saved": false }));
    };
    let out_path = path.into_path().map_err(|_| "无效的导出路径")?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::files::atomic_write(&out_path, &bytes)?;
        Ok(serde_json::json!({
            "saved": true,
            "path": out_path.to_string_lossy().to_string()
        }))
    })
    .await
    .map_err(|_| "导出音频写入中断")?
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
        read_with_audio_support(&root, &id).map(|b| base64::engine::general_purpose::STANDARD.encode(b))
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
        let bytes = read_with_audio_support(&root, &id)?;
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

fn remove_blob(root: &Path, id: &str) -> Result<bool, String> {
    let path = asset_path(root, id)?;
    match fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("无法删除本地音频文件".into()),
    }
}

#[tauri::command]
pub async fn agent_file_delete(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || remove_blob(&root, &id))
        .await
        .map_err(|_| "文件删除中断")?
}

#[derive(serde::Serialize, serde::Deserialize, Default, Clone)]
struct OfflineAsrConfig {
    cli_path: String,
    model_path: String,
}

fn offline_asr_config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| "无法读取离线转写配置")?;
    fs::create_dir_all(&dir).map_err(|_| "无法保存离线转写配置")?;
    Ok(dir.join("offline_asr.json"))
}

fn read_offline_asr_config(path: &Path) -> OfflineAsrConfig {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<OfflineAsrConfig>(&raw).ok())
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn is_local_asr_path(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    path.is_absolute()
        && matches!(
            path.components().next(),
            Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_))
        )
}

#[cfg(not(target_os = "windows"))]
fn is_local_asr_path(path: &Path) -> bool {
    path.is_absolute()
}

fn canonical_regular_local_file(raw: &str, label: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err(format!("{label}路径无效"));
    }
    let path = Path::new(trimmed);
    if !is_local_asr_path(path) {
        return Err(format!("{label}必须是本机磁盘上的绝对路径（不允许网络路径）"));
    }
    let meta = fs::symlink_metadata(path).map_err(|_| format!("指定的{label}不存在"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(format!("{label}不能是符号链接或目录"));
    }
    #[cfg(target_os = "windows")]
    let canonical = dunce::canonicalize(path).map_err(|_| format!("无法解析{label}路径"))?;
    #[cfg(not(target_os = "windows"))]
    let canonical = fs::canonicalize(path).map_err(|_| format!("无法解析{label}路径"))?;
    if !is_local_asr_path(&canonical) {
        return Err(format!("{label}必须位于本机磁盘"));
    }
    let canon_meta = fs::symlink_metadata(&canonical).map_err(|_| format!("指定的{label}不可用"))?;
    if canon_meta.file_type().is_symlink() || !canon_meta.is_file() {
        return Err(format!("{label}不能是符号链接或非常规文件"));
    }
    Ok(canonical)
}

fn validate_asr_cli(raw: &str) -> Result<PathBuf, String> {
    let canonical = canonical_regular_local_file(raw, "本机转写程序")?;
    let name = canonical
        .file_name()
        .and_then(|v| v.to_str())
        .map(|v| v.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(
        name.as_str(),
        "whisper-cli.exe" | "whisper.exe" | "main.exe" | "whisper-cli" | "whisper"
    ) {
        return Err("仅允许选择 whisper-cli / whisper / main 可执行文件".into());
    }
    Ok(canonical)
}

fn validate_asr_model(raw: &str) -> Result<PathBuf, String> {
    let canonical = canonical_regular_local_file(raw, "离线模型文件")?;
    let ext = canonical
        .extension()
        .and_then(|v| v.to_str())
        .map(|v| v.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "bin" | "gguf") {
        return Err("离线模型文件仅支持 .bin 或 .gguf".into());
    }
    Ok(canonical)
}

fn valid_whisper_pair(cfg: &OfflineAsrConfig) -> bool {
    !cfg.cli_path.trim().is_empty()
        && !cfg.model_path.trim().is_empty()
        && validate_asr_cli(&cfg.cli_path).is_ok()
        && validate_asr_model(&cfg.model_path).is_ok()
}

fn is_valid_wav(bytes: &[u8]) -> bool {
    bytes.len() >= 44 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE"
}

#[cfg(windows)]
async fn probe_windows_sapi_recognizers() -> Vec<String> {
    let Some(sys_root) = std::env::var_os("SystemRoot") else {
        return Vec::new();
    };
    let exe = PathBuf::from(sys_root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let script = "try { Add-Type -AssemblyName System.Speech; [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | ForEach-Object { $_.Culture.Name } } catch {}";
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(0x08000000)
        .kill_on_drop(true);
    let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(8), cmd.output()).await else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(not(windows))]
async fn probe_windows_sapi_recognizers() -> Vec<String> {
    Vec::new()
}

#[cfg(windows)]
async fn run_windows_sapi_wav(wav_path: &Path, lang: &str) -> Result<serde_json::Value, String> {
    use std::process::Stdio;
    let sys_root = std::env::var_os("SystemRoot").ok_or("找不到 Windows 系统目录")?;
    let exe = PathBuf::from(sys_root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$WavPath = $env:WB_WAV_PATH
$PreferredLang = $env:WB_ASR_LANG
try {
  Add-Type -AssemblyName System.Speech
  $list = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  if (-not $list -or $list.Count -eq 0) {
    Write-Output (@{ ok = $false; status = 'unavailable'; reason = '本机未安装 Windows 离线语音识别语言包，未自动上传或切换付费服务。' } | ConvertTo-Json -Compress)
    exit 0
  }
  $picked = $list | Where-Object { $_.Culture.Name -ieq $PreferredLang } | Select-Object -First 1
  if (-not $picked) { $picked = $list | Where-Object { $_.Culture.Name -like 'zh*' } | Select-Object -First 1 }
  if (-not $picked) { $picked = $list | Select-Object -First 1 }
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($picked)
  try {
    $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $engine.SetInputToWaveFile($WavPath)
    $parts = New-Object System.Collections.Generic.List[string]
    while ($true) {
      $res = $engine.Recognize()
      if ($null -eq $res) { break }
      if (-not [string]::IsNullOrWhiteSpace($res.Text)) { [void]$parts.Add($res.Text.Trim()) }
    }
    $text = ($parts -join ' ').Trim()
    Write-Output (@{ ok = $true; engine = 'windows_sapi'; recognizer = $picked.Culture.Name; text = $text } | ConvertTo-Json -Compress)
  } finally {
    $engine.Dispose()
  }
} catch {
  Write-Output (@{ ok = $false; status = 'failed'; reason = ('本机离线转写失败：' + $_.Exception.Message) } | ConvertTo-Json -Compress)
}
"#;
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
        .env("WB_WAV_PATH", wav_path)
        .env("WB_ASR_LANG", lang)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let out = tokio::time::timeout(Duration::from_secs(120), cmd.output())
        .await
        .map_err(|_| "本机离线转写超时，原音频已保留")?
        .map_err(|_| "无法启动本机离线转写")?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let last_json = stdout
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or("本机离线转写未返回有效结果")?;
    serde_json::from_str(last_json).map_err(|_| "本机离线转写返回格式无效".into())
}

async fn run_whisper_cli_wav(
    cfg: &OfflineAsrConfig,
    wav_path: &Path,
    lang: &str,
) -> Result<serde_json::Value, String> {
    let cli = validate_asr_cli(&cfg.cli_path)?;
    let model = validate_asr_model(&cfg.model_path)?;
    let short_lang = if lang.to_ascii_lowercase().starts_with("en") {
        "en"
    } else {
        "zh"
    };
    let mut cmd = tokio::process::Command::new(&cli);
    cmd.args([
        "-m",
        model.to_string_lossy().as_ref(),
        "-f",
        wav_path.to_string_lossy().as_ref(),
        "-l",
        short_lang,
        "-nt",
    ])
    .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let out = tokio::time::timeout(Duration::from_secs(180), cmd.output())
        .await
        .map_err(|_| "本机 Whisper 离线转写超时，原音频已保留")?
        .map_err(|_| "无法启动所配置的本机 Whisper 程序")?;
    if !out.status.success() {
        return Ok(serde_json::json!({
            "ok": false,
            "status": "failed",
            "reason": "本机 Whisper 离线转写执行失败，请检查模型文件与音频格式，未自动上传或切换付费服务。"
        }));
    }
    let text = String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    Ok(serde_json::json!({
        "ok": true,
        "engine": "whisper",
        "text": text
    }))
}

#[tauri::command]
pub async fn offline_asr_config(
    window: tauri::Window,
    app: tauri::AppHandle,
    cli_path: Option<String>,
    model_path: Option<String>,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("只能从主窗口配置离线转写".into());
    }
    let path = offline_asr_config_path(&app)?;
    if let (Some(cli), Some(model)) = (cli_path, model_path) {
        let cli_trimmed = cli.trim();
        let model_trimmed = model.trim();
        let cli_norm = if cli_trimmed.is_empty() {
            String::new()
        } else {
            validate_asr_cli(cli_trimmed)?
                .into_os_string()
                .into_string()
                .map_err(|_| "转写程序路径格式无效")?
        };
        let model_norm = if model_trimmed.is_empty() {
            String::new()
        } else {
            validate_asr_model(model_trimmed)?
                .into_os_string()
                .into_string()
                .map_err(|_| "离线模型路径格式无效")?
        };
        let cfg = OfflineAsrConfig {
            cli_path: cli_norm,
            model_path: model_norm,
        };
        let json = serde_json::to_string_pretty(&cfg).map_err(|_| "配置序列化失败")?;
        crate::files::atomic_write(&path, json.as_bytes())?;
    }
    let cfg = read_offline_asr_config(&path);
    Ok(serde_json::json!({
        "cliPath": cfg.cli_path,
        "modelPath": cfg.model_path,
        "whisperReady": valid_whisper_pair(&cfg)
    }))
}

#[tauri::command]
pub async fn pick_offline_asr_file(
    webview: tauri::Webview,
    kind: String,
) -> Result<Option<String>, String> {
    if webview.label() != "main" {
        return Err("只能从主窗口选择离线转写文件".into());
    }
    if !matches!(kind.as_str(), "cli" | "model") {
        return Err("不支持的文件选择类型".into());
    }
    let mut picker = webview
        .app_handle()
        .dialog()
        .file()
        .set_parent(&webview.window());
    picker = if kind == "cli" {
        let p = picker.set_title("选择本机 Whisper 程序");
        #[cfg(windows)]
        {
            p.add_filter("可执行文件", &["exe"])
        }
        #[cfg(not(windows))]
        {
            p
        }
    } else {
        picker
            .set_title("选择本地 GGML 模型")
            .add_filter("Whisper 模型", &["bin", "gguf"])
    };
    let selected = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_file())
        .await
        .map_err(|_| "文件选择器无法打开")?;
    selected
        .map(|file| {
            let path = file.into_path().map_err(|_| "无法读取所选文件")?;
            let raw = path
                .into_os_string()
                .into_string()
                .map_err(|_| "文件路径格式无效".to_string())?;
            let validated = if kind == "cli" {
                validate_asr_cli(&raw)?
            } else {
                validate_asr_model(&raw)?
            };
            validated
                .into_os_string()
                .into_string()
                .map_err(|_| "文件路径格式无效".into())
        })
        .transpose()
}

#[tauri::command]
pub async fn offline_transcribe_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let cfg = read_offline_asr_config(&offline_asr_config_path(&app)?);
    let whisper_ready = valid_whisper_pair(&cfg);
    let recognizers = probe_windows_sapi_recognizers().await;
    let engine = if whisper_ready {
        "whisper"
    } else if !recognizers.is_empty() {
        "windows_sapi"
    } else {
        "none"
    };
    let available = engine != "none";
    let detail = match engine {
        "whisper" => "已就绪：本机离线 Whisper 模型（不联网、不上传）".to_owned(),
        "windows_sapi" => format!(
            "已就绪：Windows 本机离线语音识别（{}，不联网、不上传）",
            recognizers.join(" / ")
        ),
        _ => "未检测到可用的本机离线转写模型或系统离线语音包，不会自动上传或切换付费服务。".to_owned(),
    };
    Ok(serde_json::json!({
        "available": available,
        "engine": engine,
        "recognizers": recognizers,
        "whisperReady": whisper_ready,
        "cliPath": cfg.cli_path,
        "modelPath": cfg.model_path,
        "detail": detail
    }))
}

#[tauri::command]
pub async fn offline_transcribe_audio(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: String,
    id: String,
    language: Option<String>,
) -> Result<serde_json::Value, String> {
    let app = window.app_handle().clone();
    requests
        .run(window.label(), Some(request_id), async move {
            let root_dir = root(&app)?;
            let bytes = tauri::async_runtime::spawn_blocking(move || read_with_audio_support(&root_dir, &id))
                .await
                .map_err(|_| "音频读取中断")??;
            if !is_valid_wav(&bytes) {
                return Ok(serde_json::json!({
                    "ok": false,
                    "status": "failed",
                    "reason": "音频文件不是有效的 PCM WAV 格式，无法离线转写。"
                }));
            }
            let cfg = read_offline_asr_config(&offline_asr_config_path(&app)?);
            let temp = tempfile::Builder::new()
                .prefix("hourchord-asr-")
                .suffix(".wav")
                .tempfile()
                .map_err(|_| "无法创建临时转写文件，请检查磁盘空间")?;
            fs::write(temp.path(), &bytes).map_err(|_| "写入临时转写文件失败，请检查磁盘空间")?;
            let lang = language.unwrap_or_else(|| "zh-CN".into());
            if valid_whisper_pair(&cfg) {
                return run_whisper_cli_wav(&cfg, temp.path(), &lang).await;
            }
            #[cfg(windows)]
            {
                run_windows_sapi_wav(temp.path(), &lang).await
            }
            #[cfg(not(windows))]
            {
                Ok(serde_json::json!({
                    "ok": false,
                    "status": "unavailable",
                    "reason": "未配置本机离线转写模型，未自动上传或切换付费服务。"
                }))
            }
        })
        .await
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
        assert!(remove_blob(&dir, "../escape").is_err());
        assert!(remove_blob(&dir, &a.id).unwrap());
        assert!(!remove_blob(&dir, &a.id).unwrap());
        assert!(read(&dir, &a.id).is_err());
        assert!(!is_valid_wav(b"not-a-wav"));
        let mut fake_wav = vec![0u8; 44];
        fake_wav[0..4].copy_from_slice(b"RIFF");
        fake_wav[8..12].copy_from_slice(b"WAVE");
        assert!(is_valid_wav(&fake_wav));
        fs::remove_dir_all(dir).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn windows_sapi_wav_accepts_spaced_unicode_path_without_shell_injection() {
        let dir = std::env::temp_dir().join(format!("wb sapi 测试 'path' {}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let wav_path = dir.join("静音 样本.wav");
        // 0.25s 16kHz 16-bit mono PCM silence WAV
        let samples = 4000u32;
        let data_bytes = samples * 2;
        let mut wav = Vec::with_capacity(44 + data_bytes as usize);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_bytes).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&1u16.to_le_bytes()); // mono
        wav.extend_from_slice(&16000u32.to_le_bytes()); // sample rate
        wav.extend_from_slice(&32000u32.to_le_bytes()); // byte rate
        wav.extend_from_slice(&2u16.to_le_bytes()); // block align
        wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_bytes.to_le_bytes());
        wav.resize(44 + data_bytes as usize, 0);
        fs::write(&wav_path, &wav).unwrap();

        let res = tauri::async_runtime::block_on(run_windows_sapi_wav(&wav_path, "zh-CN")).unwrap();
        assert!(res.get("ok").is_some(), "expected structured JSON result, got: {res}");
        // Must either succeed (when SAPI language packs exist) or report unavailable, never fail with PS syntax error.
        let ok = res["ok"].as_bool().unwrap_or(false);
        assert!(
            ok || res["status"].as_str() == Some("unavailable"),
            "unexpected Windows SAPI error: {res}"
        );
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

    fn make_pcm_wav_header(data_bytes: u32) -> Vec<u8> {
        let mut wav = Vec::with_capacity(44);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36u32.saturating_add(data_bytes)).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&1u16.to_le_bytes()); // mono
        wav.extend_from_slice(&16000u32.to_le_bytes()); // 16kHz
        wav.extend_from_slice(&32000u32.to_le_bytes()); // byte rate
        wav.extend_from_slice(&2u16.to_le_bytes()); // block align
        wav.extend_from_slice(&16u16.to_le_bytes()); // 16-bit
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_bytes.to_le_bytes());
        wav
    }

    #[test]
    fn journal_audio_stream_supports_17m29s_and_30m_within_64mb_and_enforces_limits() {
        let dir = std::env::temp_dir().join(format!("wb-journal-audio-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let uploads = AudioUploads::default();

        // 1. 17 分 29 秒（33,568,044 B > 32 MiB）与 30 分 00 秒（57,600,044 B < 64 MiB）均可通过流式分块落盘并校验读回
        for total_seconds in [17 * 60 + 28, 17 * 60 + 29, 30 * 60] {
            let data_bytes = (total_seconds as u32) * 32_000;
            let expected_total = 44 + data_bytes as usize;
            let upload_id = begin_journal_audio_upload(&uploads, &dir).unwrap();
            let header = make_pcm_wav_header(data_bytes);
            append_journal_audio_upload(&uploads, &upload_id, &header).unwrap();
            let zero_chunk = vec![0u8; 2 * 1024 * 1024];
            let mut remaining = data_bytes as usize;
            while remaining > 0 {
                let step = remaining.min(zero_chunk.len());
                append_journal_audio_upload(&uploads, &upload_id, &zero_chunk[..step]).unwrap();
                remaining -= step;
            }
            let asset =
                finish_journal_audio_upload_with_quota(&uploads, &dir, &upload_id, LIBRARY_QUOTA)
                    .unwrap();
            assert_eq!(asset.bytes, expected_total);
            let loaded = read_with_audio_support(&dir, &asset.id).unwrap();
            assert_eq!(loaded.len(), expected_total);
            assert!(remove_blob(&dir, &asset.id).unwrap());
        }

        // 2. 普通 Work 文件仍严守 32 MiB 上限
        let oversized_plain = vec![b'x'; LIMIT + 1];
        assert!(store(&dir, &oversized_plain).is_err());

        // 3. 超过 64 MiB 的流式音频被拦截并清理临时 .part 文件
        let over_id = begin_journal_audio_upload(&uploads, &dir).unwrap();
        append_journal_audio_upload(&uploads, &over_id, &make_pcm_wav_header(65 * 1024 * 1024))
            .unwrap();
        let big_chunk = vec![0u8; 4 * 1024 * 1024];
        let mut rejected = false;
        for _ in 0..17 {
            if append_journal_audio_upload(&uploads, &over_id, &big_chunk).is_err() {
                rejected = true;
                break;
            }
        }
        assert!(rejected);

        // 4. 文件库配额满（模拟磁盘/配额不足）拒绝落盘且清理临时文件
        let full_id = begin_journal_audio_upload(&uploads, &dir).unwrap();
        append_journal_audio_upload(&uploads, &full_id, &make_pcm_wav_header(1000)).unwrap();
        append_journal_audio_upload(&uploads, &full_id, &vec![0u8; 1000]).unwrap();
        let err = finish_journal_audio_upload_with_quota(&uploads, &dir, &full_id, 500)
            .err()
            .unwrap();
        assert!(err.contains("1 GB"));

        // 5. 非 WAV 数据被拒绝且不留残留临时文件
        let bad_id = begin_journal_audio_upload(&uploads, &dir).unwrap();
        append_journal_audio_upload(&uploads, &bad_id, b"not-a-valid-wav-payload-at-all-0123456789012345")
            .unwrap();
        assert!(finish_journal_audio_upload_with_quota(&uploads, &dir, &bad_id, LIBRARY_QUOTA).is_err());

        // 6. 中途 abort 清理临时文件，目录内无残留 .tmp-audio-*
        let abort_id = begin_journal_audio_upload(&uploads, &dir).unwrap();
        append_journal_audio_upload(&uploads, &abort_id, &make_pcm_wav_header(100)).unwrap();
        abort_journal_audio_upload(&uploads, &abort_id).unwrap();
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert!(leftovers.is_empty(), "expected no leftover temp files, got: {leftovers:?}");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn pending_audio_upload_drop_cleans_part_file_and_asr_validators_block_unc_and_unknown_cli() {
        let dir = std::env::temp_dir().join(format!("wb-asr-val-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let part = dir.join(".tmp-audio-drop.part");
        fs::write(&part, b"partial").unwrap();
        {
            let _pending = PendingAudioUpload {
                temp_path: part.clone(),
                bytes: 7,
                header: Vec::new(),
                hasher: Sha256::new(),
                last_touched: Instant::now(),
            };
        }
        assert!(!part.exists(), "dropping PendingAudioUpload must delete temp .part file");

        let ok_cli = dir.join("whisper-cli.exe");
        let bad_cli = dir.join("powershell.exe");
        let ok_model = dir.join("ggml-small.bin");
        let bad_model = dir.join("payload.exe");
        fs::write(&ok_cli, b"cli").unwrap();
        fs::write(&bad_cli, b"bad").unwrap();
        fs::write(&ok_model, b"bin").unwrap();
        fs::write(&bad_model, b"bad").unwrap();

        assert!(validate_asr_cli(&ok_cli.to_string_lossy()).is_ok());
        assert!(validate_asr_cli(&bad_cli.to_string_lossy()).is_err());
        assert!(validate_asr_model(&ok_model.to_string_lossy()).is_ok());
        assert!(validate_asr_model(&bad_model.to_string_lossy()).is_err());
        #[cfg(target_os = "windows")]
        {
            assert!(validate_asr_cli(r"\\attacker\share\whisper-cli.exe").is_err());
            assert!(validate_asr_model(r"\\attacker\share\ggml-small.bin").is_err());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn windows_powershell_utf8_json_preserves_chinese_text() {
        let sys_root = std::env::var_os("SystemRoot").unwrap();
        let exe = PathBuf::from(sys_root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let script = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output (@{ ok = $true; text = '中文离线转写测试' } | ConvertTo-Json -Compress)";
        let out = std::process::Command::new(exe)
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
            .unwrap();
        assert!(out.status.success());
        let parsed: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(parsed["ok"], true);
        assert_eq!(parsed["text"], "中文离线转写测试");
    }
}

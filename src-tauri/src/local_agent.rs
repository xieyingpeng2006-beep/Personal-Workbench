use crate::local_gpu::{self, GpuDevice};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex as SyncMutex},
    time::Duration,
};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::{watch, Mutex, RwLock},
};

#[derive(Clone, Copy)]
struct LocalModelSpec {
    id: &'static str,
    name: &'static str,
    size: u64,
    file: &'static str,
    sha256: &'static str,
    url: &'static str,
    domestic_url: &'static str,
}

const DEFAULT_MODEL_ID: &str = "qwen3.5-2b-local";
const LOCAL_MODELS: &[LocalModelSpec] = &[
    LocalModelSpec {
        id: "qwen3.5-0.8b-local",
        name: "Qwen3.5-0.8B",
        size: 532_517_120,
        file: "Qwen3.5-0.8B-Q4_K_M.gguf",
        sha256: "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517",
        domestic_url: "https://modelscope.cn/models/unsloth/Qwen3.5-0.8B-GGUF/resolve/88467eb7c8e3b6e7894c794f373050d4dbc6ae8a/Qwen3.5-0.8B-Q4_K_M.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF/resolve/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0/Qwen3.5-0.8B-Q4_K_M.gguf?download=true",
    },
    LocalModelSpec {
        id: DEFAULT_MODEL_ID,
        name: "Qwen3.5-2B",
        size: 1_280_835_840,
        file: "Qwen3.5-2B-Q4_K_M.gguf",
        sha256: "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
        domestic_url: "https://modelscope.cn/models/unsloth/Qwen3.5-2B-GGUF/resolve/90057e31161eb95cc0bc1413c4f53b44de9b49c8/Qwen3.5-2B-Q4_K_M.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/802854bfd388ed92748de119df31327962811548/Qwen3.5-2B-Q4_K_M.gguf?download=true",
    },
    LocalModelSpec {
        id: "qwen3.5-4b-local",
        name: "Qwen3.5-4B",
        size: 2_740_937_888,
        file: "Qwen3.5-4B-Q4_K_M.gguf",
        sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
        domestic_url: "https://modelscope.cn/models/unsloth/Qwen3.5-4B-GGUF/resolve/167b4afc359863325cb4164418c715421b4e9118/Qwen3.5-4B-Q4_K_M.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf?download=true",
    },
    LocalModelSpec {
        id: "qwen3.5-9b-local",
        name: "Qwen3.5-9B",
        size: 5_680_522_464,
        file: "Qwen3.5-9B-Q4_K_M.gguf",
        sha256: "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8",
        domestic_url: "https://modelscope.cn/models/unsloth/Qwen3.5-9B-GGUF/resolve/ae90f0d1c1be2b9250b0ef68265615f6fe3c777b/Qwen3.5-9B-Q4_K_M.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf?download=true",
    },
];

fn registered_model(id: Option<&str>) -> Result<LocalModelSpec, String> {
    let id = id.unwrap_or(DEFAULT_MODEL_ID);
    LOCAL_MODELS
        .iter()
        .copied()
        .find(|model| model.id == id)
        .ok_or_else(|| "本地型号未登记，请在设置中重新选择".into())
}

#[derive(Serialize)]
pub struct LocalModel {
    id: String,
    name: String,
    size: u64,
    custom: bool,
    #[serde(skip)]
    file: String,
}

impl From<LocalModelSpec> for LocalModel {
    fn from(spec: LocalModelSpec) -> Self {
        Self {
            id: spec.id.into(),
            name: spec.name.into(),
            size: spec.size,
            custom: false,
            file: spec.file.into(),
        }
    }
}

fn custom_models(dir: &Path) -> Result<Vec<LocalModel>, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("无法读取模型目录：{error}")),
    };
    let mut models = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let Ok(file) = entry.file_name().into_string() else {
            continue;
        };
        let Some(stem) = file
            .strip_prefix("custom-")
            .and_then(|value| value.strip_suffix(".gguf"))
        else {
            continue;
        };
        let Some((uuid, name)) = stem.split_once('_') else {
            continue;
        };
        if uuid::Uuid::parse_str(uuid).is_err() || name.is_empty() {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.to_string()),
        };
        if metadata.is_file() && metadata.len() >= 24 {
            models.push(LocalModel {
                id: format!("custom-{uuid}"),
                name: name.into(),
                size: metadata.len(),
                custom: true,
                file,
            });
        }
    }
    models.sort_unstable_by(|left, right| left.name.cmp(&right.name).then(left.id.cmp(&right.id)));
    Ok(models)
}

fn find_model(dir: &Path, id: Option<&str>) -> Result<LocalModel, String> {
    if let Ok(model) = registered_model(id) {
        return Ok(model.into());
    }
    if let Some(id) = id.filter(|id| id.starts_with("custom-")) {
        if let Some(model) = custom_models(dir)?.into_iter().find(|model| model.id == id) {
            return Ok(model);
        }
    }
    Err("本地型号未登记，请在设置中重新选择".into())
}

#[tauri::command]
pub fn local_model_catalog(app: tauri::AppHandle) -> Result<Vec<LocalModel>, String> {
    let mut models: Vec<_> = LOCAL_MODELS.iter().copied().map(LocalModel::from).collect();
    models.extend(custom_models(&model_dir(&app)?)?);
    Ok(models)
}

#[derive(Default)]
pub struct LocalAgent {
    directory: RwLock<()>,
    models: SyncMutex<HashMap<String, Arc<ModelActivity>>>,
    custom_import: Mutex<()>,
    inference: Mutex<Option<String>>,
    server: Mutex<Option<Server>>,
    child_slot: crate::managed_child::ChildSlot,
    gpu: Mutex<Option<Result<Option<GpuDevice>, String>>>,
}

enum Operation {
    Download(watch::Sender<bool>),
    Files,
}

#[derive(Default)]
struct ModelActivity {
    operation: SyncMutex<Option<Operation>>,
    in_use: Mutex<()>,
}

struct OperationGuard<'a>(&'a ModelActivity);

impl Drop for OperationGuard<'_> {
    fn drop(&mut self) {
        *self.0.operation.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

impl ModelActivity {
    fn begin(&self, operation: Operation) -> Result<OperationGuard<'_>, String> {
        let mut active = self.operation.lock().unwrap_or_else(|e| e.into_inner());
        if active.is_some() {
            return Err("该模型已有文件操作在进行".into());
        }
        *active = Some(operation);
        Ok(OperationGuard(self))
    }

    fn pause(&self) {
        if let Some(Operation::Download(pause)) =
            &*self.operation.lock().unwrap_or_else(|e| e.into_inner())
        {
            pause.send_replace(true);
        }
    }
}

struct Server {
    process: crate::managed_child::ManagedChild,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
    port: u16,
    key: String,
    context: usize,
    model: String,
    compute: ComputeMode,
    gpu_device: Option<GpuDevice>,
    cpu_fallback: bool,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ComputeMode {
    #[default]
    Auto,
    Cpu,
    Gpu,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalGpuStatus {
    preferred_gpu: Option<String>,
    active_gpu: Option<String>,
    active_cpu: bool,
    cpu_fallback: bool,
    detection_error: bool,
}

#[tauri::command]
pub async fn local_gpu_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, LocalAgent>,
) -> Result<LocalGpuStatus, String> {
    let detected = if let Some(bin) = runtime(&app) {
        state.detect_gpu(&bin).await
    } else {
        Ok(None)
    };
    let server = state.server.try_lock().ok();
    let server = server.as_deref().and_then(Option::as_ref);
    let detection_error = detected.is_err();
    Ok(LocalGpuStatus {
        preferred_gpu: detected.ok().flatten().map(|device| device.name),
        active_gpu: server
            .and_then(|server| server.gpu_device.as_ref().map(|device| device.name.clone())),
        active_cpu: server.is_some_and(|server| server.gpu_device.is_none()),
        cpu_fallback: server.is_some_and(|server| server.cpu_fallback),
        detection_error,
    })
}

#[derive(Serialize)]
pub struct ModelStatus {
    path: String,
    ready: bool,
    busy: bool,
    downloading: bool,
    has_files: bool,
    runtime: bool,
    received: u64,
    size: u64,
    free: Option<u64>,
}

fn preference(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    Ok(data.join("local-model-directory.txt"))
}

fn model_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    match std::fs::read(preference(app)?) {
        Ok(bytes) => {
            let (chunks, tail) = bytes.as_chunks::<2>();
            let units = chunks
                .iter()
                .copied()
                .map(u16::from_le_bytes)
                .collect::<Vec<_>>();
            let path = String::from_utf16(&units)
                .map(PathBuf::from)
                .map_err(|_| "模型目录设置已损坏")?;
            if tail.is_empty()
                && path.is_absolute()
                && path.file_name().is_some_and(|name| name == "models")
            {
                return Ok(path);
            }
            return Err("模型目录设置无效".into());
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("读取模型目录设置失败：{error}")),
    }
    #[cfg(windows)]
    {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        Ok(exe.parent().ok_or("无法定位时弦安装目录")?.join("models"))
    }
    #[cfg(not(windows))]
    app.path().app_local_data_dir().map(|path| path.join("models")).map_err(|e| e.to_string())
}

fn runtime(app: &tauri::AppHandle) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        let packaged = std::env::current_exe().ok().filter(|path| {
            path.parent().is_some_and(|parent| parent.ends_with("Contents/MacOS"))
        }).map(|path| path.with_file_name("llama-server"));
        let development = cfg!(debug_assertions)
            .then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("local-runtime/macos/llama-server"));
        return packaged.or(development).filter(|path| path.is_file());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let candidates = [
            app.path().resource_dir().ok(),
            cfg!(debug_assertions).then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR"))),
        ];
        candidates
            .into_iter()
            .flatten()
            .map(|p| p.join("local-runtime/llama-server.exe"))
            .find(|p| p.is_file())
    }
}

fn partial(dir: &Path, model: LocalModelSpec) -> PathBuf {
    dir.join(format!("{}.part", model.file))
}

fn file_size(path: &Path) -> u64 {
    std::fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.is_file())
        .map_or(0, |m| m.len())
}

fn downloaded_file(dir: &Path, model: &LocalModel) -> Result<PathBuf, String> {
    let path = dir.join(&model.file);
    if file_size(&path) != model.size {
        return Err("请先下载或导入本地模型".into());
    }
    Ok(path)
}

#[cfg(windows)]
fn free_space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    let directory = path.ancestors().find(|path| path.is_dir())?;
    let wide = directory
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let mut free = 0;
    unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

#[cfg(target_os = "macos")]
fn free_space(path: &Path) -> Option<u64> {
    use std::{ffi::CString, mem::MaybeUninit, os::unix::ffi::OsStrExt};
    let directory = path.ancestors().find(|path| path.is_dir())?;
    let directory = CString::new(directory.as_os_str().as_bytes()).ok()?;
    let mut info = MaybeUninit::<libc::statfs>::uninit();
    // statfs initializes the output on success.
    if unsafe { libc::statfs(directory.as_ptr(), info.as_mut_ptr()) } != 0 {
        return None;
    }
    let info = unsafe { info.assume_init() };
    info.f_bavail.checked_mul(u64::from(info.f_bsize))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn free_space(_path: &Path) -> Option<u64> {
    None
}

#[tauri::command]
pub fn local_model_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, LocalAgent>,
    model_id: Option<String>,
) -> Result<ModelStatus, String> {
    let dir = model_dir(&app)?;
    let model = find_model(&dir, model_id.as_deref())?;
    let file = dir.join(&model.file);
    let part = dir.join(format!("{}.part", model.file));
    let ready = file_size(&file) == model.size;
    let activity = state.activity(&model.id);
    let active = activity.operation.lock().unwrap_or_else(|e| e.into_inner());
    let busy = active.is_some();
    let downloading = matches!(*active, Some(Operation::Download(_)));
    drop(active);
    Ok(ModelStatus {
        path: dir.to_string_lossy().into_owned(),
        ready,
        busy,
        downloading,
        has_files: file.exists() || part.exists(),
        runtime: runtime(&app).is_some(),
        received: if ready { model.size } else { file_size(&part) },
        size: model.size,
        free: free_space(&dir),
    })
}

#[tauri::command]
pub async fn local_model_choose_directory(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, LocalAgent>,
) -> Result<(), String> {
    let _directory = state
        .directory
        .try_write()
        .map_err(|_| "请先暂停模型下载或等待文件操作完成")?;
    let _inference = state.inference.try_lock().map_err(|_| "请先停止模型回复")?;
    let old = model_dir(&app)?;
    if LOCAL_MODELS
        .iter()
        .any(|&model| old.join(model.file).exists() || partial(&old, model).exists())
        || !custom_models(&old)?.is_empty()
    {
        return Err("请先在模型管理中卸载现有模型或清理下载，再更改目录".into());
    }
    let picker = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("选择模型目录的上一级文件夹");
    if let Some(selected) =
        tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_folder())
            .await
            .map_err(|e| e.to_string())?
    {
        let dir = selected
            .into_path()
            .map_err(|e| e.to_string())?
            .join("models");
        fs::create_dir_all(&dir)
            .await
            .map_err(|e| format!("无法写入模型目录：{e}"))?;
        tempfile::tempfile_in(&dir).map_err(|e| format!("无法写入模型目录：{e}"))?;
        let path = dunce::simplified(&dir)
            .to_string_lossy()
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>();
        crate::files::atomic_write(&preference(&app)?, &path)?;
    }
    Ok(())
}

async fn verified(path: &Path, model: LocalModelSpec) -> Result<bool, String> {
    if file_size(path) != model.size {
        return Ok(false);
    }
    let mut file = fs::File::open(path).await.map_err(|e| e.to_string())?;
    let mut buffer = vec![0; 1024 * 1024];
    let mut sha = Sha256::new();
    loop {
        let n = file.read(&mut buffer).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        sha.update(&buffer[..n]);
    }
    Ok(format!("{:x}", sha.finalize()) == model.sha256)
}

async fn activate(dir: &Path, staging: &Path, model: LocalModelSpec) -> Result<(), String> {
    if !verified(staging, model).await? {
        fs::remove_file(staging).await.map_err(|e| e.to_string())?;
        return Err("模型文件校验失败，请重新下载或导入官方指定版本".into());
    }
    fs::rename(staging, dir.join(model.file))
        .await
        .map_err(|e| format!("无法启用模型：{e}"))
}

#[tauri::command]
pub async fn local_model_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, LocalAgent>,
    model_id: Option<String>,
) -> Result<(), String> {
    let model = registered_model(model_id.as_deref())?;
    let size = model.size;
    let _directory = state.directory.try_read().map_err(|_| "正在更改模型目录")?;
    let activity = state.activity(model.id);
    let (cancel, mut pause) = watch::channel(false);
    let _operation = activity.begin(Operation::Download(cancel))?;
    let dir = model_dir(&app)?;
    if verified(&dir.join(model.file), model).await? {
        return Ok(());
    }
    fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("无法写入模型目录，请更改位置：{e}"))?;
    let part = partial(&dir, model);
    let offset = file_size(&part);
    if offset == size {
        let _in_use = activity
            .in_use
            .try_lock()
            .map_err(|_| "请先停止该模型的回复")?;
        return activate(&dir, &part, model).await;
    }
    if free_space(&dir).is_some_and(|free| free < size.saturating_sub(offset)) {
        return Err("下载目录的可用空间不足，请清理空间或更改位置".into());
    }
    let client_builder = || {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(25))
            .redirect(reqwest::redirect::Policy::limited(6))
    };
    let direct = client_builder()
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())?;
    let configured = client_builder().build().map_err(|e| e.to_string())?;
    let mut failures = Vec::new();
    for (label, client, url) in [
        ("魔搭直连", &direct, model.domestic_url),
        ("Hugging Face", &configured, model.url),
        ("魔搭", &configured, model.domestic_url),
    ] {
        if *pause.borrow() {
            return Ok(());
        }
        match download_from(client, url, &part, size, &mut pause).await {
            Ok(()) if *pause.borrow() => return Ok(()),
            Ok(()) => {
                let _in_use = activity
                    .in_use
                    .try_lock()
                    .map_err(|_| "请先停止该模型的回复")?;
                return activate(&dir, &part, model).await;
            }
            Err(error) => failures.push(format!("{label}：{error}")),
        }
    }
    Err(failures.join("；"))
}

async fn download_from(
    client: &reqwest::Client,
    url: &str,
    part: &Path,
    size: u64,
    pause: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    let offset = file_size(part);
    let mut request = client.get(url).header(
        reqwest::header::USER_AGENT,
        concat!("Hourchord/", env!("CARGO_PKG_VERSION")),
    );
    if offset > 0 && offset < size {
        request = request.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let mut response = tokio::select! {
        biased;
        _ = pause.changed() => return Ok(()),
        result = request.send() => result.map_err(|e| format!("模型下载失败：{}", e.without_url()))?,
    };
    let mut count = match response.status() {
        reqwest::StatusCode::OK => 0,
        reqwest::StatusCode::PARTIAL_CONTENT if offset > 0 && offset < size => {
            let range = format!("bytes {offset}-{}/{size}", size - 1);
            if response
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                != Some(&range)
            {
                return Err("下载返回的续传位置不匹配".into());
            }
            offset
        }
        status => return Err(format!("模型下载失败（HTTP {}）", status.as_u16())),
    };
    if response
        .content_length()
        .is_some_and(|length| length != size - count)
    {
        return Err("下载源返回的文件长度不匹配".into());
    }
    if *pause.borrow() {
        return Ok(());
    }
    if fs::symlink_metadata(part).await.is_ok_and(|m| !m.is_file()) {
        return Err("模型临时文件位置不可用".into());
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(count > 0)
        .truncate(count == 0)
        .open(part)
        .await
        .map_err(|e| format!("无法写入模型目录，请更改位置：{e}"))?;
    loop {
        let bytes = tokio::select! {
            biased;
            _ = pause.changed() => break,
            result = response.chunk() => result.map_err(|e| format!("下载中断，可重新继续：{}", e.without_url()))?,
        };
        let Some(bytes) = bytes else {
            break;
        };
        count += bytes.len() as u64;
        if count > size {
            return Err("下载文件超过指定模型的大小".into());
        }
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("写入模型失败：{e}"))?;
    }
    file.sync_all().await.map_err(|e| e.to_string())?;
    drop(file);
    if *pause.borrow() {
        return Ok(());
    }
    if count != size {
        return Err("下载未完成，可以继续下载".into());
    }
    Ok(())
}

#[tauri::command]
pub fn local_model_pause(
    state: tauri::State<'_, LocalAgent>,
    model_id: Option<String>,
) -> Result<(), String> {
    let model = registered_model(model_id.as_deref())?;
    state.activity(model.id).pause();
    Ok(())
}

#[tauri::command]
pub async fn local_model_import(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, LocalAgent>,
    model_id: Option<String>,
) -> Result<(), String> {
    let model = registered_model(model_id.as_deref())?;
    let _directory = state.directory.try_read().map_err(|_| "正在更改模型目录")?;
    let activity = state.activity(model.id);
    let _operation = activity.begin(Operation::Files)?;
    let _in_use = activity
        .in_use
        .try_lock()
        .map_err(|_| "请先停止该模型的回复")?;
    let dir = model_dir(&app)?;
    if verified(&dir.join(model.file), model).await? {
        return Ok(());
    }
    let picker = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title(format!("导入 {}", model.file))
        .add_filter("GGUF", &["gguf"]);
    let Some(selected) = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_file())
        .await
        .map_err(|e| e.to_string())?
    else {
        return Ok(());
    };
    let source = selected.into_path().map_err(|e| e.to_string())?;
    if file_size(&source) != model.size {
        return Err(format!("请选择指定版本的 {} 文件", model.file));
    }
    fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("无法写入模型目录：{e}"))?;
    let staging = tempfile::Builder::new()
        .prefix(".hourchord-model-")
        .tempfile_in(&dir)
        .map_err(|e| e.to_string())?
        .into_temp_path();
    fs::copy(&source, &staging)
        .await
        .map_err(|e| e.to_string())?;
    activate(&dir, &staging, model).await?;
    remove(&partial(&dir, model)).await
}

async fn remove(path: &Path) -> Result<(), String> {
    match fs::remove_file(path).await {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("无法清理模型文件：{e}")),
    }
}

async fn check_gguf(path: &Path) -> Result<(), String> {
    let mut file = fs::File::open(path)
        .await
        .map_err(|e| format!("无法打开模型文件：{e}"))?;
    let mut header = [0; 24];
    file.read_exact(&mut header)
        .await
        .map_err(|_| "GGUF 模型文件不完整")?;
    let version = u32::from_le_bytes(header[4..8].try_into().unwrap());
    let tensors = u64::from_le_bytes(header[8..16].try_into().unwrap());
    if &header[..4] != b"GGUF" || !matches!(version, 2 | 3) || tensors == 0 || file_size(path) <= 24
    {
        return Err("请选择完整的 GGUF v2 或 v3 模型文件".into());
    }
    Ok(())
}

async fn install_custom_model(
    dir: &Path,
    source: &Path,
    name: Option<&str>,
) -> Result<LocalModel, String> {
    if !source
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("gguf"))
    {
        return Err("请选择 .gguf 模型文件".into());
    }
    check_gguf(source).await?;
    let size = file_size(source);
    let name = name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .or_else(|| source.file_stem().and_then(|name| name.to_str()))
        .unwrap_or("GGUF");
    let safe_name: String = name
        .chars()
        .take(64)
        .map(|ch| {
            if ch.is_control() || "<>:\"/\\|?*".contains(ch) {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let name = safe_name.trim_matches([' ', '.']);
    let name = if name.is_empty() { "GGUF" } else { name };
    if free_space(dir).is_some_and(|free| free < size) {
        return Err("模型目录的可用空间不足".into());
    }
    fs::create_dir_all(dir)
        .await
        .map_err(|e| format!("无法写入模型目录：{e}"))?;
    let staging = tempfile::Builder::new()
        .prefix(".hourchord-model-")
        .tempfile_in(dir)
        .map_err(|e| e.to_string())?
        .into_temp_path();
    let copied = fs::copy(source, &staging)
        .await
        .map_err(|e| format!("复制模型失败：{e}"))?;
    if size != copied || file_size(source) != size {
        return Err("导入时源模型文件发生变化，请重试".into());
    }
    check_gguf(&staging).await?;
    let id = format!("custom-{}", uuid::Uuid::new_v4());
    let file = format!("{id}_{name}.gguf");
    fs::rename(&staging, dir.join(&file))
        .await
        .map_err(|e| format!("无法启用自定义模型：{e}"))?;
    Ok(LocalModel {
        id,
        name: name.into(),
        size,
        custom: true,
        file,
    })
}

#[tauri::command]
pub async fn local_model_import_custom(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, LocalAgent>,
    name: Option<String>,
) -> Result<Option<LocalModel>, String> {
    let _directory = state.directory.try_read().map_err(|_| "正在更改模型目录")?;
    let _import = state
        .custom_import
        .try_lock()
        .map_err(|_| "已有自定义模型正在导入")?;
    let dir = model_dir(&app)?;
    let picker = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("导入自定义 GGUF 模型")
        .add_filter("GGUF", &["gguf"]);
    let Some(selected) = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_file())
        .await
        .map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };
    let source = selected.into_path().map_err(|e| e.to_string())?;
    install_custom_model(&dir, &source, name.as_deref())
        .await
        .map(Some)
}

#[tauri::command]
pub async fn local_model_remove(
    app: tauri::AppHandle,
    state: tauri::State<'_, LocalAgent>,
    model_id: Option<String>,
) -> Result<(), String> {
    let _directory = state.directory.try_read().map_err(|_| "正在更改模型目录")?;
    let dir = model_dir(&app)?;
    let model = find_model(&dir, model_id.as_deref())?;
    let activity = state.activity(&model.id);
    let _operation = activity.begin(Operation::Files)?;
    let _in_use = activity
        .in_use
        .try_lock()
        .map_err(|_| "请先停止该模型的回复")?;
    {
        let mut slot = state.server.lock().await;
        if slot.as_ref().is_some_and(|server| server.model == model.id) {
            stop_server(&mut slot).await?;
        }
    }
    remove(&dir.join(&model.file)).await?;
    if model.custom {
        state
            .models
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&model.id);
        Ok(())
    } else {
        remove(&dir.join(format!("{}.part", model.file))).await
    }
}

async fn stop_server(slot: &mut Option<Server>) -> Result<(), String> {
    if let Some(server) = slot.as_mut() {
        server.process.stop().await.map_err(|e| format!("无法停止本地推理进程：{e}"))?;
    }
    *slot = None;
    Ok(())
}

#[tauri::command]
pub async fn local_model_select(
    app: tauri::AppHandle,
    state: tauri::State<'_, LocalAgent>,
    model_id: String,
) -> Result<(), String> {
    let _directory = state.directory.try_read().map_err(|_| "正在更改模型目录")?;
    let dir = model_dir(&app)?;
    state
        .select(&dir, &find_model(&dir, Some(&model_id))?)
        .await
}

pub fn shutdown(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<LocalAgent>() {
        state.child_slot.shutdown();
        if let Ok(mut slot) = state.server.try_lock() {
            slot.take();
        }
    }
}

impl LocalAgent {
    fn activity(&self, id: &str) -> Arc<ModelActivity> {
        self.models
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(id.to_owned())
            .or_default()
            .clone()
    }

    async fn select(&self, dir: &Path, model: &LocalModel) -> Result<(), String> {
        let mut selected = self.inference.try_lock().map_err(|_| "请先停止模型回复")?;
        let activity = self.activity(&model.id);
        let _in_use = activity
            .in_use
            .try_lock()
            .map_err(|_| "该模型正在处理文件，请稍后再试")?;
        downloaded_file(dir, model)?;
        let mut slot = self.server.lock().await;
        if slot.as_ref().is_some_and(|server| server.model != model.id) {
            stop_server(&mut slot).await?;
        }
        *selected = Some(model.id.clone());
        Ok(())
    }

    async fn detect_gpu(&self, bin: &Path) -> Result<Option<GpuDevice>, String> {
        if !local_gpu::available(bin) {
            return Ok(None);
        }
        let mut gpu = self.gpu.lock().await;
        if let Some(result) = &*gpu {
            return result.clone();
        }
        let result = local_gpu::detect(bin).await;
        if result.is_ok() {
            *gpu = Some(result.clone());
        }
        result
    }

    async fn start(
        &self,
        app: &tauri::AppHandle,
        client: &reqwest::Client,
        context: usize,
        spec: &LocalModel,
        compute: ComputeMode,
    ) -> Result<(String, String), String> {
        if ![2048, 4096, 8192].contains(&context) {
            return Err("不支持的本地上下文长度".into());
        }
        let model = downloaded_file(&model_dir(app)?, spec)?;
        let mut slot = self.server.lock().await;
        if let Some(server) = &mut *slot {
            if server.context == context
                && server.model == spec.id
                && server.compute == compute
                && server
                    .process
                    .try_wait()
                    .map_err(|e| e.to_string())?
                    .is_none()
            {
                return Ok((
                    format!("http://127.0.0.1:{}", server.port),
                    server.key.clone(),
                ));
            }
        }
        stop_server(&mut slot).await?;
        let bin = runtime(app).ok_or("未找到本地推理组件，请重新安装时弦")?;
        let (gpu, detection_failed) = if compute == ComputeMode::Cpu {
            (None, false)
        } else {
            let detected = self.detect_gpu(&bin).await;
            if compute == ComputeMode::Gpu {
                (detected?, false)
            } else {
                let failed = detected.is_err();
                (detected.ok().flatten(), failed)
            }
        };
        let start = |gpu, cpu_fallback| {
            spawn_server(
                &self.child_slot,
                client,
                &bin,
                &model,
                ServerLaunch {
                    context,
                    model_id: spec.id.clone(),
                    compute,
                    gpu,
                    cpu_fallback,
                },
            )
        };
        let server = if let Some(gpu) = gpu {
            match start(Some(gpu), false).await {
                Ok(server) => server,
                Err(error) if compute == ComputeMode::Gpu => {
                    return Err(format!(
                        "GPU 推理启动失败：{error}。可在设置中改用自动或 CPU。"
                    ))
                }
                Err(_) => start(None, true).await?,
            }
        } else if compute == ComputeMode::Gpu {
            return Err("未检测到兼容的 GPU，请在设置中改用自动或 CPU。".into());
        } else {
            start(None, detection_failed).await?
        };
        let connection = (
            format!("http://127.0.0.1:{}", server.port),
            server.key.clone(),
        );
        *slot = Some(server);
        Ok(connection)
    }
}

struct ServerLaunch {
    context: usize,
    model_id: String,
    compute: ComputeMode,
    gpu: Option<GpuDevice>,
    cpu_fallback: bool,
}

async fn spawn_server(
    child_slot: &crate::managed_child::ChildSlot,
    client: &reqwest::Client,
    bin: &Path,
    model: &Path,
    launch: ServerLaunch,
) -> Result<Server, String> {
    let port = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .and_then(|s| s.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    let key = uuid::Uuid::new_v4().to_string();
    let threads = std::thread::available_parallelism()
        .map_or(2, usize::from)
        .div_ceil(2)
        .clamp(1, 8);
    let mut command = Command::new(bin);
    command
        .current_dir(bin.parent().ok_or("推理组件目录无效")?)
        .arg("--model")
        .arg(model)
        .env("LLAMA_API_KEY", &key)
        .args([
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--ctx-size",
            &launch.context.to_string(),
            "--parallel",
            "1",
            "--threads",
            &threads.to_string(),
            "--alias",
            &launch.model_id,
            "--jinja",
            "--no-webui",
            "--reasoning",
            "off",
            "--cache-ram",
            "128",
            "--fit",
            "off",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    command.env_remove("GGML_BACKEND_PATH");
    let attempts = if let Some(device) = &launch.gpu {
        #[cfg(windows)]
        command.env("GGML_BACKEND_PATH", local_gpu::VULKAN_PLUGIN);
        command.args([
            "--device",
            &device.id,
            "--n-gpu-layers",
            "all",
            "--split-mode",
            "none",
        ]);
        60
    } else {
        command.args(["--device", "none", "--n-gpu-layers", "0"]);
        240
    };
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let process = child_slot
        .spawn(&mut command)
        .map_err(|e| format!("无法启动本地推理组件：{e}"))?;
    #[cfg(windows)]
    let job = crate::agent_harness::process_job(&process.lock())?;
    let base = format!("http://127.0.0.1:{port}");
    for _ in 0..attempts {
        if process.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Err("本地推理组件启动失败".into());
        }
        if client
            .get(format!("{base}/health"))
            .bearer_auth(&key)
            .timeout(Duration::from_secs(1))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
        {
            return Ok(Server {
                process,
                #[cfg(windows)]
                _job: job,
                port,
                key,
                context: launch.context,
                model: launch.model_id,
                compute: launch.compute,
                gpu_device: launch.gpu,
                cpu_fallback: launch.cpu_fallback,
            });
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Err("本地模型启动超时".into())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn local_chat_stream(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    state: tauri::State<'_, LocalAgent>,
    request_id: String,
    messages: Vec<Value>,
    tools: Vec<Value>,
    context: usize,
    model_id: Option<String>,
    compute: Option<ComputeMode>,
) -> Result<(), String> {
    let dir = model_dir(window.app_handle())?;
    let model = find_model(&dir, model_id.as_deref())?;
    requests.run(window.label(), Some(request_id.clone()), async {
        let mut selected = state.inference.try_lock().map_err(|_| "本地模型正在处理另一个请求")?;
        if *selected.get_or_insert_with(|| model.id.clone()) != model.id {
            return Err("本地型号已切换，请重新发送".into());
        }
        let activity = state.activity(&model.id);
        let _in_use = activity.in_use.try_lock().map_err(|_| "该模型正在处理文件，请稍后再试")?;
        let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(180)).build().map_err(|e| e.to_string())?;
        let (base, key) = state.start(window.app_handle(), &client, context, &model, compute.unwrap_or_default()).await?;
        let mut body = json!({"model":model.id, "messages":messages, "stream":true,
            "stream_options":{"include_usage":true}, "max_tokens":512, "cache_prompt":true,
            "chat_template_kwargs":{"enable_thinking":false}});
        if !tools.is_empty() { body["tools"] = tools.into(); }
        let template_resp = client.post(format!("{base}/apply-template")).bearer_auth(&key).json(&body).send().await
            .and_then(reqwest::Response::error_for_status).map_err(|_| "无法准备本地模型上下文")?;
        let template: Value = crate::requests::read_limited_json(template_resp, 8 * 1024 * 1024, "无法读取本地模型提示词").await?;
        let prompt = template["prompt"].as_str().ok_or("本地模型提示词无效")?;
        let counted_resp = client.post(format!("{base}/tokenize")).bearer_auth(&key)
            .json(&json!({"content":prompt,"add_special":false,"parse_special":true})).send().await
            .and_then(reqwest::Response::error_for_status).map_err(|_| "无法计算本地模型 Token")?;
        let counted: Value = crate::requests::read_limited_json(counted_resp, 8 * 1024 * 1024, "Token 统计格式无效").await?;
        if counted["tokens"].as_array().ok_or("Token 统计缺少结果")?.len() + 512 >= context {
            return Err("LOCAL_CONTEXT_LIMIT".into());
        }
        let mut response = client.post(format!("{base}/v1/chat/completions")).bearer_auth(key).json(&body).send().await
            .map_err(|e| format!("本地推理失败：{}", e.without_url()))?;
        if !response.status().is_success() {
            let code = response.status().as_u16();
            let error: Value = crate::requests::read_limited_json(response, 8 * 1024 * 1024, "")
                .await
                .unwrap_or_default();
            if code == 400 && error["error"]["message"].as_str().is_some_and(|m| m.contains("context") || m.contains("n_ctx")) {
                return Err("LOCAL_CONTEXT_LIMIT".into());
            }
            return Err(format!("本地推理返回错误（HTTP {code}）"));
        }
        let mut decoder = crate::sse::Decoder::default();
        let mut reply = crate::sse::Completion::default();
        loop {
            let chunk = response.chunk().await.map_err(|e| format!("本地响应中断：{}", e.without_url()))?;
            let events = if let Some(bytes) = &chunk { decoder.push(bytes)? } else { decoder.finish()? };
            for event in events {
                if let Some(delta) = reply.accept(&event)? {
                    window.emit("agent-delta", json!({"requestId":request_id,"delta":delta})).map_err(|e| e.to_string())?;
                }
            }
            if chunk.is_none() || reply.done { break; }
        }
        if !reply.done { return Err("本地模型响应未完整结束".into()); }
        let usage = reply.usage_received.then(|| json!({"token_in":reply.usage.0,"token_out":reply.usage.1}));
        window.emit("agent-done", json!({"requestId":request_id,"model":format!("{} 本地", model.name), "content":reply.content,
            "finish_reason":reply.finish_reason,"tool_calls":reply.tools.into_values().collect::<Vec<_>>(), "usage":usage})).map_err(|e| e.to_string())
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_lookup_preserves_default_and_rejects_unregistered_ids() {
        let default = registered_model(None).unwrap();
        assert_eq!(default.name, "Qwen3.5-2B");
        assert_eq!(LOCAL_MODELS.len(), 4);
        assert_eq!(
            registered_model(Some(default.id)).unwrap().file,
            default.file
        );
        assert!(registered_model(Some("unknown-model")).is_err());
    }

    #[test]
    fn pausing_and_file_operations_are_scoped_to_the_target_model() {
        let state = LocalAgent::default();
        let small = state.activity("qwen3.5-0.8b-local");
        let large = state.activity("qwen3.5-9b-local");
        let (pause_small, small_cancelled) = watch::channel(false);
        let (pause_large, large_cancelled) = watch::channel(false);
        let small_download = small.begin(Operation::Download(pause_small)).unwrap();
        let _large_download = large.begin(Operation::Download(pause_large)).unwrap();
        assert!(small.begin(Operation::Files).is_err());
        small.pause();
        assert!(*small_cancelled.borrow());
        assert!(!*large_cancelled.borrow());
        drop(small_download);
        assert!(small.begin(Operation::Files).is_ok());
        assert!(large.begin(Operation::Files).is_err());
    }

    #[tokio::test]
    #[ignore = "downloads the smallest registered GGUF into an isolated temporary directory"]
    async fn download_and_verify_modelscope_gguf_without_a_proxy() {
        let model = registered_model(Some("qwen3.5-0.8b-local")).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let part = partial(dir.path(), model);
        let (_cancel, mut pause) = watch::channel(false);
        let client = reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(25))
            .build()
            .unwrap();
        download_from(&client, model.domestic_url, &part, model.size, &mut pause)
            .await
            .unwrap();
        activate(dir.path(), &part, model).await.unwrap();
        assert_eq!(file_size(&dir.path().join(model.file)), model.size);
    }

    #[tokio::test]
    async fn mirror_resumes_the_existing_partial_after_an_unavailable_source() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for reply in [
                "HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 2-3/4\r\nContent-Length: 2\r\nConnection: close\r\n\r\nUF",
            ] {
                let (mut connection, _) = listener.accept().unwrap();
                let mut headers = Vec::new();
                while !headers.ends_with(b"\r\n\r\n") {
                    let mut byte = [0];
                    connection.read_exact(&mut byte).unwrap();
                    headers.push(byte[0]);
                }
                assert!(String::from_utf8(headers).unwrap().to_lowercase().contains("range: bytes=2-"));
                connection.write_all(reply.as_bytes()).unwrap();
            }
        });
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("model.part");
        fs::write(&part, b"GG").await.unwrap();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .no_proxy()
            .build()
            .unwrap();
        let (_cancel, mut pause) = watch::channel(false);
        assert!(download_from(&client, &url, &part, 4, &mut pause)
            .await
            .is_err());
        assert_eq!(fs::read(&part).await.unwrap(), b"GG");
        download_from(&client, &url, &part, 4, &mut pause)
            .await
            .unwrap();
        assert_eq!(fs::read(&part).await.unwrap(), b"GGUF");
        server.join().unwrap();
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn selecting_another_model_waits_for_the_previous_process_to_exit() {
        use windows::Win32::{
            Foundation::{CloseHandle, WAIT_OBJECT_0, WAIT_TIMEOUT},
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };

        let state = LocalAgent::default();
        let original = registered_model(None).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let next: LocalModel = LocalModelSpec {
            size: 4,
            ..registered_model(Some("qwen3.5-4b-local")).unwrap()
        }
        .into();
        let process = state.child_slot.spawn(Command::new("ping.exe")
            .args(["-n", "30", "127.0.0.1"])
            .creation_flags(0x08000000)
            .stdout(std::process::Stdio::null())
            ).unwrap();
        let job = crate::agent_harness::process_job(&process.lock()).unwrap();
        let handle =
            unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, process.lock().id().unwrap()) }.unwrap();
        *state.server.lock().await = Some(Server {
            process,
            _job: job,
            port: 0,
            key: String::new(),
            context: 4096,
            model: original.id.into(),
            compute: ComputeMode::Cpu,
            gpu_device: None,
            cpu_fallback: false,
        });
        let active_before = unsafe { WaitForSingleObject(handle, 0) };
        let staged = dir.path().join(format!("{}.part", next.file));
        fs::write(&staged, b"GGUF").await.unwrap();
        let partial_selection = state.select(dir.path(), &next).await;
        let active_after_rejection = unsafe { WaitForSingleObject(handle, 0) };
        fs::rename(&staged, dir.path().join(&next.file))
            .await
            .unwrap();
        let switched = state.select(dir.path(), &next).await;
        let active_after = unsafe { WaitForSingleObject(handle, 0) };
        unsafe { CloseHandle(handle) }.unwrap();
        assert_eq!(active_before, WAIT_TIMEOUT);
        assert!(partial_selection.is_err());
        assert_eq!(active_after_rejection, WAIT_TIMEOUT);
        switched.unwrap();
        assert_eq!(active_after, WAIT_OBJECT_0);
        assert!(state.server.lock().await.is_none());
        assert_eq!(
            state.inference.lock().await.as_deref(),
            Some(next.id.as_str())
        );
    }

    #[tokio::test]
    async fn custom_import_persists_a_managed_copy_and_rejects_invalid_files() {
        let fixture = tempfile::tempdir().unwrap();
        let dir = fixture.path().join("models");
        let source = fixture.path().join("model.GGUF");
        fs::write(&source, [0; 30]).await.unwrap();
        assert!(install_custom_model(&dir, &source, None).await.is_err());
        assert!(custom_models(&dir).unwrap().is_empty());
        let mut gguf = Vec::from(*b"GGUF");
        gguf.extend(3u32.to_le_bytes());
        gguf.extend(1u64.to_le_bytes());
        gguf.extend(1u64.to_le_bytes());
        gguf.push(0);
        fs::write(&source, &gguf).await.unwrap();
        let model = install_custom_model(&dir, &source, Some("自定义/测试"))
            .await
            .unwrap();
        let reloaded = find_model(&dir, Some(&model.id)).unwrap();
        assert!(reloaded.custom);
        assert_eq!(reloaded.name, "自定义_测试");
        let managed = downloaded_file(&dir, &reloaded).unwrap();
        assert_eq!(fs::read(&managed).await.unwrap(), gguf);
        remove(&managed).await.unwrap();
        assert!(find_model(&dir, Some(&model.id)).is_err());
        assert!(source.is_file());
    }
}

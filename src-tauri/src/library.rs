//! Phase-two groundwork: read-only scan previews. No import or asset grant occurs here.
mod scan;
mod tasks;

pub use tasks::ScanTasks;
use tauri::Emitter;

#[tauri::command]
pub async fn library_scan_folder(
    window: tauri::Window,
    tasks: tauri::State<'_, ScanTasks>,
    path: String,
    recursive: bool,
    request_id: String,
) -> Result<scan::ScanPreview, String> {
    let registration = tasks.begin(window.label(), &request_id)?;
    // The worker owns registration: dropping the command future cannot allow a
    // second job to reuse the ID while this blocking worker is still running.
    tauri::async_runtime::spawn_blocking(move || {
        let result = scan::scan_folder(
            std::path::Path::new(&path),
            recursive,
            registration.cancelled(),
            scan::ScanLimits::default(),
            |progress| {
                window
                    .emit(
                        "library_scan_progress",
                        scan::ScanProgressEvent {
                            request_id: &request_id,
                            progress,
                        },
                    )
                    .map_err(|_| "[service] 无法发送扫描进度".to_string())
            },
        );
        registration.finish(result)
    })
    .await
    .map_err(|_| "[service] 扫描任务异常结束".to_string())?
}

#[tauri::command]
pub fn library_cancel_scan(
    window: tauri::Window,
    tasks: tauri::State<'_, ScanTasks>,
    request_id: String,
) -> Result<(), String> {
    tasks.cancel(window.label(), &request_id)
}

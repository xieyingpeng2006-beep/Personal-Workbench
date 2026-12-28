mod app_icons;
mod agent_workspace;
mod agent_excel;
mod agent_media;
mod agent_web;
mod agent_harness;
mod local_agent;
mod managed_child;
mod local_gpu;
#[cfg(any(target_os = "macos", test))]
mod macos_apps;
#[cfg(target_os = "macos")]
mod macos_keychain;
mod backgrounds;
mod deepseek;
mod agent_cli;
mod cursor_cli;
mod llm_providers;
mod llm_catalog;
mod custom_protocol;
mod quota;
mod files;
mod launcher;
mod library;
mod lyrics;
mod migrations;
mod motion_photo;
mod music;
mod persistence;
mod playlists;
mod requests;
mod public_web;
mod os_calendar;
mod snapshot;
mod sse;
mod system_integration;
mod system_media;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = library::asset::register(tauri::Builder::default());
    #[cfg(target_os = "macos")]
    let builder = builder.on_permission_request(macos_permission);
    builder
        .manage(agent_workspace::Workspaces::default())
        .manage(agent_excel::ExcelPreviews::default())
        .manage(agent_web::ChatWeb::default())
        .manage(agent_harness::Harness::default())
        .manage(local_agent::LocalAgent::default())
        .manage(quota::QuotaRuntime::default())
        .manage(system_integration::SystemIntegration::default())
        .setup(|app| {
            // If tray creation fails, closing still exits instead of hiding an
            // unreachable window. Report the native error without aborting startup.
            if let Err(error) = system_integration::setup(app) {
                system_integration::record_startup_error(
                    app.handle(),
                    format!("系统托盘初始化失败（关闭窗口将退出）：{error}"),
                );
            }
            #[cfg(not(target_os = "macos"))]
            system_integration::setup_shortcuts(app);
            music::account::store::start_maintenance(app.handle().clone());
            quota::start(app.handle().clone());
            agent_media::cleanup_stale_audio_uploads(app.handle());
            #[cfg(windows)]
            {
                use tauri::Emitter;
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(15));
                    let _ = handle.emit_to("main", "task-tick", ());
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            system_integration::on_window_event(window, event);
            if matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager;
                window
                    .state::<music::media_session::MediaSessions>()
                    .release_owner(window.label());
            }
        })
        .manage(requests::Requests::default())
        .manage(music::media_session::MediaSessions::default())
        .manage(music::account::AccountTasks::default())
        .manage(music::login::LoginManager::default())
        .manage(music::kugou_login::LoginManager::default())
        .manage(music::qqmusic_login::LoginManager::default())
        .manage(library::ScanTasks::default())
        .manage(library::LibraryState::default())
        .manage(backgrounds::BackgroundState::default())
        .manage(playlists::Drafts::default())
        .manage(agent_media::AudioUploads::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:workbench.db", migrations::migrations())
                .build(),
        )
        .invoke_handler(|invoke| {
            let webview = invoke.message.webview();
            let label = webview.label();
            if agent_web::owns_webview(label) || agent_harness::owns_webview(label) {
                invoke.resolver.reject("网页不允许调用本地命令");
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            quota::cli::quota_cli_status,
            quota::cli::quota_cli_login,
            quota::quota_overview,
            quota::quota_history,
            quota::quota_refresh,
            quota::quota_refresh_visible_subscription,
            quota::quota_monitor,
            quota::quota_credential,
            quota::quota_rule,
            app_icons::application_icon,
            agent_web::agent_web_show,
            agent_web::agent_web_hide,
            agent_web::agent_web_reload,
            agent_web::agent_web_open_downloads,
            agent_web::agent_web_pick_archive,
            agent_web::agent_web_pending_archives,
            agent_web::agent_web_read_archive,
            agent_web::agent_web_finish_archive,
            agent_harness::agent_harness_status,
            agent_harness::agent_harness_start,
            agent_harness::agent_harness_show,
            agent_harness::agent_harness_hide,
            agent_harness::agent_harness_open_browser,
            agent_workspace::agent_workspace_pick,
            agent_workspace::agent_workspace_permission,
            agent_workspace::agent_workspace_revoke,
            agent_workspace::agent_workspace_list,
            agent_workspace::agent_workspace_read,
            agent_workspace::agent_artifact_save,
            agent_excel::agent_excel_inspect,
            agent_excel::agent_excel_preview,
            agent_excel::agent_excel_commit,
            agent_excel::agent_excel_discard,
            agent_media::agent_file_store,
            agent_media::agent_file_read,
            agent_media::agent_file_delete,
            agent_media::agent_journal_audio_begin,
            agent_media::agent_journal_audio_append,
            agent_media::agent_journal_audio_finish,
            agent_media::agent_journal_audio_abort,
            agent_media::agent_journal_audio_export,
            agent_media::agent_audio_key,
            agent_media::agent_audio_request,
            agent_media::agent_audio_info,
            agent_media::offline_asr_config,
            agent_media::pick_offline_asr_file,
            agent_media::offline_transcribe_status,
            agent_media::offline_transcribe_audio,
            backgrounds::backgrounds_read,
            backgrounds::backgrounds_pick,
            backgrounds::backgrounds_revisit,
            backgrounds::backgrounds_forget,
            backgrounds::backgrounds_commit,
            backgrounds::backgrounds_reset,
            backgrounds::backgrounds_discard,
            system_integration::system_player_connect,
            system_integration::system_player_sync,
            system_integration::system_player_disconnect,
            system_integration::system_media_metadata,
            requests::cancel_request,
            public_web::public_lookup,
            public_web::calendar_weather,
            os_calendar::calendar_request,
            persistence::execute_transaction,
            playlists::playlist_list,
            playlists::playlist_items,
            playlists::playlist_update_artwork,
            playlists::playlist_save,
            playlists::playlist_upgrade,
            playlists::playlist_delete,
            playlists::playlist_remove,
            playlists::playlist_move,
            playlists::playlist_reorder,
            playlists::playlist_remove_many,
            playlists::playlist_add,
            playlists::playlist_pick_import,
            playlists::playlist_commit_import,
            playlists::playlist_discard_import,
            playlists::playlist_export,
            lyrics::lyric_state,
            lyrics::lyric_cache_put,
            lyrics::lyric_cache_clear,
            lyrics::lyric_bind,
            lyrics::lyric_pick_lrc,
            library::library_scan_folder,
            library::library_cancel_scan,
            library::library_pick_folder,
            library::library_list,
            library::library_import_folder,
            library::library_import_files,
            library::library_pick_files,
            library::library_remove_track,
            library::library_remove_tracks,
            library::library_reveal_track,
            library::library_update_metadata,
            library::refresh::library_read_tags,
            library::library_pick_cover,
            library::library_discard_cover,
            library::library_resolve_cover,
            library::library_remove_root,
            library::library_resolve_playback,
            library::library_lyric,
            files::read_file,
            files::write_file,
            files::pick_task_file,
            snapshot::save_snapshot,
            deepseek::save_api_key,
            deepseek::has_api_key,
            deepseek::delete_api_key,
            deepseek::test_connection,
            deepseek::get_balance,
            deepseek::chat,
            launcher::launch_app,
            launcher::agent_open_local,
            launcher::open_windows_setting,
            launcher::windows_audio,
            deepseek::chat_stream,
            local_agent::local_chat_stream,
            local_agent::local_gpu_status,
            local_agent::local_model_catalog,
            local_agent::local_model_status,
            local_agent::local_model_select,
            local_agent::local_model_choose_directory,
            local_agent::local_model_download,
            local_agent::local_model_pause,
            local_agent::local_model_import,
            local_agent::local_model_import_custom,
            local_agent::local_model_remove,
            deepseek::deepseek_research,
            deepseek::deepseek_speech,
            deepseek::deepseek_parse_document,
            deepseek::deepseek_transcribe,
            deepseek::deepseek_models,
            llm_providers::llm_provider_config,
            music::music_search,
            music::qqmusic_search_artists,
            music::qqmusic_get_artist_detail,
            music::qqmusic_get_artist_songs,
            music::qqmusic_my_playlists,
            music::kugou_my_playlists,
            music::qqmusic_get_playlist_detail,
            music::qqmusic_login::open_qqmusic_login_webview,
            music::qqmusic_login::qqmusic_login_status,
            music::qqmusic_login::cancel_qqmusic_login,
            music::kugou_search_artists,
            music::kugou_get_artist_detail,
            music::kugou_get_artist_songs,
            music::kugou_search_playlists,
            music::kugou_get_playlist_detail,
            music::music_resolve_kugou_covers,
            music::kugou_login::open_kugou_login_webview,
            music::kugou_login::kugou_login_status,
            music::kugou_login::cancel_kugou_login,
            music::netease_search_artists,
            music::netease_get_artist_detail,
            music::netease_get_artist_songs,
            music::music_play_url,
            music::media_session::cache::music_cache,
            music::media_session::music_release_session,
            music::media_session::music_suspend_session,
            music::music_lyric,
            music::set_music_cookie,
            music::login::open_netease_login_webview,
            music::login::netease_login_status,
            music::login::cancel_netease_login,
            music::has_music_cookie,
            music::account::store::music_account_status,
            music::account::store::music_verify_account,
            music::music_my_playlists,
            music::music_playlist_songs,
            music::netease_get_playlist_detail
        ];
            handler(invoke)
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            match event {
                tauri::RunEvent::Exit => {
                    agent_harness::shutdown(app);
                    local_agent::shutdown(app);
                    system_integration::shutdown(app);
                }
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen { has_visible_windows: false, .. } => {
                    system_integration::reopen(app);
                }
                _ => {}
            }
        });
}

#[cfg(target_os = "macos")]
fn macos_permission(
    view: tauri::Webview,
    kind: tauri::webview::PermissionKind,
) -> tauri::webview::PermissionResponse {
    use tauri::webview::{PermissionKind, PermissionResponse};
    use tauri::Manager;

    if !matches!(kind, PermissionKind::Camera | PermissionKind::Microphone) {
        return PermissionResponse::Default;
    }
    if matches!(kind, PermissionKind::Microphone)
        && view.label() == "main"
        && view.url().is_ok_and(|url| {
            (url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none())
                || (cfg!(debug_assertions)
                    && view.app_handle().config().build.dev_url.as_ref()
                        .is_some_and(|dev_url| dev_url.origin() == url.origin()))
        })
    {
        PermissionResponse::Default
    } else {
        PermissionResponse::Deny
    }
}

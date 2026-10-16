mod app_icons;
mod backgrounds;
mod deepseek;
mod files;
mod launcher;
mod library;
mod lyrics;
mod migrations;
mod motion_photo;
mod music;
// Public host API for real-process integration tests; never includes engine.rs.
#[path = "music/lx_source/mod.rs"]
pub mod lx_source;
mod persistence;
mod playlists;
mod requests;
mod snapshot;
mod sse;
mod system_integration;
mod system_media;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    library::asset::register(tauri::Builder::default())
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
            system_integration::setup_shortcuts(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            system_integration::on_window_event(window, event);
            if matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager;
                window
                    .state::<lx_source::importer::Imports>()
                    .release_owner(window.label());
                window
                    .state::<music::media_session::MediaSessions>()
                    .release_owner(window.label());
                #[cfg(windows)]
                window
                    .state::<lx_source::supervisor::Supervisor>()
                    .cancel_owner(Some(window.label()));
            }
        })
        .manage(requests::Requests::default())
        .manage(lx_source::RegistryLock::default())
        .manage(lx_source::commands::RuntimeState::default())
        .manage(lx_source::importer::Imports::default())
        .manage(lx_source::supervisor::Supervisor::default())
        .manage(music::media_session::MediaSessions::default())
        .manage(music::account::AccountTasks::default())
        .manage(library::ScanTasks::default())
        .manage(library::LibraryState::default())
        .manage(backgrounds::BackgroundState::default())
        .manage(playlists::Drafts::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:workbench.db", migrations::migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            app_icons::application_icon,
            backgrounds::backgrounds_read,
            backgrounds::backgrounds_pick,
            backgrounds::backgrounds_commit,
            backgrounds::backgrounds_reset,
            backgrounds::backgrounds_discard,
            system_integration::system_player_connect,
            system_integration::system_player_sync,
            system_integration::system_player_disconnect,
            system_integration::system_media_metadata,
            requests::cancel_request,
            lx_source::commands::lx_import_source,
            lx_source::commands::lx_list_sources,
            lx_source::importer::lx_pick_source_file,
            lx_source::commands::lx_set_source_status,
            lx_source::commands::lx_set_source_domains,
            lx_source::commands::lx_remove_source,
            lx_source::commands::lx_search,
            lx_source::commands::lx_get_play_url,
            persistence::execute_transaction,
            playlists::playlist_list,
            playlists::playlist_items,
            playlists::playlist_save,
            playlists::playlist_delete,
            playlists::playlist_remove,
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
            library::library_remove_track,
            library::library_reveal_track,
            library::library_update_metadata,
            library::library_pick_cover,
            library::library_discard_cover,
            library::library_resolve_cover,
            library::library_remove_root,
            library::library_resolve_playback,
            library::library_lyric,
            files::read_file,
            files::write_file,
            files::default_task_file,
            snapshot::save_snapshot,
            deepseek::save_api_key,
            deepseek::has_api_key,
            deepseek::delete_api_key,
            deepseek::test_connection,
            deepseek::get_balance,
            deepseek::chat,
            launcher::launch_app,
            deepseek::chat_with_tools,
            deepseek::chat_stream,
            music::music_search,
            music::music_play_url,
            music::media_session::music_release_session,
            music::media_session::music_suspend_session,
            music::music_lyric,
            music::set_music_cookie,
            music::has_music_cookie,
            music::account::store::music_account_status,
            music::account::store::music_verify_account,
            music::music_my_playlists,
            music::music_playlist_songs
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                use tauri::Manager;
                #[cfg(windows)]
                app.state::<lx_source::supervisor::Supervisor>()
                    .cancel_owner(None);
                system_integration::shutdown(app);
            }
        });
}

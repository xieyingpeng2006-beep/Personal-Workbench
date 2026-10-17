// Prevents an additional console window in Windows releases.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    workbench_tauri_lib::run()
}

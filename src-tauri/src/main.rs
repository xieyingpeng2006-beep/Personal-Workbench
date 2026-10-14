// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Admission-only child entry. This module is deliberately absent from the Tauri
// library: creating a JS runtime must never be part of normal app startup.
#[path = "music/lx_source/compat.rs"]
mod lx_compat;
#[path = "music/lx_source/engine.rs"]
mod lx_engine;
#[path = "music/lx_source/protocol.rs"]
mod lx_protocol;

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(lx_engine::WORKER_ARG.as_ref()) {
        let code = if std::env::args_os().count() == 2 {
            lx_engine::run_stdio()
        } else {
            64
        };
        std::process::exit(code);
    }
    if std::env::args_os().nth(1).as_deref() == Some(lx_protocol::WORKER_ARG.as_ref()) {
        std::process::exit(if std::env::args_os().count() == 2 {
            lx_engine::run_supervised()
        } else {
            64
        });
    }
    workbench_tauri_lib::run()
}

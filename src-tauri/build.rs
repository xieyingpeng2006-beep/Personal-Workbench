fn main() {
    tauri_build::build();
    // Tauri embeds the application's manifest for its main binary only. The native
    // smoke example also needs Common Controls v6 for TaskDialogIndirect.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
            .join("examples/native-smoke.manifest");
        println!("cargo:rerun-if-changed=examples/native-smoke.manifest");
        println!("cargo:rustc-link-arg-examples=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-examples=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
}

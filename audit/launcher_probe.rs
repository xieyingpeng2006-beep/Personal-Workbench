use std::process::Command;

fn main() {
    // Same cmd argument transport as launcher.rs; use echo instead of start.
    // Does not launch a browser/app, access the network, or change files.
    let output = Command::new("cmd")
        .args(["/C", "echo", "", "https://example.invalid/?a=1&ver"])
        .output()
        .expect("local cmd");
    print!("{}", String::from_utf8_lossy(&output.stdout));
    assert!(String::from_utf8_lossy(&output.stdout).contains("Microsoft Windows"));
}

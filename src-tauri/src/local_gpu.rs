use std::{path::Path, time::Duration};
use tokio::process::Command;

#[cfg(windows)]
pub const VULKAN_PLUGIN: &str = "vulkan/ggml-vulkan.dll";

#[derive(Clone, Debug)]
pub struct GpuDevice {
    pub id: String,
    pub name: String,
}

pub fn available(bin: &Path) -> bool {
    #[cfg(all(windows, target_arch = "x86_64"))]
    return bin
        .parent()
        .is_some_and(|path| path.join(VULKAN_PLUGIN).is_file());
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    return bin.parent().is_some_and(|path| {
        path.join("libggml-metal.1.dylib").is_file()
            || path.join("../Frameworks/libggml-metal.1.dylib").is_file()
    });
    #[cfg(not(any(
        all(windows, target_arch = "x86_64"),
        all(target_os = "macos", target_arch = "aarch64")
    )))]
    {
        let _ = bin;
        false
    }
}

#[cfg(any(windows, test))]
fn preferred_device(stdout: &str, stderr: &str) -> Option<GpuDevice> {
    stdout
        .lines()
        .filter_map(|line| {
            let (id, details) = line.trim().split_once(": ")?;
            let index = id.strip_prefix("Vulkan")?.parse::<u32>().ok()?;
            let log_prefix = format!("ggml_vulkan: {index} = ");
            let dedicated = stderr.lines().any(|line| {
                line.split_once(&log_prefix)
                    .is_some_and(|(_, info)| info.contains(" | uma: 0 |"))
            });
            if !dedicated {
                return None;
            }
            let (name, memory) = details.rsplit_once(" (")?;
            let (_, free) = memory.strip_suffix(" MiB free)")?.split_once(" MiB, ")?;
            Some((
                free.parse::<u32>().ok()?,
                GpuDevice {
                    id: id.to_owned(),
                    name: name.to_owned(),
                },
            ))
        })
        .max_by_key(|(free, _)| *free)
        .map(|(_, device)| device)
}

#[cfg(any(target_os = "macos", test))]
fn metal_device(stdout: &str) -> Option<GpuDevice> {
    stdout.lines().find_map(|line| {
        let (id, details) = line.trim().split_once(": ")?;
        id.strip_prefix("MTL")?.parse::<u32>().ok()?;
        let (name, _) = details.rsplit_once(" (")?;
        Some(GpuDevice {
            id: id.to_owned(),
            name: name.to_owned(),
        })
    })
}

pub async fn detect(bin: &Path) -> Result<Option<GpuDevice>, String> {
    let mut command = Command::new(bin);
    command
        .current_dir(bin.parent().ok_or("本地推理组件目录无效")?)
        .env_remove("GGML_BACKEND_PATH")
        .args(["--verbose", "--list-devices"])
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command
        .env("GGML_BACKEND_PATH", VULKAN_PLUGIN)
        .creation_flags(0x08000000);
    let output = tokio::time::timeout(Duration::from_secs(5), command.output())
        .await
        .map_err(|_| "GPU 检测超时")?
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err("GPU 设备检测失败".into());
    }
    #[cfg(windows)]
    return Ok(preferred_device(
        &String::from_utf8_lossy(&output.stdout),
        &String::from_utf8_lossy(&output.stderr),
    ));
    #[cfg(target_os = "macos")]
    return Ok(metal_device(&String::from_utf8_lossy(&output.stdout)));
    #[cfg(not(any(windows, target_os = "macos")))]
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_discrete_device_with_the_most_free_vram() {
        let stdout = "Available devices:\n Vulkan0: Intel UHD (20345 MiB, 20345 MiB free)\n Vulkan1: RTX 4060 (7957 MiB, 7189 MiB free)\n Vulkan2: Radeon (8192 MiB, 5000 MiB free)";
        let stderr = "D ggml_vulkan: 0 = Intel UHD | uma: 1 | rebar: 1\nD ggml_vulkan: 1 = RTX 4060 | uma: 0 | rebar: 1\nD ggml_vulkan: 2 = Radeon | uma: 0 | rebar: 1";
        assert_eq!(preferred_device(stdout, stderr).unwrap().id, "Vulkan1");
        assert!(
            preferred_device(stdout, "D ggml_vulkan: 0 = Intel UHD | uma: 1 | rebar: 1").is_none()
        );
    }

    #[test]
    fn selects_the_metal_device_and_keeps_the_native_name() {
        let devices = "Available devices:\n  BLAS: Accelerate (0 MiB, 0 MiB free)\n  MTL0: Apple M1 (dev p0/v0) (8192 MiB, 4096 MiB free)";
        let device = metal_device(devices).unwrap();
        assert_eq!(device.id, "MTL0");
        assert_eq!(device.name, "Apple M1 (dev p0/v0)");
        assert!(metal_device("Available devices:\n  CPU: Apple M1").is_none());
    }
}

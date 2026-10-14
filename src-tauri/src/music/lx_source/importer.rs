use super::{
    broker::{Broker, Policy},
    protocol::MAX_SCRIPT,
    store,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri_plugin_dialog::DialogExt;

struct Draft {
    owner: String,
    script: String,
    expires: Instant,
}
#[derive(Default)]
pub struct Imports {
    drafts: Mutex<HashMap<String, Draft>>,
    picking: Mutex<std::collections::HashSet<String>>,
}
#[derive(Serialize)]
pub struct Selection {
    pub token: String,
    pub name: String,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ImportInput {
    File {
        token: String,
    },
    Url {
        url: String,
        #[serde(default)]
        download_domains: Vec<String>,
    },
}
impl Imports {
    pub fn release_owner(&self, owner: &str) {
        if let Ok(mut drafts) = self.drafts.lock() {
            drafts.retain(|_, d| d.owner != owner);
        }
    }
    fn take(&self, owner: &str, token: &str) -> Result<String, String> {
        let mut drafts = self.drafts.lock().map_err(|_| "import_unavailable")?;
        if !drafts
            .get(token)
            .is_some_and(|d| d.owner == owner && d.expires > Instant::now())
        {
            return Err("import_token_invalid".into());
        }
        Ok(drafts.remove(token).unwrap().script)
    }
}
struct Picking<'a>(&'a Imports, String);
impl Drop for Picking<'_> {
    fn drop(&mut self) {
        if let Ok(mut picking) = self.0.picking.lock() {
            picking.remove(&self.1);
        }
    }
}
#[tauri::command]
pub async fn lx_pick_source_file(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, Imports>,
) -> Result<Option<Selection>, String> {
    {
        let mut picking = state.picking.lock().map_err(|_| "import_unavailable")?;
        if picking.len() >= 2 || !picking.insert(window.label().into()) {
            return Err("import_busy".into());
        }
    }
    let _guard = Picking(&state, window.label().into());
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("导入 LX JavaScript 音源")
            .add_filter("JavaScript", &["js"])
            .blocking_pick_file()
            .map(|file| {
                let path = file.into_path().map_err(|_| "source_path")?;
                if !path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("js"))
                {
                    return Err("source_extension".into());
                }
                store::regular(&path, false)?;
                let mut bytes = Vec::new();
                std::fs::File::open(&path)
                    .map_err(|_| "source_read")?
                    .take((MAX_SCRIPT + 1) as u64)
                    .read_to_end(&mut bytes)
                    .map_err(|_| "source_read")?;
                if bytes.is_empty() || bytes.len() > MAX_SCRIPT {
                    return Err("source_size".into());
                }
                let script = String::from_utf8(bytes).map_err(|_| "source_encoding")?;
                let name = path
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .chars()
                    .take(40)
                    .collect::<String>();
                Ok::<_, String>((name, script))
            })
            .transpose()
    })
    .await
    .map_err(|_| "import_unavailable")??;
    let Some((name, script)) = picked else {
        return Ok(None);
    };
    if window.is_visible().is_err() {
        return Err("window_closed".into());
    }
    let mut drafts = state.drafts.lock().map_err(|_| "import_unavailable")?;
    drafts.retain(|_, d| d.expires > Instant::now());
    if drafts.len() >= 4 {
        return Err("import_busy".into());
    }
    let token = uuid::Uuid::new_v4().to_string();
    drafts.insert(
        token.clone(),
        Draft {
            owner: window.label().into(),
            script,
            expires: Instant::now() + Duration::from_secs(120),
        },
    );
    Ok(Some(Selection { token, name }))
}
pub async fn read(state: &Imports, owner: &str, input: ImportInput) -> Result<String, String> {
    match input {
        ImportInput::File { token } => state.take(owner, &token),
        ImportInput::Url {
            url,
            mut download_domains,
        } => {
            let parsed = reqwest::Url::parse(&url).map_err(|_| "url_forbidden")?;
            download_domains.push(parsed.host_str().ok_or("url_forbidden")?.into());
            Broker::new(Policy::new(download_domains)?)?
                .download(&url)
                .await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn token_is_owned_expiring_and_single_use() {
        let imports = Imports::default();
        imports.drafts.lock().unwrap().insert(
            "t".into(),
            Draft {
                owner: "a".into(),
                script: "test".into(),
                expires: Instant::now() + Duration::from_secs(1),
            },
        );
        assert!(imports.take("b", "t").is_err());
        assert_eq!(imports.take("a", "t").unwrap(), "test");
        assert!(imports.take("a", "t").is_err());
        imports.drafts.lock().unwrap().insert(
            "t".into(),
            Draft {
                owner: "a".into(),
                script: "test".into(),
                expires: Instant::now(),
            },
        );
        assert!(imports.take("a", "t").is_err());
    }
}

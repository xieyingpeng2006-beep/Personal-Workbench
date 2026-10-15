use serde::{Deserialize, Serialize};
use std::io::Read;

pub const WORKER_ARG: &str = "--internal-lx-worker-v2";
pub const MAX_SCRIPT: usize = 1024 * 1024;
pub const MAX_FRAME: usize = 2 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Execute {
    pub id: String,
    pub script: String,
    pub timeout_ms: u64,
    #[serde(default)]
    pub operation: Option<Operation>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Operation {
    Probe,
    Search {
        catalog: String,
        query: String,
        cursor: Option<String>,
    },
    Resolve {
        catalog: String,
        music_info: serde_json::Value,
        quality: String,
    },
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct HttpOptions {
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub timeout: Option<u64>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case", deny_unknown_fields)]
pub enum Event {
    Started {
        id: String,
    },
    Diagnostic {
        id: String,
        stage: InitStage,
        elapsed_ms: u64,
    },
    JsError {
        id: String,
        name: String,
        message: String,
        stack: String,
    },
    Console {
        id: String,
        level: String,
        message: String,
        stack: String,
    },
    Http {
        id: String,
        sequence: u32,
        url: String,
        #[serde(default)]
        options: HttpOptions,
    },
    HttpCancel {
        id: String,
        sequence: u32,
    },
    Completed {
        id: String,
        result: String,
    },
    Failed {
        id: String,
        code: String,
    },
}

/// Fixed, bounded diagnostics only; never accept plugin log text or URLs.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InitStage {
    RuntimeReady,
    CompatReady,
    ScriptEvalStart,
    ScriptEvalEnd,
    AwaitInited,
    Inited,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HttpReply {
    pub sequence: u32,
    pub body: Option<String>,
    pub error: Option<String>,
    #[serde(default)]
    pub status: Option<u16>,
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
}

pub fn encode(value: &impl Serialize) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(value).map_err(|_| "protocol_error")?;
    if bytes.len() > MAX_FRAME {
        return Err("frame_limit".into());
    }
    let mut frame = (bytes.len() as u32).to_le_bytes().to_vec();
    frame.extend(bytes);
    Ok(frame)
}

pub fn read<T: serde::de::DeserializeOwned>(input: &mut impl Read) -> Result<T, String> {
    let mut length = [0; 4];
    input.read_exact(&mut length).map_err(|_| "pipe_closed")?;
    let length = u32::from_le_bytes(length) as usize;
    if length == 0 || length > MAX_FRAME {
        return Err("frame_limit".into());
    }
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes).map_err(|_| "pipe_closed")?;
    serde_json::from_slice(&bytes).map_err(|_| "protocol_error".into())
}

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
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case", deny_unknown_fields)]
pub enum Event {
    Started {
        id: String,
    },
    Http {
        id: String,
        sequence: u32,
        url: String,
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

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HttpReply {
    pub sequence: u32,
    pub body: Option<String>,
    pub error: Option<String>,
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

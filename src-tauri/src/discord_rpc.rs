use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::sync::Mutex;

const DISCORD_CLIENT_ID: &str = "1577395996827193485";

pub struct DiscordRpc {
    pipe: Mutex<Option<File>>,
}

impl Default for DiscordRpc {
    fn default() -> Self {
        Self {
            pipe: Mutex::new(None),
        }
    }
}

fn write_frame(file: &mut File, opcode: u32, payload: &Value) -> std::io::Result<()> {
    let data = serde_json::to_vec(payload)?;
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&(data.len() as u32).to_le_bytes());
    file.write_all(&header)?;
    file.write_all(&data)?;
    file.flush()
}

fn read_frame(file: &mut File) -> std::io::Result<Vec<u8>> {
    let mut header = [0u8; 8];
    file.read_exact(&mut header)?;
    let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if len > 65536 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    let mut buf = vec![0u8; len];
    file.read_exact(&mut buf)?;
    Ok(buf)
}

fn connect_pipe() -> Option<File> {
    for i in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{i}");
        if let Ok(mut f) = OpenOptions::new().read(true).write(true).open(&path) {
            let handshake = json!({
                "v": 1,
                "client_id": DISCORD_CLIENT_ID
            });
            if write_frame(&mut f, 0, &handshake).is_ok() && read_frame(&mut f).is_ok() {
                return Some(f);
            }
        }
    }
    None
}

impl DiscordRpc {
    pub fn update(
        &self,
        enabled: bool,
        title: &str,
        artist: &str,
        art: &str,
        playing: bool,
        show_art: bool,
        show_time: bool,
        elapsed: f64,
        duration: f64,
    ) -> bool {
        let Ok(mut slot) = self.pipe.lock() else {
            return false;
        };
        if !enabled {
            if let Some(mut f) = slot.take() {
                let clear = json!({
                    "cmd": "SET_ACTIVITY",
                    "args": { "pid": std::process::id(), "activity": null },
                    "nonce": "clear"
                });
                let _ = write_frame(&mut f, 1, &clear);
            }
            return false;
        }
        if slot.is_none() {
            *slot = connect_pipe();
        }
        let Some(f) = slot.as_mut() else {
            return false;
        };
        let activity = if title.is_empty() {
            Value::Null
        } else {
            let state_line = if artist.is_empty() {
                "nodeshift.pw".to_string()
            } else if playing {
                artist.to_string()
            } else {
                format!("{artist} · Пауза")
            };
            let mut act = json!({
                "type": 2,
                "name": "nodeshift.pw",
                "details": title.chars().take(128).collect::<String>(),
                "state": state_line.chars().take(128).collect::<String>(),
                "details_url": "https://nodeshift.pw",
                "state_url": "https://nodeshift.pw",
                "buttons": [
                    {
                        "label": "Открыть nodeshift.pw",
                        "url": "https://nodeshift.pw"
                    }
                ]
            });
            if show_art && art.starts_with("https://") {
                act["assets"] = json!({
                    "large_image": art,
                    "large_text": "nodeshift.pw",
                    "large_url": "https://nodeshift.pw"
                });
            } else {
                act["assets"] = json!({
                    "large_text": "nodeshift.pw",
                    "large_url": "https://nodeshift.pw"
                });
            }
            if show_time && playing && duration > 1.0 && elapsed >= 0.0 {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let start = now.saturating_sub(elapsed as u64);
                let end = start + (duration as u64);
                act["timestamps"] = json!({ "start": start, "end": end });
            }
            act
        };
        let payload = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": activity
            },
            "nonce": format!("ns-{}", std::process::id())
        });
        if write_frame(f, 1, &payload).is_err() || read_frame(f).is_err() {
            *slot = None;
            return false;
        }
        true
    }
}

use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::Duration;
use url::Url;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const MANIFEST_URL: &str = "https://dl.nodeshift.pw/latest.json";

fn parse_ver(v: &str) -> (u32, u32, u32) {
    let cleaned = v.trim().trim_start_matches('v');
    let mut parts = cleaned.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_newer(remote: &str, current: &str) -> bool {
    parse_ver(remote) > parse_ver(current)
}

fn allowed_update_url(raw: &str) -> bool {
    let Ok(u) = Url::parse(raw) else { return false };
    u.scheme() == "https"
        && matches!(u.host_str(), Some("dl.nodeshift.pw" | "nodeshift.pw"))
        && u.username().is_empty()
        && u.password().is_none()
        && u.port().is_none()
}

fn build_client(proxy: &str, timeout: Duration) -> Result<Client, String> {
    let mut b = Client::builder().timeout(timeout);
    match proxy {
        "" => b = b.no_proxy(),
        "system" => (),
        custom => b = b.proxy(reqwest::Proxy::all(custom).map_err(|e| e.to_string())?),
    }
    b.build().map_err(|e| e.to_string())
}

pub fn check(proxy: &str) -> Result<Value, String> {
    let c = build_client(proxy, Duration::from_secs(10))?;
    let data: Value = c
        .get(MANIFEST_URL)
        .header("User-Agent", format!("NodeShiftMusic/{APP_VERSION}"))
        .send()
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .map_err(|e| e.to_string())?;
    let latest = data["version"].as_str().unwrap_or(APP_VERSION);
    let url = data["url"].as_str().unwrap_or("");
    let notes = data["notes"].as_str().unwrap_or("");
    let available = is_newer(latest, APP_VERSION) && allowed_update_url(url);
    Ok(json!({
        "current": APP_VERSION,
        "latest": latest,
        "available": available,
        "url": if available { url } else { "" },
        "notes": notes
    }))
}

pub fn install(app: &tauri::AppHandle, url: &str, proxy: &str) -> Result<(), String> {
    if !allowed_update_url(url) {
        return Err("Недопустимый адрес обновления".into());
    }
    let c = build_client(proxy, Duration::from_secs(120))?;
    let bytes = c
        .get(url)
        .header("User-Agent", format!("NodeShiftMusic/{APP_VERSION}"))
        .send()
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .bytes()
        .map_err(|e| e.to_string())?;
    if bytes.len() < 1_000_000 || &bytes[0..2] != b"MZ" {
        return Err("Файл обновления повреждён".into());
    }
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let temp_dir = std::env::temp_dir();
    let staged = temp_dir.join("nodeshift-update.exe");
    fs::write(&staged, &bytes).map_err(|e| e.to_string())?;

    let script = temp_dir.join("nodeshift-apply-update.cmd");
    let pid = std::process::id();
    let mut f = fs::File::create(&script).map_err(|e| e.to_string())?;
    writeln!(f, "@echo off").map_err(|e| e.to_string())?;
    writeln!(f, ":wait").map_err(|e| e.to_string())?;
    writeln!(
        f,
        "tasklist /FI \"PID eq {pid}\" 2>NUL | find /I \"{pid}\" >NUL && (timeout /t 1 /nobreak >NUL & goto wait)"
    )
    .map_err(|e| e.to_string())?;
    writeln!(
        f,
        "move /Y \"{}\" \"{}\"",
        staged.display(),
        current_exe.display()
    )
    .map_err(|e| e.to_string())?;
    writeln!(f, "start \"\" \"{}\"", current_exe.display()).map_err(|e| e.to_string())?;
    writeln!(f, "del \"%~f0\"").map_err(|e| e.to_string())?;
    drop(f);

    Command::new("cmd.exe")
        .args(["/C", &script.to_string_lossy()])
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_versions() {
        assert!(is_newer("0.2.1", "0.2.0"));
        assert!(is_newer("1.0.0", "0.9.9"));
        assert!(!is_newer("0.2.0", "0.2.0"));
        assert!(!is_newer("0.1.9", "0.2.0"));
    }
    #[test]
    fn validates_update_urls() {
        assert!(allowed_update_url(
            "https://dl.nodeshift.pw/nodeshift.pw.exe"
        ));
        assert!(allowed_update_url("https://nodeshift.pw/nodeshift.pw.exe"));
        assert!(!allowed_update_url(
            "http://dl.nodeshift.pw/nodeshift.pw.exe"
        ));
        assert!(!allowed_update_url("https://evil.com/nodeshift.pw.exe"));
    }
}

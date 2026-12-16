use crate::Services;
use futures_util::{SinkExt, StreamExt};
use std::{io, sync::Mutex, time::Duration};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    Manager, PhysicalPosition, PhysicalSize, Webview, WebviewUrl,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    task::{JoinHandle, JoinSet},
    time::timeout,
};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};
use url::Url;

const LABEL: &str = "music-player";
const EDGE: &str = "wss://cdnl.nodeshift.pw/music/player";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const MAX_CLIENTS: usize = 64;
const PROVIDERS: [&str; 5] = [
    "deezer.com",
    "soundcloud.com",
    "dzcdn.net",
    "sndcdn.com",
    "media-streaming.soundcloud.cloud",
];
type BoxError = Box<dyn std::error::Error + Send + Sync>;

fn belongs(host: &str, domain: &str) -> bool {
    host == domain || host.strip_suffix(domain).is_some_and(|s| s.ends_with('.'))
}
fn target(line: &str) -> Option<&str> {
    let mut tokens = line.split_ascii_whitespace();
    if tokens.next()? != "CONNECT" {
        return None;
    }
    let host = tokens.next()?.strip_suffix(":443")?;
    if !matches!(tokens.next()?, "HTTP/1.1" | "HTTP/1.0")
        || tokens.next().is_some()
        || host.len() > 253
        || !host
            .split('.')
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
    {
        return None;
    }
    PROVIDERS.iter().any(|d| belongs(host, d)).then_some(host)
}

// The browser owns the TLS session with the provider. Only the outer socket
// authenticates to NodeShift, so its header cannot reach the music site.
async fn handle(mut client: TcpStream, session: &str) -> Result<(), BoxError> {
    let mut header = String::new();
    timeout(Duration::from_secs(5), async {
        let mut reader = BufReader::new((&mut client).take(8192));
        while !header.ends_with("\r\n\r\n") {
            if reader.read_line(&mut header).await? == 0 {
                return Err(io::Error::from(io::ErrorKind::UnexpectedEof));
            }
        }
        Ok::<_, io::Error>(())
    })
    .await??;
    let Some(host) = target(header.lines().next().unwrap_or_default()) else {
        client
            .write_all(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
            .await?;
        return Ok(());
    };
    let mut req = format!("{EDGE}?host={host}").into_client_request()?;
    req.headers_mut()
        .insert("authorization", format!("Bearer {session}").parse()?);
    let Ok(Ok((mut socket, _))) = timeout(CONNECT_TIMEOUT, connect_async(req)).await else {
        client
            .write_all(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")
            .await?;
        return Ok(());
    };
    client.set_nodelay(true)?;
    client
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .await?;
    let mut buf = [0; 16384];
    loop {
        tokio::select! {
        n=client.read(&mut buf)=>{let n=n?; if n==0{break} socket.send(Message::binary(buf[..n].to_vec())).await?;}
        msg=socket.next()=>match msg{
        Some(Ok(Message::Binary(data)))=>client.write_all(&data).await?,
        Some(Ok(Message::Ping(_)))=>socket.flush().await?,
        Some(Ok(Message::Pong(_)))=>{},
        _=>break,
        }
        }
    }
    Ok(())
}

#[derive(Default)]
pub struct Transport {
    task: Mutex<Option<JoinHandle<()>>>,
    profile: Mutex<String>,
}
#[tauri::command]
pub async fn music_transport(
    webview: Webview,
    state: tauri::State<'_, Transport>,
    services: tauri::State<'_, Services>,
    session: String,
    profile: Option<String>,
) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Нет доступа".into());
    }
    let (listener, addr) = if session.is_empty() {
        (None, String::new())
    } else {
        if services.api != "https://api.nodeshift.pw"
            || session.len() != 48
            || !session.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("Войдите в NodeShift".into());
        }
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let addr = format!(
            "http://{}",
            listener.local_addr().map_err(|e| e.to_string())?
        );
        (Some(listener), addr)
    };
    let account = profile.unwrap_or_default();
    let slot = if account.is_empty() {
        String::from("guest")
    } else {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut hasher = DefaultHasher::new();
        account.hash(&mut hasher);
        format!("user-{:016x}", hasher.finish())
    };
    *state.profile.lock().map_err(|_| "Профиль занят")? = slot;
    let mut running = state.task.lock().map_err(|_| "Сеть занята")?;
    if let Some(task) = running.take() {
        task.abort()
    }
    *services.settings.music.lock().map_err(|_| "Сеть занята")? = addr;
    if let Some(listener) = listener {
        *running = Some(tokio::spawn(async move {
            let mut jobs = JoinSet::new();
            loop {
                tokio::select! {
                Some(_)=jobs.join_next(),if !jobs.is_empty()=>{},
                result=listener.accept(),if jobs.len()<MAX_CLIENTS=>{
                let Ok((client,_))=result else{break};
                let session=session.clone();
                jobs.spawn(async move{let _=handle(client,&session).await;});
                }
                }
            }
        }));
    }
    Ok(())
}

fn player_domain(url: &Url) -> Option<&'static str> {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    match url.host_str()? {
        "www.deezer.com" | "deezer.com" | "account.deezer.com" => Some("deezer.com"),
        "soundcloud.com" | "www.soundcloud.com" | "secure.soundcloud.com" | "m.soundcloud.com" => {
            Some("soundcloud.com")
        }
        _ => None,
    }
}
#[tauri::command]
pub async fn music_panel(
    webview: Webview,
    services: tauri::State<'_, Services>,
    action: String,
    link: Option<String>,
    bounds: Option<[i32; 4]>,
) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Нет доступа".into());
    }
    let app = webview.app_handle();
    let current = app.get_webview(LABEL);
    if action == "close" || action == "hide" {
        if let Some(view) = current {
            if action == "close" {
                view.close()
            } else {
                view.hide()
            }
            .map_err(|e| e.to_string())?
        }
        return Ok(());
    }
    let [x, y, w, h] = bounds.ok_or("Нет размера")?;
    if x < 0 || y < 0 || !(1..=24000).contains(&w) || !(1..=16000).contains(&h) {
        return Err("Размер окна".into());
    }
    let position = PhysicalPosition::new(x, y);
    let size = PhysicalSize::new(w as u32, h as u32);
    if action == "bounds" {
        if let Some(view) = current {
            view.set_bounds(tauri::Rect {
                position: position.into(),
                size: size.into(),
            })
            .map_err(|e| e.to_string())?;
            view.show().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if action != "open" && action != "track" {
        return Err("Неизвестная команда".into());
    }
    let url = Url::parse(&link.unwrap_or_default()).map_err(|_| "Проверьте ссылку")?;
    let domain = player_domain(&url).ok_or("Неизвестная площадка")?;
    let widget = action == "track" && domain == "soundcloud.com";
    let url = if widget {
        let mut local = Url::parse(&format!("{}/soundcloud.html", services.catalog))
            .map_err(|_| "Плеер недоступен")?;
        let encoded = url::form_urlencoded::byte_serialize(url.as_str().as_bytes())
            .collect::<String>()
            .replace('+', "%20");
        local.set_fragment(Some(&encoded));
        local
    } else {
        url
    };
    let initial = url.clone();
    if let Some(view) = current {
        view.close().map_err(|e| e.to_string())?
    }
    let proxy = services
        .settings
        .music
        .lock()
        .map_err(|_| "Сеть занята")?
        .clone();
    let slot = app
        .state::<Transport>()
        .profile
        .lock()
        .map_err(|_| "Профиль занят")?
        .clone();
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("players")
        .join(&slot)
        .join(if proxy.is_empty() {
            "direct"
        } else {
            "frankfurt"
        })
        .join(domain);
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .data_directory(folder)
        .on_navigation(move |url| {
            if widget {
                url == &initial
                    || (url.origin().ascii_serialization() == "https://w.soundcloud.com"
                        && url.path() == "/player/")
            } else {
                player_domain(url) == Some(domain)
            }
        })
        .on_new_window(|_, _| NewWindowResponse::Deny);
    if slot == "guest" {
        builder = builder.incognito(true);
    }
    if !proxy.is_empty() {
        builder = builder.proxy_url(Url::parse(&proxy).map_err(|_| "Проверьте адрес")?);
    }
    let view = webview
        .window()
        .add_child(builder, position, size)
        .map_err(|e| e.to_string())?;
    if action == "track" {
        view.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Keep remote players outside Tauri capabilities. Only the main UI may request
// a small, fixed set of playback actions and read the resulting transport state.
#[tauri::command]
pub async fn music_control(
    webview: Webview,
    services: tauri::State<'_, Services>,
    command: String,
    value: f64,
    track: String,
    expected: f64,
) -> Result<serde_json::Value, String> {
    if webview.label() != "main"
        || !matches!(
            command.as_str(),
            "start" | "poll" | "play" | "pause" | "seek" | "volume"
        )
        || !value.is_finite()
        || !(0.0..=86400.0).contains(&value)
        || !expected.is_finite()
    {
        return Err("Недоступная команда".into());
    }
    let Some(view) = webview.app_handle().get_webview(LABEL) else {
        return Ok(serde_json::Value::Null);
    };
    let url = view.url().map_err(|e| e.to_string())?;
    let js = if let Some(id) = track.strip_prefix("dz:") {
        if id.is_empty()
            || !id.bytes().all(|b| b.is_ascii_digit())
            || player_domain(&url) != Some("deezer.com")
        {
            return Ok(serde_json::Value::Null);
        }
        format!(
            "({})(\"{}\",{},\"{}\",{})",
            include_str!("deezer-control.js")
                .trim()
                .trim_end_matches(';'),
            command,
            value,
            id,
            expected
        )
    } else if track.starts_with("sc:")
        && url
            .as_str()
            .starts_with(&format!("{}/soundcloud.html#", services.catalog))
    {
        format!("window.musicControl?.(\"{}\",{})", command, value)
    } else {
        return Ok(serde_json::Value::Null);
    };
    let (tx, mut rx) = tokio::sync::mpsc::channel(1);
    view.eval_with_callback(js, move |result| {
        if result.len() < 8192 {
            let _ = tx.try_send(result);
        }
    })
    .map_err(|e| e.to_string())?;
    let Ok(Some(raw)) = timeout(Duration::from_secs(2), rx.recv()).await else {
        return Ok(serde_json::Value::Null);
    };
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}
// A search in the official SoundCloud site can navigate in place without
// a full page load. Return only a public track path, never query parameters.
#[tauri::command]
pub async fn music_selection(webview: Webview) -> Option<String> {
    if webview.label() != "main" {
        return None;
    }
    let view = webview.app_handle().get_webview(LABEL)?;
    let url = view.url().ok()?;
    if player_domain(&url) != Some("soundcloud.com") || url.host_str() != Some("soundcloud.com") {
        return None;
    }
    let path = url.path().trim_matches('/');
    let (artist, title) = path.split_once('/')?;
    if [
        "you", "search", "settings", "messages", "discover", "stream", "stations", "upload",
        "charts",
    ]
    .contains(&artist)
        || [
            "likes",
            "tracks",
            "reposts",
            "sets",
            "albums",
            "popular-tracks",
        ]
        .contains(&title)
        || ![artist, title].iter().all(|v| {
            !v.is_empty()
                && v.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        })
    {
        return None;
    }
    Some(format!("https://soundcloud.com/{path}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoped_player() {
        for host in [
            "www.deezer.com",
            "sndcdn.com",
            "account.deezer.com",
            "api-v2.soundcloud.com",
            "playback.media-streaming.soundcloud.cloud",
            "e-cdns.dzcdn.net",
        ] {
            assert_eq!(target(&format!("CONNECT {host}:443 HTTP/1.1")), Some(host));
        }
        for raw in [
            "CONNECT 127.0.0.1:443 HTTP/1.1",
            "GET / HTTP/1.1",
            "CONNECT www.deezer.com:80 HTTP/1.1",
            "CONNECT xxdeezer.com:443 HTTP/1.1",
            "CONNECT test@www.deezer.com:443 HTTP/1.1",
            "CONNECT deezer.com.evil.org:443 HTTP/1.1",
        ] {
            assert_eq!(target(raw), None);
        }
        for url in [
            "https://foo@www.deezer.com/",
            "http://www.deezer.com/",
            "https://www.deezer.com.example.com",
            "https://tauri.localhost/",
        ] {
            assert!(player_domain(&Url::parse(url).unwrap()).is_none());
        }
    }
}

mod catalog;
#[cfg(desktop)]
mod discord_rpc;
#[cfg(desktop)]
mod music;
#[cfg(desktop)]
mod updater;

use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::Manager;
use url::Url;

#[cfg(desktop)]
use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
};
#[cfg(all(desktop, windows))]
use std::os::windows::process::CommandExt;
#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, WebviewUrl, WebviewWindowBuilder,
};

#[cfg(desktop)]
struct TrayControls {
    title: MenuItem<tauri::Wry>,
    toggle: MenuItem<tauri::Wry>,
    favorite: MenuItem<tauri::Wry>,
    previous: MenuItem<tauri::Wry>,
    next: MenuItem<tauri::Wry>,
    hide: std::sync::atomic::AtomicBool,
}

#[cfg(desktop)]
#[tauri::command]
fn update_tray(
    app: tauri::AppHandle,
    tray: tauri::State<TrayControls>,
    title: String,
    active: bool,
    liked: bool,
    logged: bool,
    hide: bool,
) {
    tray.hide
        .store(logged && hide, std::sync::atomic::Ordering::Relaxed);
    let playing = !title.is_empty();
    let label = if playing {
        title.chars().take(105).collect::<String>()
    } else {
        "nodeshift.pw".to_string()
    };
    let _ = tray.title.set_text(label.replace('&', "&&"));
    let _ = tray.toggle.set_text(if active {
        "Пауза"
    } else if playing {
        "Продолжить"
    } else {
        "Моя волна"
    });
    let _ = tray.toggle.set_enabled(logged);
    let _ = tray.favorite.set_enabled(playing);
    let _ = tray.previous.set_enabled(playing);
    let _ = tray.next.set_enabled(playing);
    let _ = tray.favorite.set_text(if liked {
        "Убрать из любимых"
    } else {
        "В любимые"
    });
    if let Some(icon) = app.tray_by_id("player") {
        let _ = icon.set_tooltip(Some(label));
    }
}

pub(crate) struct Services {
    api: String,
    catalog: String,
    settings: catalog::Settings,
    #[cfg(desktop)]
    _child: Mutex<Option<Child>>,
}

#[tauri::command]
fn endpoints(s: tauri::State<Services>) -> Value {
    json!({"api": s.api, "catalog": s.catalog})
}

#[tauri::command]
fn playing(s: tauri::State<Services>, title: String, artist: String, compact: bool, hide: bool) {
    if let Ok(mut now) = s.settings.now.lock() {
        *now = json!([title, artist, compact, hide])
    }
}

#[tauri::command]
fn proxy(s: tauri::State<Services>, address: String) -> Result<(), String> {
    if !address.is_empty() && address != "system" {
        let u = Url::parse(&address).map_err(|_| "Проверьте адрес")?;
        if !matches!(u.scheme(), "http" | "https")
            || u.host().is_none()
            || !u.username().is_empty()
            || u.password().is_some()
        {
            return Err("Нужен адрес HTTP или HTTPS без пароля".into());
        }
    }
    *s.settings.proxy.lock().map_err(|_| "Прокси занят")? = address;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn focus_window(app: tauri::AppHandle) {
    show(&app);
}

#[cfg(desktop)]
#[tauri::command]
fn register_login(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_deep_link::DeepLinkExt;
    app.deep_link()
        .register("nodeshiftpw")
        .map_err(|e| e.to_string())
}

#[cfg(desktop)]
#[tauri::command]
fn check_update(s: tauri::State<Services>) -> Result<Value, String> {
    let proxy = s
        .settings
        .proxy
        .lock()
        .map(|p| p.clone())
        .unwrap_or_default();
    updater::check(&proxy)
}

#[cfg(desktop)]
#[tauri::command]
fn install_update(
    app: tauri::AppHandle,
    s: tauri::State<Services>,
    url: String,
) -> Result<(), String> {
    let proxy = s
        .settings
        .proxy
        .lock()
        .map(|p| p.clone())
        .unwrap_or_default();
    updater::install(&app, &url, &proxy)
}

#[cfg(desktop)]
#[tauri::command]
fn discord_presence(
    rpc: tauri::State<discord_rpc::DiscordRpc>,
    enabled: bool,
    title: String,
    artist: String,
    art: String,
    playing: bool,
    show_art: bool,
    show_time: bool,
    elapsed: f64,
    duration: f64,
) -> bool {
    rpc.update(
        enabled, &title, &artist, &art, playing, show_art, show_time, elapsed, duration,
    )
}

#[cfg(desktop)]
#[tauri::command]
fn external(link: String) -> Result<(), String> {
    let u = Url::parse(&link).map_err(|_| "Некорректная ссылка")?;
    let host = u.host_str().unwrap_or("");
    let allowed = matches!(
        host,
        "oauth.nodeshift.pw"
            | "music.apple.com"
            | "commons.wikimedia.org"
            | "youtu.be"
            | "youtube.com"
            | "music.youtube.com"
            | "deezer.com"
            | "soundcloud.com"
            | "open.spotify.com"
            | "music.yandex.ru"
            | "vk.com"
            | "www.youtube.com"
            | "www.deezer.com"
            | "archive.org"
            | "bandcamp.com"
    ) || host.ends_with(".bandcamp.com");
    if !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some()
        || u.scheme() != "https"
        || !allowed
    {
        return Err("Неизвестный сервис".into());
    }
    open::that(u.as_str()).map_err(|e| e.to_string())
}

#[cfg(desktop)]
#[tauri::command]
async fn provider_window(app: tauri::AppHandle, link: String) -> Result<(), String> {
    let url = Url::parse(&link).map_err(|_| "Некорректная ссылка")?;
    let domain = url.host_str().unwrap_or("").to_string();
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(
            domain.as_str(),
            "www.deezer.com"
                | "open.spotify.com"
                | "soundcloud.com"
                | "vk.com"
                | "bandcamp.com"
                | "music.yandex.ru"
                | "music.apple.com"
                | "music.youtube.com"
                | "www.youtube.com"
        )
    {
        return Err("Неизвестная площадка".into());
    }
    let label = format!("music-{}", domain.replace('.', "-"));
    if let Some(window) = app.get_webview_window(&label) {
        window.navigate(url).map_err(|e| e.to_string())?;
        let _ = window.unminimize();
        return window.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
        .title(format!("nodeshift.pw · {domain}"))
        .inner_size(1080., 740.)
        .on_navigation(move |next| {
            let host = next.host_str().unwrap_or("");
            next.scheme() == "https"
                && next.port().is_none()
                && next.username().is_empty()
                && next.password().is_none()
                && (host == domain || (domain == "bandcamp.com" && host.ends_with(".bandcamp.com")))
        })
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
async fn overlay(
    app: tauri::AppHandle,
    width: f64,
    height: f64,
    position: u8,
    enabled: bool,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("overlay") {
        window.destroy().map_err(|e| e.to_string())?
    }
    if !enabled {
        return Ok(());
    }
    let monitor = app
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("Монитор не найден")?;
    let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
    let x = (size.width - width - 32.) * f64::from(position % 3) / 2. + 16.;
    let y = (size.height - height - 80.) * f64::from(position / 3) / 2. + 16.;
    WebviewWindowBuilder::new(
        &app,
        "overlay",
        WebviewUrl::App("index.html#overlay".into()),
    )
    .title("nodeshift.pw · Оверлей")
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .transparent(true)
    .inner_size(width, height)
    .position(x, y)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
fn update_tray() {}
#[cfg(mobile)]
#[tauri::command]
fn focus_window() {}
#[cfg(mobile)]
#[tauri::command]
fn register_login() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
fn check_update() -> Result<Value, String> {
    Ok(json!({"available": false, "current": env!("CARGO_PKG_VERSION")}))
}
#[cfg(mobile)]
#[tauri::command]
fn install_update() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
fn discord_presence() -> bool {
    false
}
#[cfg(mobile)]
#[tauri::command]
fn external() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
fn provider_window() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
fn overlay() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
fn music_panel() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
fn music_control() -> Result<Value, String> {
    Ok(Value::Null)
}
#[cfg(mobile)]
#[tauri::command]
fn music_selection() -> Option<String> {
    None
}
#[cfg(mobile)]
#[tauri::command]
fn music_transport() -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
fn services() -> Result<Services, Box<dyn std::error::Error>> {
    let mut child = None;
    let api = if let Ok(remote) = std::env::var("NODESHIFT_API") {
        let url = Url::parse(&remote)?;
        if url.scheme() != "https" && url.host_str() != Some("127.0.0.1") {
            return Err("NODESHIFT_API requires HTTPS".into());
        }
        remote.trim_end_matches('/').to_owned()
    } else if std::env::var_os("NODESHIFT_DATA").is_none()
        && std::env::var_os("NODESHIFT_LOCAL").is_none()
    {
        "https://api.nodeshift.pw".to_string()
    } else {
        let mut cmd =
            Command::new(std::env::current_exe()?.with_file_name("nodeshift-server.exe"));
        cmd.arg("--child")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let mut proc = cmd.spawn()?;
        let mut addr = String::new();
        BufReader::new(proc.stdout.take().ok_or("API stdout")?).read_line(&mut addr)?;
        if !addr.starts_with("http://127.0.0.1:") {
            return Err("API startup failed".into());
        }
        child = Some(proc);
        addr.trim().to_owned()
    };
    let settings = catalog::Settings::default();
    let catalog = catalog::serve(settings.clone(), false).map_err(|e| e.to_string())?;
    Ok(Services {
        api,
        catalog,
        settings,
        _child: Mutex::new(child),
    })
}

#[cfg(mobile)]
fn services() -> Result<Services, Box<dyn std::error::Error>> {
    let settings = catalog::Settings::default();
    let catalog = catalog::serve(settings.clone(), false).map_err(|e| e.to_string())?;
    Ok(Services {
        api: "https://api.nodeshift.pw".to_string(),
        catalog,
        settings,
    })
}

#[cfg(desktop)]
fn show(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(desktop)]
    if std::env::args().nth(1).as_deref() == Some("--catalog") {
        if catalog::serve(Default::default(), true).is_ok() {
            std::thread::park()
        }
        return;
    }

    #[cfg(desktop)]
    {
        tauri::Builder::default()
            .plugin(tauri_plugin_single_instance::init(|app, args, _| {
                show(app);
                for arg in args {
                    if arg.starts_with("nodeshiftpw://login?") && arg.len() < 160 {
                        let _ = app.emit_to("main", "login-return", arg);
                    }
                }
            }))
            .plugin(tauri_plugin_deep_link::init())
            .plugin(tauri_plugin_autostart::Builder::new().build())
            .setup(|app| {
                app.manage(services()?);
                app.manage(music::Transport::default());
                app.manage(discord_rpc::DiscordRpc::default());
                let restore =
                    MenuItem::with_id(app, "restore", "Открыть nodeshift.pw", true, None::<&str>)?;
                let quit = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
                let title = MenuItem::with_id(app, "track", "nodeshift.pw", false, None::<&str>)?;
                let previous =
                    MenuItem::with_id(app, "previous", "Предыдущий трек", false, None::<&str>)?;
                let toggle = MenuItem::with_id(app, "toggle", "Моя волна", false, None::<&str>)?;
                let next = MenuItem::with_id(app, "next", "Следующий трек", false, None::<&str>)?;
                let favorite =
                    MenuItem::with_id(app, "favorite", "В любимые", false, None::<&str>)?;
                let sep = tauri::menu::PredefinedMenuItem::separator(app)?;
                let menu = Menu::with_items(
                    app,
                    &[
                        &title, &previous, &toggle, &next, &favorite, &sep, &restore, &quit,
                    ],
                )?;
                app.manage(TrayControls {
                    title,
                    previous,
                    toggle,
                    next,
                    favorite,
                    hide: false.into(),
                });
                TrayIconBuilder::with_id("player")
                    .icon(app.default_window_icon().ok_or("Icon")?.clone())
                    .tooltip("nodeshift.pw")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "quit" => app.exit(0),
                        "restore" => show(app),
                        action => {
                            let _ = app.emit_to("main", "tray-action", action);
                        }
                    })
                    .on_tray_icon_event(|tray, event| {
                        if matches!(
                            event,
                            tauri::tray::TrayIconEvent::Click {
                                button: tauri::tray::MouseButton::Left,
                                button_state: tauri::tray::MouseButtonState::Up,
                                ..
                            }
                        ) {
                            show(tray.app_handle())
                        }
                    })
                    .build(app)?;
                Ok(())
            })
            .on_window_event(|w, e| {
                if w.label() == "main" {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        if w.state::<TrayControls>()
                            .hide
                            .load(std::sync::atomic::Ordering::Relaxed)
                        {
                            api.prevent_close();
                            let _ = w.hide();
                        }
                    }
                }
                if w.label() == "main" && matches!(e, tauri::WindowEvent::Destroyed) {
                    w.app_handle().exit(0)
                }
            })
            .invoke_handler(tauri::generate_handler![
                endpoints,
                music::music_panel,
                music::music_control,
                music::music_selection,
                music::music_transport,
                register_login,
                playing,
                overlay,
                external,
                provider_window,
                proxy,
                update_tray,
                discord_presence,
                check_update,
                install_update,
                focus_window
            ])
            .run(tauri::generate_context!())
            .expect("nodeshift.pw startup");
    }

    #[cfg(mobile)]
    {
        tauri::Builder::default()
            .setup(|app| {
                app.manage(services()?);
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                endpoints,
                music_panel,
                music_control,
                music_selection,
                music_transport,
                register_login,
                playing,
                overlay,
                external,
                provider_window,
                proxy,
                update_tray,
                discord_presence,
                check_update,
                install_update,
                focus_window
            ])
            .run(tauri::generate_context!())
            .expect("nodeshift.pw mobile startup");
    }
}

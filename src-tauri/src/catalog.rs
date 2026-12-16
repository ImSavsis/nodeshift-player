use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::{
    collections::{HashMap, HashSet},
    io::Read,
    time::{Duration, Instant},
};
use tiny_http::{Header, Response, Server};
use url::Url;

const TIMEOUT: Duration = Duration::from_secs(18);
const MAX_STREAM_BYTES: u64 = 256 * 1024 * 1024;
const STREAM_CACHE_TTL: Duration = Duration::from_secs(900);
const SC_CLIENT_ID_TTL: Duration = Duration::from_secs(21600);

const OBS: &str = r#"<!doctype html><meta charset="utf-8"><style>body{color:white;font:18px system-ui;margin:0}main{display:inline-grid;background:#090909eb;border-radius:20px;gap:4px;padding:14px 22px}small{color:#bbb}main:empty,main[hidden]{display:none}</style><main></main><script>async function tick(){let el=document.querySelector('main');try{let [title,artist,compact,hide]=await(await fetch('now')).json();el.hidden=hide||!title;el.style.fontSize=compact?'13px':'18px';let b=document.createElement('b'),s=document.createElement('small');b.textContent=title;s.textContent=artist;el.replaceChildren(b,s)}catch{el.hidden=true}}tick();setInterval(tick,1000)</script>"#;

#[derive(Clone)]
pub struct Settings {
    pub now: Arc<Mutex<Value>>,
    pub proxy: Arc<Mutex<String>>,
    pub music: Arc<Mutex<String>>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            now: Arc::new(Mutex::new(Value::Null)),
            proxy: Arc::new(Mutex::new(String::from("system"))),
            music: Arc::new(Mutex::new(String::new())),
        }
    }
}

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn client(proxy: &str) -> Result<Client> {
    let mut builder = Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(5));
    match proxy {
        "" => builder = builder.no_proxy(),
        "system" => (),
        custom => builder = builder.proxy(reqwest::Proxy::all(custom)?),
    }
    Ok(builder.build()?)
}

#[derive(Clone)]
struct CachedStream {
    url: String,
    mime: String,
    hls: bool,
    m3u8: Option<String>,
    expires: Instant,
    title: Option<String>,
    artist: Option<String>,
    art: Option<String>,
    duration: Option<u64>,
}

#[derive(Default)]
struct StreamHints {
    artist: String,
    title: String,
    duration: u64,
    link: String,
}

#[derive(Default)]
struct Catalog {
    transport: Mutex<Option<(String, Client)>>,
    streams: Mutex<HashMap<String, CachedStream>>,
    sc_client_id: Mutex<Option<(String, Instant)>>,
    sc_tracks: Mutex<HashMap<String, (Value, Instant)>>,
    hls_segs: Arc<Mutex<HashMap<String, (String, Vec<u8>, Instant)>>>,
}

fn parse_duration_text(text: &str) -> Option<u64> {
    let parts: Vec<&str> = text.trim().split(':').collect();
    if parts.len() == 2 {
        let m: u64 = parts[0].parse().ok()?;
        let s: u64 = parts[1].parse().ok()?;
        Some(m * 60 + s)
    } else if parts.len() == 3 {
        let h: u64 = parts[0].parse().ok()?;
        let m: u64 = parts[1].parse().ok()?;
        let s: u64 = parts[2].parse().ok()?;
        Some(h * 3600 + m * 60 + s)
    } else {
        None
    }
}

fn collect_ytm_tracks(node: &Value, out: &mut Vec<Value>, seen: &mut HashSet<String>) {
    match node {
        Value::Object(map) => {
            if let Some(renderer) = map.get("musicResponsiveListItemRenderer") {
                let mut vid = renderer
                    .pointer("/playlistItemData/videoId")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_owned());
                if vid.is_none() {
                    if let Some(cols) = renderer.get("flexColumns").and_then(|v| v.as_array()) {
                        for col in cols {
                            if let Some(runs) = col
                                .pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs")
                                .and_then(|v| v.as_array())
                            {
                                for run in runs {
                                    if let Some(v) = run
                                        .pointer("/navigationEndpoint/watchEndpoint/videoId")
                                        .and_then(|v| v.as_str())
                                    {
                                        vid = Some(v.to_owned());
                                        break;
                                    }
                                }
                            }
                            if vid.is_some() {
                                break;
                            }
                        }
                    }
                }
                if let Some(video_id) = vid {
                    if video_id.len() == 11 && seen.insert(video_id.clone()) {
                        let cols = renderer
                            .get("flexColumns")
                            .and_then(|v| v.as_array())
                            .cloned()
                            .unwrap_or_default();
                        let title = cols
                            .first()
                            .and_then(|c| {
                                c.pointer(
                                    "/musicResponsiveListItemFlexColumnRenderer/text/runs/0/text",
                                )
                            })
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_owned();
                        let mut artist = String::new();
                        let mut album = String::new();
                        let mut duration: u64 = 0;
                        if let Some(runs) = cols
                            .get(1)
                            .and_then(|c| {
                                c.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs")
                            })
                            .and_then(|v| v.as_array())
                        {
                            let mut parts: Vec<String> = Vec::new();
                            for run in runs {
                                if let Some(t) = run.get("text").and_then(|v| v.as_str()) {
                                    let trimmed = t.trim();
                                    if trimmed.is_empty()
                                        || trimmed == "•"
                                        || trimmed == "·"
                                        || trimmed == "Song"
                                        || trimmed == "Трек"
                                        || trimmed == "Видео"
                                        || trimmed == "Video"
                                    {
                                        continue;
                                    }
                                    if let Some(d) = parse_duration_text(trimmed) {
                                        duration = d;
                                    } else if !trimmed.contains("views")
                                        && !trimmed.contains("просмотр")
                                        && !trimmed.contains("plays")
                                        && !trimmed.contains("прослуш")
                                    {
                                        parts.push(trimmed.to_owned());
                                    }
                                }
                            }
                            if let Some(first) = parts.first() {
                                artist = first.clone();
                            }
                            if parts.len() > 1 {
                                album = parts.last().cloned().unwrap_or_default();
                            }
                        }
                        let art = renderer
                            .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
                            .and_then(|v| v.as_array())
                            .and_then(|arr| arr.last())
                            .and_then(|t| t.get("url"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_owned();
                        if !title.is_empty() {
                            if artist.is_empty() {
                                artist = "YouTube Music".to_owned();
                            }
                            out.push(json!({
                                "ID": format!("ytm:{video_id}"),
                                "Title": title,
                                "Artist": artist,
                                "Album": album,
                                "duration": duration,
                                "art": art,
                            }));
                        }
                    }
                }
            }
            for v in map.values() {
                if out.len() >= 25 {
                    return;
                }
                collect_ytm_tracks(v, out, seen);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                if out.len() >= 25 {
                    return;
                }
                collect_ytm_tracks(v, out, seen);
            }
        }
        _ => {}
    }
}

impl Catalog {
    fn transport(&self, proxy: &str) -> Result<Client> {
        let mut slot = self.transport.lock().map_err(|_| "transport")?;
        if let Some((p, c)) = &*slot {
            if p == proxy {
                return Ok(c.clone());
            }
        }
        let c = client(proxy)?;
        *slot = Some((proxy.to_owned(), c.clone()));
        Ok(c)
    }

    fn ytm_search(&self, c: &Client, query: &str) -> Result<Vec<Value>> {
        let body = json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": "1.20250101.01.00",
                    "hl": "ru",
                    "gl": "RU"
                }
            },
            "query": query, "params":"EgWKAQIIAWoKEAkQBRAKEAMQBA=="
        });
        let data: Value = c
            .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
            .json(&body)
            .send()?
            .error_for_status()?
            .json()?;
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        collect_ytm_tracks(&data, &mut out, &mut seen);
        Ok(out)
    }

    fn youtube_search(&self, c: &Client, q: &str) -> Result<Vec<Value>> {
        let html = c
            .get("https://www.youtube.com/results")
            .query(&[("search_query", q)])
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
            .send()?
            .error_for_status()?
            .text()?;
        let (_, body) = html
            .split_once("var ytInitialData = ")
            .ok_or("no youtube results")?;
        let data = serde_json::Deserializer::from_str(body)
            .into_iter::<Value>()
            .next()
            .ok_or("no data")??;
        let sections=data.pointer("/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents")
        .and_then(Value::as_array).ok_or("no search sections")?;
        Ok(sections.iter().filter_map(|s|s.pointer("/itemSectionRenderer/contents")?.as_array()).flatten()
        .filter_map(|item|{
            let v=&item["videoRenderer"];
            let id=v["videoId"].as_str()?;
            let title=v.pointer("/title/runs/0/text")?.as_str()?;
            let duration=parse_duration_text(v.pointer("/lengthText/simpleText")?.as_str()?)?;
            let artist=v.pointer("/ownerText/runs/0/text")?.as_str()?;
            let art=v.pointer("/thumbnail/thumbnails")?.as_array()?.last()?.get("url")?.as_str()?;
            Some(json!({"ID":format!("yt:{id}"),"Title":title,"Artist":artist,"Album":"YouTube","duration":duration,"art":art}))
        }).take(25).collect())
    }

    fn yandex_search(&self, c: &Client, q: &str) -> Result<Vec<Value>> {
        let data: Value = c
            .get("https://api.music.yandex.net/search")
            .query(&[("text", q), ("type", "track"), ("page", "0")])
            .send()?
            .error_for_status()?
            .json()?;
        let items = data
            .pointer("/result/tracks/results")
            .and_then(Value::as_array)
            .ok_or("no tracks")?;
        Ok(items.iter().filter_map(|item|{
            let id=item["id"].as_u64()?;
            let title=item["title"].as_str()?;
            let artist=item.pointer("/artists/0/name")?.as_str()?;
            let album=item.pointer("/albums/0")?;
            let cover=item["coverUri"].as_str().unwrap_or("");
            let art=if cover.starts_with("avatars.yandex.net/") || cover.starts_with("avatars.mds.yandex.net/") {format!("https://{}",cover.replace("%%","400x400"))} else {String::new()};
            let album_id=album["id"].as_u64()?;
            Some(json!({"ID":format!("ym:{id}"),"Title":title,"Artist":artist,"Album":album["title"],"duration":item["durationMs"].as_u64().unwrap_or_default()/1000,"art":art,"link":format!("https://music.yandex.ru/album/{album_id}/track/{id}")}))
        }).collect())
    }

    fn connected_search(&self, c: &Client, q: &str, src: &str) -> Result<Vec<Value>> {
        let (endpoint, key, scheme) = match src {
            "sp" => (
                "https://api.spotify.com/v1/search",
                "NODESHIFT_SPOTIFY_TOKEN",
                "Bearer",
            ),
            "sc" => (
                "https://api.soundcloud.com/tracks",
                "NODESHIFT_SOUNDCLOUD_TOKEN",
                "OAuth",
            ),
            _ => return Err("unknown provider".into()),
        };
        let token = std::env::var(key)?;
        let mut request = c
            .get(endpoint)
            .header("Authorization", format!("{scheme} {token}"))
            .query(&[("q", q), ("limit", "10")]);
        if src == "sp" {
            request = request.query(&[("type", "track")]);
        }
        let data: Value = request.send()?.error_for_status()?.json()?;
        let tracks = if src == "sp" {
            data.pointer("/tracks/items")
        } else {
            data.get("collection").or(Some(&data))
        };
        Ok(tracks.and_then(Value::as_array).ok_or("no results")?.iter().filter_map(|v|{
            if src=="sp" {
                let id=v["id"].as_str()?;
                Some(json!({"ID":format!("sp:{id}"),"Title":v["name"].as_str()?,"Artist":v.pointer("/artists/0/name")?.as_str()?,"Album":v["album"]["name"],"art":v.pointer("/album/images/0/url"),"duration":v["duration_ms"].as_u64()?/1000}))
            } else {
                let id=v["id"].as_u64()?;
                Some(json!({"ID":format!("sc:{id}"),"Title":v["title"].as_str()?,"Artist":v.pointer("/user/username")?.as_str()?,"Album":"SoundCloud","art":v["artwork_url"],"link":v["permalink_url"].as_str()?,"duration":v["duration"].as_u64()?/1000}))
            }
        }).collect())
    }

    fn deezer_search(&self, c: &Client, arg: &str) -> Result<Vec<Value>> {
        let data: Value = c
            .get("https://api.deezer.com/search")
            .query(&[("q", arg), ("limit", "25")])
            .send()?
            .error_for_status()?
            .json()?;
        let items: Vec<_> = data["data"]
            .as_array()
            .ok_or("no data")?
            .iter()
            .filter_map(|t| {
                let id = t["id"].as_u64()?;
                Some(json!({
                    "ID": format!("dz:{id}"),
                    "Title": t["title"],
                    "Artist": t["artist"]["name"],
                    "Album": t["album"]["title"],
                    "duration": t["duration"],
                    "art": t["album"]["cover_medium"]
                }))
            })
            .collect();
        Ok(items)
    }

    fn itunes_search(&self, c: &Client, arg: &str) -> Result<Vec<Value>> {
        let data: Value = c
            .get("https://itunes.apple.com/search")
            .query(&[("term", arg), ("entity", "song"), ("limit", "25")])
            .send()?
            .error_for_status()?
            .json()?;
        let items: Vec<_> = data["results"]
            .as_array()
            .ok_or("no itunes data")?
            .iter()
            .filter_map(|t| {
                let id = t["trackId"].as_u64()?;
                let art = t["artworkUrl100"]
                    .as_str()
                    .map(|s| s.replace("100x100bb", "400x400bb"))
                    .unwrap_or_default();
                let duration = t["trackTimeMillis"].as_u64().unwrap_or(0) / 1000;
                Some(json!({
                    "ID": format!("am:{id}"),
                    "Title": t["trackName"],
                    "Artist": t["artistName"],
                    "Album": t["collectionName"],
                    "duration": duration,
                    "art": art, "link":t["trackViewUrl"]
                }))
            })
            .collect();
        Ok(items)
    }

    fn archive_search(&self, c: &Client, arg: &str) -> Result<Vec<Value>> {
        let q = format!("mediatype:audio AND ({arg})");
        let data: Value = c
            .get("https://archive.org/advancedsearch.php")
            .query(&[
                ("q", q.as_str()),
                ("fl[]", "identifier"),
                ("fl[]", "title"),
                ("fl[]", "creator"),
                ("rows", "20"),
                ("output", "json"),
            ])
            .send()?
            .error_for_status()?
            .json()?;
        let items: Vec<_> = data
            .pointer("/response/docs")
            .and_then(|v| v.as_array())
            .ok_or("no archive docs")?
            .iter()
            .filter_map(|doc| {
                let id = doc["identifier"].as_str()?;
                let title = doc["title"].as_str().unwrap_or(id);
                let artist = doc["creator"]
                    .as_str()
                    .or_else(|| doc["creator"].as_array().and_then(|a| a.first()?.as_str()))
                    .unwrap_or("Internet Archive");
                Some(json!({
                    "ID": format!("ia:{id}"),
                    "Title": title,
                    "Artist": artist,
                    "Album": "Internet Archive",
                    "art": format!("https://archive.org/services/img/{id}")
                }))
            })
            .collect();
        Ok(items)
    }

    fn archive_audio_url(&self, c: &Client, identifier: &str) -> Result<(String, String)> {
        let data: Value = c
            .get(format!("https://archive.org/metadata/{identifier}"))
            .send()?
            .error_for_status()?
            .json()?;
        let files = data["files"].as_array().ok_or("no files")?;
        for ext in [".mp3", ".ogg", ".m4a", ".flac"] {
            for f in files {
                if let Some(name) = f["name"].as_str() {
                    if name.to_lowercase().ends_with(ext) {
                        let encoded = url::form_urlencoded::byte_serialize(name.as_bytes())
                            .collect::<String>()
                            .replace('+', "%20");
                        let url = format!("https://archive.org/download/{identifier}/{encoded}");
                        let mime = match ext {
                            ".ogg" => "audio/ogg",
                            ".m4a" => "audio/mp4",
                            ".flac" => "audio/flac",
                            _ => "audio/mpeg",
                        };
                        return Ok((url, mime.to_owned()));
                    }
                }
            }
        }
        Err("no audio file in archive item".into())
    }

    fn artists(&self, c: &Client, query: &str) -> Result<Vec<u8>> {
        let data: Value = if query.trim().is_empty() {
            c.get("https://api.deezer.com/chart/0/artists")
                .query(&[("limit", "60")])
                .send()?
                .error_for_status()?
                .json()?
        } else {
            c.get("https://api.deezer.com/search/artist")
                .query(&[("q", query), ("limit", "30")])
                .send()?
                .error_for_status()?
                .json()?
        };
        let items: Vec<_> = data["data"]
            .as_array()
            .ok_or("no artists")?
            .iter()
            .filter_map(|a| {
                let name = a["name"].as_str()?;
                let art = a["picture_medium"]
                    .as_str()
                    .or_else(|| a["picture"].as_str())
                    .unwrap_or("");
                Some(json!({
                    "name": name,
                    "art": art,
                    "fans": a["nb_fan"].as_u64().unwrap_or(0)
                }))
            })
            .collect();
        Ok(serde_json::to_vec(&items)?)
    }

    fn get_sc_client_id(&self, c: &Client, force_refresh: bool) -> Result<String> {
        if !force_refresh {
            if let Ok(slot) = self.sc_client_id.lock() {
                if let Some((cid, expires)) = &*slot {
                    if *expires > Instant::now() {
                        return Ok(cid.clone());
                    }
                }
            }
        }
        let html = c
            .get("https://soundcloud.com")
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .send()?
            .error_for_status()?
            .text()?;
        let mut scripts = Vec::new();
        let mut rest = html.as_str();
        while let Some(pos) = rest.find("https://a-v2.sndcdn.com/assets/") {
            rest = &rest[pos..];
            if let Some(end) = rest.find(".js") {
                let candidate = &rest[..end + 3];
                if candidate.len() < 160 && !candidate.contains('"') && !candidate.contains('\'') {
                    scripts.push(candidate.to_owned());
                }
                rest = &rest[end + 3..];
            } else {
                break;
            }
        }
        for script_url in scripts.iter().rev().take(8) {
            let Ok(resp) = c
                .get(script_url)
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                )
                .send()
            else {
                continue;
            };
            let Ok(js) = resp.text() else { continue };
            for needle in ["client_id:\"", "client_id=\"", "client_id="] {
                let mut slice = js.as_str();
                while let Some(idx) = slice.find(needle) {
                    slice = &slice[idx + needle.len()..];
                    let token: String = slice
                        .chars()
                        .take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '_' || *ch == '-')
                        .collect();
                    if token.len() == 32 {
                        if let Ok(mut slot) = self.sc_client_id.lock() {
                            *slot = Some((token.clone(), Instant::now() + SC_CLIENT_ID_TTL));
                        }
                        return Ok(token);
                    }
                }
            }
        }
        Err("soundcloud client_id not found".into())
    }

    fn soundcloud_search(&self, c: &Client, q: &str) -> Result<Vec<Value>> {
        if std::env::var("NODESHIFT_SOUNDCLOUD_TOKEN").is_ok() {
            if let Ok(items) = self.connected_search(c, q, "sc") {
                if !items.is_empty() {
                    return Ok(items);
                }
            }
        }
        let mut cid = self.get_sc_client_id(c, false)?;
        let mut resp = c
            .get("https://api-v2.soundcloud.com/search/tracks")
            .query(&[("q", q), ("limit", "25"), ("client_id", cid.as_str())])
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .send()?;
        if matches!(resp.status().as_u16(), 401 | 403) {
            cid = self.get_sc_client_id(c, true)?;
            resp = c
                .get("https://api-v2.soundcloud.com/search/tracks")
                .query(&[("q", q), ("limit", "25"), ("client_id", cid.as_str())])
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                )
                .send()?;
        }
        let data: Value = resp.error_for_status()?.json()?;
        let collection = data["collection"]
            .as_array()
            .ok_or("no soundcloud results")?;
        if let Ok(mut cache) = self.sc_tracks.lock() {
            if cache.len() > 256 {
                cache.retain(|_, (_, exp)| *exp > Instant::now());
            }
            let exp = Instant::now() + STREAM_CACHE_TTL;
            for v in collection {
                if let Some(id) = v["id"].as_u64() {
                    cache.insert(id.to_string(), (v.clone(), exp));
                }
            }
        }
        let items = collection
            .iter()
            .filter_map(|v| {
                let id = v["id"].as_u64()?;
                let title = v["title"].as_str()?.trim();
                let artist = v
                    .pointer("/user/username")
                    .and_then(|x| x.as_str())
                    .unwrap_or("SoundCloud")
                    .trim();
                let link = v["permalink_url"].as_str()?;
                let raw_art = v["artwork_url"]
                    .as_str()
                    .or_else(|| v.pointer("/user/avatar_url").and_then(|x| x.as_str()))
                    .unwrap_or("");
                let art = raw_art
                    .replace("-large.jpg", "-t500x500.jpg")
                    .replace("-large.png", "-t500x500.png");
                let dur_ms = v["full_duration"]
                    .as_u64()
                    .or_else(|| v["duration"].as_u64())
                    .unwrap_or(0);
                Some(json!({
                    "ID": format!("sc:{id}"),
                    "Title": title,
                    "Artist": artist,
                    "Album": "SoundCloud",
                    "art": art,
                    "link": link,
                    "duration": dur_ms / 1000
                }))
            })
            .collect();
        Ok(items)
    }

    fn yt_audio_url(&self, c: &Client, video_id: &str) -> Result<CachedStream> {
        let clients = [
            (
                "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
                json!({
                    "clientName": "IOS",
                    "clientVersion": "20.10.4",
                    "deviceModel": "iPhone16,2",
                    "osName": "iPhone",
                    "osVersion": "18.3.2.22D82",
                    "hl": "en",
                    "gl": "US"
                }),
            ),
            (
                "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
                json!({
                    "clientName": "ANDROID_VR",
                    "clientVersion": "1.60.19",
                    "deviceMake": "Oculus",
                    "deviceModel": "Quest 3",
                    "androidSdkVersion": 32,
                    "osName": "Android",
                    "osVersion": "12L",
                    "hl": "en",
                    "gl": "US"
                }),
            ),
        ];

        let mut last_err = String::from("no playable youtube audio stream");
        for (ua, client_ctx) in clients {
            let body = json!({
                "videoId": video_id,
                "context": { "client": client_ctx },
                "contentCheckOk": true,
                "racyCheckOk": true
            });
            let Ok(resp) = c
                .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                .header("User-Agent", ua)
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
            else {
                continue;
            };
            let Ok(data) = resp.json::<Value>() else {
                continue;
            };
            let status = data
                .pointer("/playabilityStatus/status")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if status != "OK" {
                last_err = format!("youtube playability: {status}");
                continue;
            }
            let Some(formats) = data
                .pointer("/streamingData/adaptiveFormats")
                .and_then(|v| v.as_array())
            else {
                continue;
            };
            let mut best: Option<(i64, String, String)> = None;
            for f in formats {
                let Some(url) = f["url"].as_str() else {
                    continue;
                };
                let Some(mime_full) = f["mimeType"].as_str() else {
                    continue;
                };
                if !mime_full.starts_with("audio/") {
                    continue;
                }
                let mime = mime_full
                    .split(';')
                    .next()
                    .unwrap_or("audio/mp4")
                    .trim()
                    .to_owned();
                let bitrate = f["bitrate"].as_i64().unwrap_or(0);
                // Prefer audio/mp4 (m4a/AAC) for universal WebView2 seeking compatibility;
                // reward higher bitrate within the same container.
                let container_bonus = if mime == "audio/mp4" {
                    500_000
                } else if mime == "audio/webm" {
                    200_000
                } else {
                    0
                };
                let score = container_bonus + bitrate;
                if best.as_ref().is_none_or(|(b, _, _)| score > *b) {
                    best = Some((score, url.to_owned(), mime));
                }
            }
            if let Some((_, url, mime)) = best {
                let title = data
                    .pointer("/videoDetails/title")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_owned());
                let artist = data
                    .pointer("/videoDetails/author")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_owned());
                let duration = data
                    .pointer("/videoDetails/lengthSeconds")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<u64>().ok());
                return Ok(CachedStream {
                    url,
                    mime,
                    hls: false,
                    m3u8: None,
                    expires: Instant::now() + STREAM_CACHE_TTL,
                    title,
                    artist,
                    art: None,
                    duration,
                });
            }
        }
        Err(last_err.into())
    }

    fn resolve_via_ytm(
        &self,
        c: &Client,
        artist: &str,
        title: &str,
        expected_dur: u64,
    ) -> Result<CachedStream> {
        let query = format!("{artist} {title}").trim().to_owned();
        if query.is_empty() {
            return Err("empty query for match".into());
        }
        let mut candidates = self.ytm_search(c, &query).unwrap_or_default();
        if candidates.is_empty() {
            candidates = self
                .youtube_search(c, &format!("{query} audio"))
                .unwrap_or_default();
        }
        if candidates.is_empty() {
            return Err("no matching track found".into());
        }
        let want_artist = artist.to_lowercase();
        let want_title = title.to_lowercase();
        let bad_words = [
            "remix",
            "slowed",
            "reverb",
            "nightcore",
            "karaoke",
            "instrumental",
            "cover",
            "sped up",
            "8d",
            "live",
            "acoustic",
        ];

        let mut scored: Vec<(i64, String)> = candidates
            .iter()
            .filter_map(|item| {
                let raw_id = item["ID"].as_str()?;
                let vid = raw_id
                    .strip_prefix("ytm:")
                    .or_else(|| raw_id.strip_prefix("yt:"))?;
                let c_title = item["Title"].as_str().unwrap_or("").to_lowercase();
                let c_artist = item["Artist"].as_str().unwrap_or("").to_lowercase();
                let c_dur = item["duration"].as_u64().unwrap_or(0);
                let mut score: i64 = 0;
                if raw_id.starts_with("ytm:") {
                    score += 15;
                }
                if !want_title.is_empty() {
                    if c_title == want_title {
                        score += 60;
                    } else if c_title.contains(&want_title) || want_title.contains(&c_title) {
                        score += 40;
                    }
                }
                if !want_artist.is_empty() {
                    if c_artist == want_artist {
                        score += 40;
                    } else if c_artist.contains(&want_artist)
                        || want_artist.contains(&c_artist)
                        || c_title.contains(&want_artist)
                    {
                        score += 25;
                    }
                }
                if expected_dur > 0 && c_dur > 0 {
                    if c_dur <= 35 && expected_dur > 45 {
                        score -= 120;
                    } else {
                        let diff = expected_dur.abs_diff(c_dur);
                        if diff <= 3 {
                            score += 40;
                        } else if diff <= 8 {
                            score += 25;
                        } else if diff <= 18 {
                            score += 10;
                        } else if diff > 60 {
                            score -= 35;
                        }
                    }
                }
                for word in bad_words {
                    if c_title.contains(word) && !want_title.contains(word) {
                        score -= 35;
                    }
                }
                Some((score, vid.to_owned()))
            })
            .collect();
        scored.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, vid) in scored.into_iter().take(3) {
            if let Ok(stream) = self.yt_audio_url(c, &vid) {
                return Ok(stream);
            }
        }
        Err("could not resolve playable audio for track".into())
    }

    fn resolve_deezer(&self, c: &Client, dz_id: &str, hints: &StreamHints) -> Result<CachedStream> {
        let mut artist = hints.artist.clone();
        let mut title = hints.title.clone();
        let mut duration = hints.duration;
        let mut art = None;
        if artist.is_empty() || title.is_empty() || duration == 0 {
            let data: Value = c
                .get(format!("https://api.deezer.com/track/{dz_id}"))
                .send()?
                .error_for_status()?
                .json()?;
            if title.is_empty() {
                title = data["title"].as_str().unwrap_or("").to_owned();
            }
            if artist.is_empty() {
                artist = data
                    .pointer("/artist/name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_owned();
            }
            if duration == 0 {
                duration = data["duration"].as_u64().unwrap_or(0);
            }
            art = data
                .pointer("/album/cover_medium")
                .and_then(|v| v.as_str())
                .map(|s| s.to_owned());
        }
        let mut resolved = self.resolve_via_ytm(c, &artist, &title, duration)?;
        resolved.title = Some(title);
        resolved.artist = Some(artist);
        if art.is_some() {
            resolved.art = art;
        }
        if duration > 0 {
            resolved.duration = Some(duration);
        }
        Ok(resolved)
    }

    fn resolve_soundcloud(
        &self,
        c: &Client,
        sc_id: &str,
        hints: &StreamHints,
    ) -> Result<CachedStream> {
        let mut cid = self.get_sc_client_id(c, false)?;
        let cached_tr = if sc_id.bytes().all(|b| b.is_ascii_digit()) {
            self.sc_tracks.lock().ok().and_then(|cache| {
                cache
                    .get(sc_id)
                    .filter(|(_, exp)| *exp > Instant::now())
                    .map(|(v, _)| v.clone())
            })
        } else {
            None
        };
        let tr: Value = if let Some(v) = cached_tr {
            v
        } else {
            let fetch_track = |client_id: &str| -> Result<reqwest::blocking::Response> {
                let req = if sc_id.bytes().all(|b| b.is_ascii_digit()) {
                    c.get(format!("https://api-v2.soundcloud.com/tracks/{sc_id}"))
                        .query(&[("client_id", client_id)])
                } else if hints.link.starts_with("https://soundcloud.com/") {
                    c.get("https://api-v2.soundcloud.com/resolve")
                        .query(&[("url", hints.link.as_str()), ("client_id", client_id)])
                } else {
                    return Err("missing soundcloud track id or link".into());
                };
                Ok(req
                    .header(
                        "User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    )
                    .send()?)
            };
            let mut resp = fetch_track(&cid)?;
            if matches!(resp.status().as_u16(), 401 | 403) {
                cid = self.get_sc_client_id(c, true)?;
                resp = fetch_track(&cid)?;
            }
            resp.error_for_status()?.json()?
        };
        let title = tr["title"]
            .as_str()
            .unwrap_or(&hints.title)
            .trim()
            .to_owned();
        let artist = tr
            .pointer("/user/username")
            .and_then(|v| v.as_str())
            .unwrap_or(&hints.artist)
            .trim()
            .to_owned();
        let art = tr["artwork_url"]
            .as_str()
            .or_else(|| tr.pointer("/user/avatar_url").and_then(|v| v.as_str()))
            .map(|s| {
                s.replace("-large.jpg", "-t500x500.jpg")
                    .replace("-large.png", "-t500x500.png")
            });
        let full_dur = tr["full_duration"]
            .as_u64()
            .or_else(|| tr["duration"].as_u64())
            .unwrap_or(0)
            / 1000;
        let policy = tr["policy"].as_str().unwrap_or("");
        let track_auth = tr["track_authorization"].as_str().unwrap_or("");
        let transcodings = tr
            .pointer("/media/transcodings")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let fetch_transcoding = |trans_url: &str| -> Option<String> {
            let mut req = c
                .get(trans_url)
                .query(&[("client_id", cid.as_str())])
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                );
            if !track_auth.is_empty() {
                req = req.query(&[("track_authorization", track_auth)]);
            }
            let meta: Value = req.send().ok()?.error_for_status().ok()?.json().ok()?;
            meta["url"].as_str().map(|s| s.to_owned())
        };

        // Priority 1: Non-snipped progressive MP3 stream
        for t in transcodings.iter().filter(|t| {
            t.pointer("/format/protocol").and_then(|v| v.as_str()) == Some("progressive")
                && !t["snipped"].as_bool().unwrap_or(false)
        }) {
            if let Some(trans_url) = t["url"].as_str() {
                if let Some(stream_url) = fetch_transcoding(trans_url) {
                    return Ok(CachedStream {
                        url: stream_url,
                        mime: "audio/mpeg".to_owned(),
                        hls: false,
                        m3u8: None,
                        expires: Instant::now() + STREAM_CACHE_TTL,
                        title: Some(title),
                        artist: Some(artist),
                        art,
                        duration: Some(full_dur),
                    });
                }
            }
        }

        // Priority 2: Non-snipped HLS stream (prefer audio/mp4 or audio/mpeg)
        let mut hls_candidates: Vec<&Value> = transcodings
            .iter()
            .filter(|t| {
                t.pointer("/format/protocol").and_then(|v| v.as_str()) == Some("hls")
                    && !t["snipped"].as_bool().unwrap_or(false)
            })
            .collect();
        hls_candidates.sort_by_key(|t| {
            let mime = t
                .pointer("/format/mime_type")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if mime.starts_with("audio/mp4") {
                0
            } else if mime.starts_with("audio/mpeg") {
                1
            } else {
                2
            }
        });
        for t in hls_candidates {
            if let Some(trans_url) = t["url"].as_str() {
                if let Some(m3u8_url) = fetch_transcoding(trans_url) {
                    let m3u8_text = c
                        .get(&m3u8_url)
                        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
                        .send()
                        .ok()
                        .and_then(|r| r.error_for_status().ok())
                        .and_then(|r| r.text().ok());
                    if let Some(ref text) = m3u8_text {
                        let first_urls = extract_first_hls_urls(text, 2);
                        if !first_urls.is_empty() {
                            let seg_client = c.clone();
                            let seg_cache = self.hls_segs.clone();
                            std::thread::spawn(move || {
                                for u in first_urls {
                                    if !allowed_hls_host(&u) {
                                        continue;
                                    }
                                    if let Ok(resp) = seg_client
                                        .get(&u)
                                        .header(
                                            "User-Agent",
                                            "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                                        )
                                        .send()
                                        .and_then(|r| r.error_for_status())
                                    {
                                        let ct = resp
                                            .headers()
                                            .get(reqwest::header::CONTENT_TYPE)
                                            .and_then(|v| v.to_str().ok())
                                            .unwrap_or("application/octet-stream")
                                            .to_owned();
                                        if let Ok(bytes) = resp.bytes() {
                                            if bytes.len() <= 2 * 1024 * 1024 {
                                                if let Ok(mut map) = seg_cache.lock() {
                                                    if map.len() >= 32 {
                                                        map.retain(|_, (_, _, exp)| {
                                                            *exp > Instant::now()
                                                        });
                                                        if map.len() >= 32 {
                                                            if let Some(k) =
                                                                map.keys().next().cloned()
                                                            {
                                                                map.remove(&k);
                                                            }
                                                        }
                                                    }
                                                    map.insert(
                                                        u,
                                                        (
                                                            ct,
                                                            bytes.to_vec(),
                                                            Instant::now() + STREAM_CACHE_TTL,
                                                        ),
                                                    );
                                                }
                                            }
                                        }
                                    }
                                }
                            });
                        }
                    }
                    return Ok(CachedStream {
                        url: m3u8_url,
                        mime: "application/vnd.apple.mpegurl".to_owned(),
                        hls: true,
                        m3u8: m3u8_text,
                        expires: Instant::now() + STREAM_CACHE_TTL,
                        title: Some(title),
                        artist: Some(artist),
                        art,
                        duration: Some(full_dur),
                    });
                }
            }
        }

        // Priority 3: SoundCloud Go+ (SNIP) -> resolve full-length via YouTube Music
        if policy == "SNIP" || full_dur > 40 {
            if let Ok(mut resolved) = self.resolve_via_ytm(c, &artist, &title, full_dur) {
                resolved.title = Some(title);
                resolved.artist = Some(artist);
                resolved.art = art;
                if full_dur > 0 {
                    resolved.duration = Some(full_dur);
                }
                return Ok(resolved);
            }
        }
        Err("soundcloud track unavailable".into())
    }

    fn resolve_stream(
        &self,
        c: &Client,
        id: &str,
        hints: &StreamHints,
        force_refresh: bool,
    ) -> Result<CachedStream> {
        if !force_refresh {
            if let Ok(cache) = self.streams.lock() {
                if let Some(hit) = cache.get(id) {
                    if hit.expires > Instant::now() {
                        return Ok(hit.clone());
                    }
                }
            }
        }
        let resolved = if let Some(ident) = id.strip_prefix("ia:") {
            if ident.is_empty()
                || ident.len() > 80
                || ident == "."
                || ident == ".."
                || !ident
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            {
                return Err("invalid archive id".into());
            }
            let (url, mime) = self.archive_audio_url(c, ident)?;
            CachedStream {
                url,
                mime,
                hls: false,
                m3u8: None,
                expires: Instant::now() + STREAM_CACHE_TTL,
                title: None,
                artist: None,
                art: None,
                duration: None,
            }
        } else if let Some(vid) = id
            .strip_prefix("ytm:")
            .or_else(|| id.strip_prefix("yt:"))
        {
            if vid.len() != 11
                || !vid
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err("invalid youtube id".into());
            }
            self.yt_audio_url(c, vid)?
        } else if let Some(dz_id) = id.strip_prefix("dz:") {
            if dz_id.is_empty()
                || dz_id.len() > 16
                || !dz_id.bytes().all(|b| b.is_ascii_digit())
            {
                return Err("invalid deezer id".into());
            }
            self.resolve_deezer(c, dz_id, hints)?
        } else if let Some(sc_id) = id.strip_prefix("sc:") {
            if sc_id.is_empty()
                || sc_id.len() > 36
                || !sc_id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err("invalid soundcloud id".into());
            }
            self.resolve_soundcloud(c, sc_id, hints)?
        } else {
            return Err("unsupported stream".into());
        };
        if let Ok(mut cache) = self.streams.lock() {
            if cache.len() >= 256 {
                cache.retain(|_, v| v.expires > Instant::now());
                if cache.len() >= 256 {
                    if let Some(first_key) = cache.keys().next().cloned() {
                        cache.remove(&first_key);
                    }
                }
            }
            cache.insert(id.to_owned(), resolved.clone());
        }
        Ok(resolved)
    }

    fn search(&self, c: &Client, arg: &str, src: &str) -> Result<Vec<u8>> {
        let items = match src {
            "dz" => self.deezer_search(c, arg)?,
            "yt" => self.youtube_search(c, arg)?,
            "ytm" => self.ytm_search(c, arg)?,
            "ym" => self.yandex_search(c, arg)?,
            "sc" => self.soundcloud_search(c, arg)?,
            "sp" => self.connected_search(c, arg, src)?,
            "am" => self.itunes_search(c, arg)?,
            "ia" => self.archive_search(c, arg)?,
            _ => return Err("unsupported source".into()),
        };
        Ok(serde_json::to_vec(&items)?)
    }

    fn stream_full(
        &self,
        c: &Client,
        id: &str,
        hints: &StreamHints,
        range: Option<&str>,
    ) -> Result<(reqwest::blocking::Response, String)> {
        let mut resolved = self.resolve_stream(c, id, hints, false)?;
        let fetch = |url: &str| -> Result<reqwest::blocking::Response> {
            let mut req = c
                .get(url)
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
            if let Some(value) = range {
                req = req.header(reqwest::header::RANGE, value);
            }
            Ok(req.send()?)
        };
        let mut response = fetch(&resolved.url)?;
        if matches!(response.status().as_u16(), 403 | 404 | 410) {
            resolved = self.resolve_stream(c, id, hints, true)?;
            response = fetch(&resolved.url)?;
        }
        let response = response.error_for_status()?;
        if response
            .content_length()
            .is_some_and(|n| n > MAX_STREAM_BYTES)
        {
            return Err("file too large".into());
        }
        Ok((response, resolved.mime))
    }
}

fn allowed_hls_host(raw: &str) -> bool {
    let Ok(u) = Url::parse(raw) else {
        return false;
    };
    if u.scheme() != "https" || u.port().is_some() {
        return false;
    }
    let host = u.host_str().unwrap_or("");
    [
        "sndcdn.com",
        "soundcloud.com",
        "soundcloud.cloud",
        "akamaized.net",
        "cloudfront.net",
        "fastly.net",
        "googlevideo.com",
    ]
    .iter()
    .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

fn extract_first_hls_urls(playlist: &str, max: usize) -> Vec<String> {
    let mut urls = Vec::new();
    for line in playlist.lines() {
        if urls.len() >= max {
            break;
        }
        let trimmed = line.trim();
        if trimmed.starts_with("https://") {
            urls.push(trimmed.to_owned());
        } else if let Some(idx) = trimmed.find("URI=\"https://") {
            let start = idx + 5;
            if let Some(end_rel) = trimmed[start..].find('"') {
                urls.push(trimmed[start..start + end_rel].to_owned());
            }
        }
    }
    urls
}

fn rewrite_m3u8(playlist: &str, seg_base: &str) -> String {
    let encode = |raw: &str| {
        let enc: String = url::form_urlencoded::byte_serialize(raw.as_bytes()).collect();
        format!("{seg_base}?u={enc}")
    };
    let mut out = String::with_capacity(playlist.len() + 512);
    for line in playlist.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
            out.push_str(&encode(trimmed));
        } else if let Some(idx) = trimmed.find("URI=\"http") {
            let start = idx + 5;
            if let Some(end_rel) = trimmed[start..].find('"') {
                let orig = &trimmed[start..start + end_rel];
                out.push_str(&trimmed[..start]);
                out.push_str(&encode(orig));
                out.push_str(&trimmed[start + end_rel..]);
            } else {
                out.push_str(trimmed);
            }
        } else {
            out.push_str(trimmed);
        }
        out.push('\n');
    }
    out
}

pub fn serve(settings: Settings, dev: bool) -> Result<String> {
    let server = Arc::new(Server::http(if dev {
        "127.0.0.1:47682"
    } else {
        "127.0.0.1:0"
    })?);
    let prefix = if dev {
        "/dev".to_owned()
    } else {
        format!("/{}", uuid::Uuid::new_v4())
    };
    let base = format!("http://{}{}", server.server_addr(), prefix);
    let catalog = Arc::new(Catalog::default());
    // Pre-warm SoundCloud client_id on startup so the first search/play is instant.
    {
        let warm_cat = catalog.clone();
        let warm_settings = settings.clone();
        std::thread::spawn(move || {
            let proxy = warm_settings
                .proxy
                .lock()
                .map(|p| p.clone())
                .unwrap_or_default();
            if let Ok(c) = warm_cat.transport(&proxy) {
                let _ = warm_cat.get_sc_client_id(&c, false);
            }
        });
    }
    for _ in 0..12 {
        let catalog = catalog.clone();
        let server = server.clone();
        let prefix = prefix.clone();
        let base_url = base.clone();
        let settings = settings.clone();
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                let Ok(url) = Url::parse(&format!("http://localhost{}", request.url())) else {
                    continue;
                };
                let path = url.path().strip_prefix(&prefix).unwrap_or("");
                let params: HashMap<String, String> = url
                    .query_pairs()
                    .map(|(k, v)| (k.into_owned(), v.into_owned()))
                    .collect();
                let arg = params.get("q").cloned().unwrap_or_default();
                let src = params.get("src").cloned().unwrap_or_default();
                let id_param = params.get("id").cloned().unwrap_or_default();
                let hints = StreamHints {
                    artist: params.get("artist").cloned().unwrap_or_default(),
                    title: params.get("title").cloned().unwrap_or_default(),
                    duration: params
                        .get("duration")
                        .and_then(|v| v.parse::<f64>().ok())
                        .map(|v| v.max(0.0) as u64)
                        .unwrap_or(0),
                    link: params.get("link").cloned().unwrap_or_default(),
                };
                let music = settings.music.lock().map(|p| p.clone()).unwrap_or_default();
                let proxy = if !music.is_empty()
                    && (path == "/artists"
                        || (path == "/search" && matches!(src.as_str(), "dz" | "sc")))
                {
                    music
                } else {
                    settings.proxy.lock().map(|p| p.clone()).unwrap_or_default()
                };

                let range = request
                    .headers()
                    .iter()
                    .find(|h| h.field.equiv("Range"))
                    .map(|h| h.value.as_str().to_owned())
                    .filter(|v| v.len() < 60 && v.starts_with("bytes=") && !v.contains(','));

                let is_supported_stream = id_param.starts_with("ia:")
                    || id_param.starts_with("ytm:")
                    || id_param.starts_with("yt:")
                    || id_param.starts_with("dz:")
                    || id_param.starts_with("sc:");

                let (mime, body, status) = match path {
                    "/soundcloud.html" => (
                        "text/html; charset=utf-8",
                        include_bytes!("soundcloud.html").to_vec(),
                        200,
                    ),
                    "/obs" => ("text/html; charset=utf-8", OBS.as_bytes().to_vec(), 200),
                    "/now" => (
                        "application/json",
                        settings
                            .now
                            .lock()
                            .map(|n| n.to_string())
                            .unwrap_or_default()
                            .into_bytes(),
                        200,
                    ),
                    "/artists" => {
                        match catalog
                            .transport(&proxy)
                            .and_then(|c| catalog.artists(&c, &arg))
                        {
                            Ok(bytes) => ("application/json", bytes, 200),
                            Err(_) => ("text/plain", vec![], 502),
                        }
                    }
                    "/resolve" => {
                        if !is_supported_stream {
                            ("text/plain", vec![], 404)
                        } else {
                            match catalog
                                .transport(&proxy)
                                .and_then(|c| catalog.resolve_stream(&c, &id_param, &hints, false))
                            {
                                Ok(resolved) => {
                                    let payload = json!({
                                        "hls": resolved.hls,
                                        "mime": resolved.mime,
                                        "title": resolved.title,
                                        "artist": resolved.artist,
                                        "art": resolved.art,
                                        "duration": resolved.duration,
                                    });
                                    (
                                        "application/json",
                                        serde_json::to_vec(&payload).unwrap_or_default(),
                                        200,
                                    )
                                }
                                Err(_) => ("text/plain", vec![], 502),
                            }
                        }
                    }
                    "/hls-seg" => {
                        let seg_url = params.get("u").cloned().unwrap_or_default();
                        if !allowed_hls_host(&seg_url) {
                            ("text/plain", vec![], 403)
                        } else {
                            let cached_seg = if range.is_none() {
                                catalog.hls_segs.lock().ok().and_then(|map| {
                                    map.get(&seg_url)
                                        .filter(|(_, _, exp)| *exp > Instant::now())
                                        .map(|(ct, bytes, _)| (ct.clone(), bytes.clone()))
                                })
                            } else {
                                None
                            };
                            if let Some((ct, bytes)) = cached_seg {
                                let headers = vec![
                                    Header::from_bytes("Content-Type", ct.as_bytes()).unwrap(),
                                    Header::from_bytes("Access-Control-Allow-Origin", "*").unwrap(),
                                    Header::from_bytes("Cache-Control", "private, max-age=300")
                                        .unwrap(),
                                ];
                                let response = Response::from_data(bytes)
                                    .with_status_code(200)
                                    .with_header(headers[0].clone())
                                    .with_header(headers[1].clone())
                                    .with_header(headers[2].clone());
                                let _ = request.respond(response);
                                continue;
                            }
                            let res = catalog.transport(&proxy).and_then(|c| {
                                let mut req = c.get(&seg_url).header(
                                    "User-Agent",
                                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                                );
                                if let Some(value) = range.as_deref() {
                                    req = req.header(reqwest::header::RANGE, value);
                                }
                                Ok(req.send()?.error_for_status()?)
                            });
                            if let Ok(stream) = res {
                                let ct = stream
                                    .headers()
                                    .get(reqwest::header::CONTENT_TYPE)
                                    .and_then(|v| v.to_str().ok())
                                    .unwrap_or("application/octet-stream")
                                    .to_owned();
                                let length = stream.content_length().map(|n| n as usize);
                                let headers = vec![
                                    Header::from_bytes("Content-Type", ct.as_bytes()).unwrap(),
                                    Header::from_bytes("Access-Control-Allow-Origin", "*").unwrap(),
                                    Header::from_bytes("Cache-Control", "private, max-age=300")
                                        .unwrap(),
                                ];
                                let response = Response::new(
                                    tiny_http::StatusCode(stream.status().as_u16()),
                                    headers,
                                    stream.take(MAX_STREAM_BYTES),
                                    length,
                                    None,
                                );
                                let _ = request.respond(response);
                                continue;
                            }
                            ("text/plain", vec![], 502)
                        }
                    }
                    "/stream" => {
                        if !is_supported_stream {
                            ("text/plain", vec![], 404)
                        } else {
                            let resolved = catalog
                                .transport(&proxy)
                                .and_then(|c| {
                                    let r = catalog.resolve_stream(&c, &id_param, &hints, false)?;
                                    Ok((c, r))
                                });
                            if let Ok((c, info)) = resolved {
                                if info.hls {
                                    let text_opt = info.m3u8.or_else(|| {
                                        c.get(&info.url)
                                            .header(
                                                "User-Agent",
                                                "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                                            )
                                            .send()
                                            .and_then(|r| r.error_for_status())
                                            .and_then(|r| r.text())
                                            .ok()
                                    });
                                    if let Some(text) = text_opt {
                                        let rewritten =
                                            rewrite_m3u8(&text, &format!("{base_url}/hls-seg"));
                                        (
                                            "application/vnd.apple.mpegurl",
                                            rewritten.into_bytes(),
                                            200,
                                        )
                                    } else {
                                        ("text/plain", vec![], 502)
                                    }
                                } else {
                                    let result = catalog.stream_full(
                                        &c,
                                        &id_param,
                                        &hints,
                                        range.as_deref(),
                                    );
                                    if let Ok((stream, content_type)) = result {
                                        let length = stream.content_length().map(|n| n as usize);
                                        let mut headers = vec![
                                            Header::from_bytes(
                                                "Content-Type",
                                                content_type.as_bytes(),
                                            )
                                            .unwrap(),
                                            Header::from_bytes("Access-Control-Allow-Origin", "*")
                                                .unwrap(),
                                            Header::from_bytes(
                                                "Cache-Control",
                                                "private, max-age=180",
                                            )
                                            .unwrap(),
                                        ];
                                        for name in ["Accept-Ranges", "Content-Range"] {
                                            if let Some(value) = stream.headers().get(name) {
                                                if let Ok(h) =
                                                    Header::from_bytes(name, value.as_bytes())
                                                {
                                                    headers.push(h);
                                                }
                                            }
                                        }
                                        let response = Response::new(
                                            tiny_http::StatusCode(stream.status().as_u16()),
                                            headers,
                                            stream.take(MAX_STREAM_BYTES),
                                            length,
                                            None,
                                        );
                                        let _ = request.respond(response);
                                        continue;
                                    }
                                    ("text/plain", vec![], 502)
                                }
                            } else {
                                ("text/plain", vec![], 502)
                            }
                        }
                    }
                    "/search" if !arg.is_empty() && arg.len() < 500 => {
                        match catalog
                            .transport(&proxy)
                            .and_then(|c| catalog.search(&c, &arg, &src))
                        {
                            Ok(bytes) => ("application/json", bytes, 200),
                            Err(_) => ("text/plain", vec![], 502),
                        }
                    }
                    _ => ("text/plain", vec![], 404),
                };
                let mut response = Response::from_data(body).with_status_code(status);
                for (name, value) in [
                    ("Content-Type", mime),
                    ("Access-Control-Allow-Origin", "*"),
                    ("Cache-Control", "no-store"),
                ] {
                    if let Ok(h) = Header::from_bytes(name, value) {
                        response.add_header(h)
                    }
                }
                let _ = request.respond(response);
            }
        });
    }
    Ok(base)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn never_substitutes_a_different_catalog() {
        let c = Client::builder()
            .proxy(reqwest::Proxy::all("http://127.0.0.1:1").unwrap())
            .build()
            .unwrap();
        for src in ["sc", "sp", "vk", "bc", "unknown"] {
            assert!(
                Catalog::default().search(&c, "track", src).is_err(),
                "{src}"
            );
        }
    }
    #[test]
    fn rejects_invalid_stream_ids() {
        let c = client("").unwrap();
        let hints = StreamHints::default();
        assert!(Catalog::default()
            .stream_full(&c, "sp:abc", &hints, None)
            .is_err());
        assert!(Catalog::default()
            .stream_full(&c, "ytm:short", &hints, None)
            .is_err());
        assert!(Catalog::default()
            .stream_full(&c, "dz:notanumber", &hints, None)
            .is_err());
    }
    #[test]
    fn rewrites_m3u8_and_checks_hosts() {
        assert!(allowed_hls_host("https://cf-hls-media.sndcdn.com/media/1/2/seg.m4s"));
        assert!(!allowed_hls_host("https://evil.example.com/seg.m4s"));
        assert!(!allowed_hls_host("http://cf-hls-media.sndcdn.com/seg.m4s"));
        let sample = "#EXTM3U\n#EXT-X-MAP:URI=\"https://cf-hls-media.sndcdn.com/init.mp4\"\n#EXTINF:5.0,\nhttps://cf-hls-media.sndcdn.com/seg1.m4s\n";
        let out = rewrite_m3u8(sample, "http://127.0.0.1:47682/dev/hls-seg");
        assert!(out.contains("http://127.0.0.1:47682/dev/hls-seg?u=https%3A%2F%2Fcf-hls-media.sndcdn.com%2Finit.mp4"));
        assert!(out.contains("http://127.0.0.1:47682/dev/hls-seg?u=https%3A%2F%2Fcf-hls-media.sndcdn.com%2Fseg1.m4s"));
    }
    #[test]
    #[ignore = "live provider availability"]
    fn live_catalog() {
        let c = client("system").unwrap();
        std::thread::scope(|scope| {
            for src in ["dz", "yt", "ytm", "sc", "ym", "am", "ia"] {
                let c = &c;
                scope.spawn(move || {
                    let bytes = Catalog::default()
                        .search(c, "Daft Punk", src)
                        .unwrap_or_else(|e| panic!("{src}: {e:?}"));
                    let items: Vec<Value> = serde_json::from_slice(&bytes).unwrap();
                    println!("{src}: {}", items.len());
                    assert!(
                        !items.is_empty()
                            && items
                                .iter()
                                .all(|v| v["ID"].as_str().unwrap().starts_with(&format!("{src}:"))),
                        "{src}"
                    );
                });
            }
        });
    }
    #[test]
    #[ignore = "live provider availability"]
    fn live_streams() {
        let c = client("system").unwrap();
        let cat = Catalog::default();

        // 1. Deezer full-length (> 1MB, not 30s preview)
        let dz_bytes = cat.search(&c, "Daft Punk Get Lucky", "dz").unwrap();
        let dz_items: Vec<Value> = serde_json::from_slice(&dz_bytes).unwrap();
        let dz_id = dz_items[0]["ID"].as_str().unwrap();
        let dz_hints = StreamHints {
            artist: dz_items[0]["Artist"].as_str().unwrap_or("").to_owned(),
            title: dz_items[0]["Title"].as_str().unwrap_or("").to_owned(),
            duration: dz_items[0]["duration"].as_u64().unwrap_or(0),
            link: String::new(),
        };
        let (dz_resp, dz_mime) = cat
            .stream_full(&c, dz_id, &dz_hints, Some("bytes=0-4095"))
            .unwrap();
        let dz_range = dz_resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_owned();
        println!("DEEZER {dz_id}: status={} mime={dz_mime} range={dz_range}", dz_resp.status());
        assert!(dz_resp.status().is_success());
        let total: u64 = dz_range
            .rsplit('/')
            .next()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        assert!(total > 1_000_000, "Deezer stream too small: {total}");

        // 2. YouTube Music direct stream
        let ytm_bytes = cat.search(&c, "Daft Punk Instant Crush", "ytm").unwrap();
        let ytm_items: Vec<Value> = serde_json::from_slice(&ytm_bytes).unwrap();
        let ytm_id = ytm_items[0]["ID"].as_str().unwrap();
        let (ytm_resp, ytm_mime) = cat
            .stream_full(&c, ytm_id, &StreamHints::default(), Some("bytes=0-4095"))
            .unwrap();
        println!("YTM {ytm_id}: status={} mime={ytm_mime}", ytm_resp.status());
        assert!(ytm_resp.status().is_success());

        // 3. SoundCloud direct/HLS stream
        let sc_bytes = cat.search(&c, "Daft Punk", "sc").unwrap();
        let sc_items: Vec<Value> = serde_json::from_slice(&sc_bytes).unwrap();
        let sc_id = sc_items[0]["ID"].as_str().unwrap();
        let sc_resolved = cat
            .resolve_stream(&c, sc_id, &StreamHints::default(), false)
            .unwrap();
        println!(
            "SOUNDCLOUD {sc_id}: hls={} mime={} dur={:?}",
            sc_resolved.hls, sc_resolved.mime, sc_resolved.duration
        );
        assert!(!sc_resolved.url.is_empty());
    }
    #[test]
    fn parses_durations() {
        assert_eq!(parse_duration_text("3:45"), Some(225));
        assert_eq!(parse_duration_text("1:02:03"), Some(3723));
        assert_eq!(parse_duration_text("abc"), None);
    }
}

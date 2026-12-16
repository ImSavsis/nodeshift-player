import { type Station, playable, position, duration } from "./onlinePlayer";
import {
  available,
  artCache,
  metadata,
  identical,
  exactRecording,
  origin,
  fullSearch,
  refreshShared,
  isShared,
  clearShared,
  resolve,
  catalog,
  full,
  localTracks,
  warm,
  prefetch,
} from "./media";
import { version as appVersion } from "../package.json";
export { appVersion };
export const native = (window as any).__TAURI__;
export const invoke = (cmd: string, args?: any): Promise<any> =>
  native?.core.invoke(cmd, args) ?? Promise.resolve();
export let endpoints = {
  api: "http://127.0.0.1:47681",
  catalog: "http://127.0.0.1:47682/dev",
};
export async function connect() {
  if (native) endpoints = await invoke("endpoints");
}
export const builtInArtists =
  "ONDA ANDAR|madk1d|тёмный принц|FACE|dabbackwood|CUPSIZE|СЕРЕГА ПИРАТ|FORTUNA 812|ПОШЛАЯ МОЛЛИ|zxcursed|королевский XVII|Lil Peep|урал гайсин|Кишлак|Автостоп|Alex G|GONE.Fludd|Kai Angel & 9mice|Валентин Стрыкало|SEMATARY|FRIENDLY THUG 52 NGG|3g0th2002|LAZZY2WICE|tewiq|лина лифонова|cowboyclicker|Anonymous Ember|ivycraft|sekairotten|kai angel".split(
    "|",
  );
export const extraArtists =
  "Скриптонит|Oxxxymiron|Kizaru|Big Baby Tape|Pharaoh|SALUKI|OBLADAET|MAYOT|OG Buda|Платина|Три дня дождя|Монеточка|Земфира|Король и Шут|Кино|Макс Корж|Баста|Егор Крид|INSTASAMKA|LOVV66|bushido zho|Aarne|Toxi$| Heronwater|Scally Milano|Lida|CMH|DK|MORGENSHTERN|Playboi Carti|Travis Scott|The Weeknd|Billie Eilish|Drake|Kanye West|Kendrick Lamar|Tyler, The Creator|Frank Ocean|Lana Del Rey|Arctic Monkeys|Radiohead|Deftones|Nirvana|Linkin Park|Daft Punk|Fred again..|Bladee|Yung Lean|Joji|$uicideboy$|XXXTENTACION|Juice WRLD|Mac Miller|Tame Impala|Crystal Castles|Aphex Twin|Gorillaz|TV Girl|Mac DeMarco"
    .split("|")
    .map((v) => v.trim());
export const artists = [...builtInArtists, ...extraArtists];
const artistArtCache = new Map<string, string>();
export function setArtistAvatar(name: string, url: string) {
  if (!name || !url) return;
  artistArtCache.set(name.toLowerCase(), url);
  try {
    localStorage.setItem("artistArt:" + name.toLowerCase(), url);
  } catch {
    /* ignore quota */
  }
}
export const avatar = (name: string) => {
  const idx = builtInArtists.indexOf(name);
  if (idx >= 0) return "/art/a" + idx + ".png";
  const key = name.toLowerCase();
  const cached =
    artistArtCache.get(key) || localStorage.getItem("artistArt:" + key);
  if (cached) {
    artistArtCache.set(key, cached);
    return cached;
  }
  return "/mark.svg";
};
export type ArtistCard = { name: string; art: string; fans?: number };
export async function fetchArtists(q = ""): Promise<ArtistCard[]> {
  if (![ALL, 0].includes(platform())) {
    if (!q.trim()) return [];
    const items = await sourceResults(q, platform());
    return [...new Set(items.map((item) => item.Artist))].map((name) => ({
      name,
      art: "",
    }));
  }
  const r = await fetch(
    endpoints.catalog + "/artists?q=" + encodeURIComponent(q),
    { signal: AbortSignal.timeout(12000) },
  );
  if (!r.ok) return [];
  const items = (await r.json()) as ArtistCard[];
  for (const a of items) if (a.art) setArtistAvatar(a.name, a.art);
  return items;
}
export type Track = {
  ID: string;
  Title: string;
  Artist: string;
  Album: string;
  art?: string;
  duration?: number;
  stream?: string;
  link?: string;
  hls?: boolean;
  Shared?: boolean;
  Format?: string;
  Bits?: number;
  SampleRate?: number;
  Motion?: boolean;
  Cover?: boolean;
  Lyrics?: boolean;
};
export type Playlist = { Name: string; IDs: string[] };
export type Library = {
  Revision: number;
  Artists: string[];
  Likes: string[];
  Albums: string[];
  Tracks: Track[];
  Lists: Playlist[];
  Privacy: Record<string, number>;
};
export const releases: Track[] = [
  "BURIED GODS|NOSPHERE",
  "Демоны|BLACK SCUM, Sagath",
  "Blood and Shoes|Gypper Triper",
  "Cerber|Lastfragment, Hardtekk",
  "SUSPENSE|Miyagi",
  "МЕШКИ|TVETH",
  "INFERNO|CREEPYMANE",
  "Psycho|Paul Elstak, DYEN",
  "house music changed my life|nespit",
]
  .map((s, i) => {
    const [Title, Artist] = s.split("|");
    return {
      Title,
      Artist,
      Album: Title,
      ID: "ref:" + i,
      art: "/art/r" + i + ".png",
    };
  })
  .filter((t) => !/miyagi/i.test(t.Artist));
export const services = [
  "Deezer",
  "SoundCloud",
  "Spotify",
  "Яндекс Музыка",
  "VK Музыка",
  "YouTube",
  "На устройстве",
  "NodeShift",
  "Wikimedia Commons",
  "Все источники",
  "Apple Music",
  "YouTube Music",
  "Internet Archive",
  "Bandcamp",
];
// The indices are stored by previous releases. Append new choices without reordering.
export const platformIds = [9, 0, 5, 11, 1, 10, 2, 3, 4, 13, 12, 8, 7, 6];
export const ALL = 9;
export const platform = (): number => platformIds[pref("platform")] ?? ALL;
export const webOnly = [4, 13];
const sourceKeys: Record<number, string> = {
  0: "dz",
  1: "sc",
  2: "sp",
  3: "ym",
  5: "yt",
  10: "am",
  11: "ytm",
  12: "ia",
};
const catalogs = [6, 7, 0, 3, 10, 5, 11, 8, 12, 1, 2];
const urls = [
  "https://www.deezer.com/search/",
  "https://soundcloud.com/search/sounds?q=",
  "https://open.spotify.com/search/",
  "https://music.yandex.ru/search?text=",
  "https://vk.com/audio?q=",
  "https://www.youtube.com/results?search_query=",
  "",
  "",
  "",
  "",
  "https://music.apple.com/us/search?term=",
  "https://music.youtube.com/search?q=",
  "https://archive.org/search?query=",
  "https://bandcamp.com/search?q=",
];
export function external(q: string, i: number, inPlayer = false) {
  const link = urls[i] + encodeURIComponent(q);
  if (native && inPlayer && [0, 1].includes(i)) return openStation(link, i, q);
  if (native)
    invoke(inPlayer ? "provider_window" : "external", { link }).catch(notice);
  else window.open(link, "_blank", "noopener");
}
export const audio = new Audio();
export const eqBands = [60, 230, 910, 3600, 14000];
export const eqPresets: { name: string; gains: number[] }[] = [
  { name: "Flat", gains: [0, 0, 0, 0, 0] },
  { name: "Bass Boost", gains: [6, 4, 0, 0, 1] },
  { name: "Vocal", gains: [-2, 1, 4, 3, 1] },
  { name: "Electronic", gains: [5, 2, -1, 3, 5] },
  { name: "Rock", gains: [4, 2, -1, 3, 4] },
  { name: "Night", gains: [-3, 1, 2, 0, -3] },
];
let eqCtx: AudioContext | null = null;
let eqFilters: BiquadFilterNode[] = [];
export function applyEq() {
  const gains: number[] = pref("eq", [0, 0, 0, 0, 0]);
  const active = gains.some((g) => Math.abs(g) > 0.05);
  if (!eqCtx && !active) return;
  try {
    if (!eqCtx) {
      eqCtx = new AudioContext();
      const srcNode = eqCtx.createMediaElementSource(audio);
      eqFilters = eqBands.map((freq, idx) => {
        const f = eqCtx!.createBiquadFilter();
        f.type =
          idx === 0
            ? "lowshelf"
            : idx === eqBands.length - 1
              ? "highshelf"
              : "peaking";
        f.frequency.value = freq;
        f.Q.value = 1;
        return f;
      });
      let chain: AudioNode = srcNode;
      for (const f of eqFilters) {
        chain.connect(f);
        chain = f;
      }
      chain.connect(eqCtx.destination);
    }
    if (eqCtx.state === "suspended") void eqCtx.resume();
    eqFilters.forEach((f, i) => {
      f.gain.value = Number(gains[i] || 0);
    });
  } catch {
    /* Web Audio may be unavailable in headless test environments */
  }
}
export async function checkUpdates(silent = false) {
  if (!native) return null;
  try {
    const info = await invoke("check_update");
    s.update = info;
    draw();
    if (info?.available) {
      notice("Доступно обновление v" + info.latest);
    } else if (!silent) {
      notice("Установлена последняя версия v" + (info?.current || appVersion));
    }
    return info;
  } catch (e) {
    if (!silent) notice(e);
    return null;
  }
}
export async function applyUpdate() {
  if (!native || !s.update?.url || s.updating) return;
  s.updating = true;
  draw();
  try {
    notice("Загрузка обновления v" + s.update.latest + "…");
    await invoke("install_update", { url: s.update.url });
  } catch (e) {
    s.updating = false;
    draw();
    notice(e);
  }
}
export async function renameUser(nextName: string) {
  const res = await api("username", { Name: nextName });
  const updated = res?.name || nextName.replace(/^@/, "").trim().toLowerCase();
  s.name = updated;
  draw();
  return updated;
}
export const channel = new BroadcastChannel("nodeshift-player");
const defaults = () => ({
  Revision: 0,
  Artists: [],
  Likes: [],
  Albums: [],
  Tracks: [],
  Lists: [],
  Privacy: {},
});
export const state = {
  name: "",
  storageID: "",
  shared: false,
  sharedOwner: false,
  sharedTracks: [] as Track[],
  uploadProgress: "",
  provider: "",
  profile: null as any,
  external: false,
  token: "",
  mail: "",
  page: "auth",
  back: "home",
  section: "Общее",
  tab: 1,
  detail: "",
  modal: "",
  message: "",
  query: "",
  source: 9,
  station: null as null | Station,
  embed: "",
  original: "",
  search: false,
  lib: defaults() as Library,
  prefs: {} as Record<string, any>,
  social: {} as Record<string, any[]>,
  room: "",
  history: [] as string[],
  queue: [] as Track[],
  current: null as Track | null,
  playing: false,
  loading: false,
  repeat: false,
  shuffle: false,
  cached: {} as Record<string, number>,
  selected: null as Track | null,
  recovery: "",
  results: [] as Track[],
  busy: false,
  searchError: "",
  dirty: false,
  update: null as null | {
    current: string;
    latest: string;
    available: boolean;
    url: string;
    notes: string;
  },
  updating: false,
};
const s = state;
let version = 0;
const listeners = new Set<() => void>();
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const snapshot = () => version;
export function draw() {
  version++;
  listeners.forEach((f) => f());
}
let timer = 0;
export function notice(msg: unknown) {
  s.message = msg instanceof Error ? msg.message : String(msg);
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    s.message = "";
    draw();
  }, 3600);
  draw();
}
export function go(page: string, detail = "") {
  if (page !== "player") s.embed = "";
  if (page !== s.page) s.back = s.page;
  s.page = page;
  s.detail = detail;
  s.search = false;
  s.modal = "";
  draw();
}
export function modal(name: string) {
  s.modal = name;
  draw();
}
export function pref(k: string, fallback: any = 0): any {
  return s.prefs[k] ?? fallback;
}
export function setPref(k: string, v: any) {
  const next = { ...s.prefs, [k]: v };
  localStorage.setItem("settings:" + s.storageID, JSON.stringify(next));
  s.prefs = next;
  draw();
}
export async function api(
  route: string,
  body?: any,
  method = body ? "POST" : "GET",
) {
  const r = await fetch(endpoints.api + "/" + route, {
    method,
    headers: {
      ...(s.token ? { Authorization: "Bearer " + s.token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok)
    throw Error(
      r.headers.get("content-type")?.includes("text/plain")
        ? (await r.text()).slice(0, 200)
        : "Сервис временно недоступен",
    );
  return r.json();
}
function normalize(lib: any): Library {
  const empty = defaults();
  return Object.fromEntries(
    Object.entries(empty).map(([k, v]) => [k, lib?.[k] ?? v]),
  ) as Library;
}
const localKey = () => "library:" + s.storageID;
export async function enter(data?: any) {
  s.profile = data?.profile;
  s.external = !!data?.external;
  s.name = data?.name || "Гость";
  s.storageID = data?.storageID || s.name;
  s.provider = data?.provider || "";
  s.token = data?.token || "";
  s.shared = !!data?.shared;
  s.mail = data?.mail || "";
  s.recovery = data?.recovery || "";
  s.prefs = JSON.parse(localStorage.getItem("settings:" + s.storageID) || "{}");
  s.lib = normalize(
    data?.library ?? JSON.parse(localStorage.getItem(localKey()) || "{}"),
  );
  s.lib.Lists.forEach((l) => (l.IDs ??= []));
  s.source = platform();
  s.cached = pref("cacheIndex", {});
  // Old Deezer cache entries (< 550 KB) may be 30s fragments. Purge only those.
  const fragments = Object.keys(s.cached).filter(
    (id) => id.startsWith("dz:") && s.cached[id] < 550000,
  );
  for (const id of fragments) delete s.cached[id];
  s.history = pref("history", []);
  s.lib.Tracks.filter((t) => t.ID.startsWith("local:")).forEach((t) =>
    warm(t).catch(() => {}),
  );
  audio.volume = pref("volume", 0.7);
  audio.playbackRate = pref("speed", 1);
  if (pref("restore", 2)) {
    s.queue = pref("lastQueue", []).filter(full);
    if (pref("restore", 2) === 1) s.queue = s.queue.slice(0, 1);
    s.current = s.queue[0] ?? null;
  }
  await applyProxy();
  if ([ALL, 7].includes(platform())) void catalog();
  else if (s.shared) void refreshShared().catch(notice);
  if (native && pref("autoUpdate", true)) {
    setTimeout(() => void checkUpdates(true), 4500);
  }
  go(s.lib.Artists.length || pref("started") ? "home" : "artists");
  if (s.recovery) modal("Код восстановления");
  else if (
    s.external &&
    /^listener_[a-f0-9]{6}$/.test(s.name) &&
    !pref("askedUsername")
  ) {
    setPref("askedUsername", true);
    modal("Выберите юзернейм");
  }
}
let writes = Promise.resolve();
export async function logout() {
  await closeStation();
  await invoke("music_transport", { session: "" });
  await writes;
  if (s.token) await api("logout", {}).catch(() => {});
  audio.pause();
  await invoke("overlay", {
    enabled: false,
    width: 300,
    height: 60,
    position: 2,
  });
  location.reload();
}
export function save() {
  localStorage.setItem(localKey(), JSON.stringify(s.lib));
  if (s.token) {
    const body = structuredClone(s.lib);
    s.dirty = true;
    writes = writes
      .then(async () => {
        body.Revision = s.lib.Revision;
        s.lib.Revision = await api("library", body, "PUT");
        s.dirty = false;
        localStorage.setItem(localKey(), JSON.stringify(s.lib));
      })
      .catch((e) => {
        s.dirty = true;
        notice(e);
      });
  }
  draw();
}
export async function sync() {
  if (!s.token) return notice("Гостевая медиатека хранится на этом устройстве");
  await writes;
  if (
    s.dirty &&
    !confirm("Заменить несохранённые изменения версией с сервера?")
  )
    return;
  s.lib = normalize(await api("library"));
  s.lib.Lists.forEach((l) => (l.IDs ??= []));
  s.dirty = false;
  localStorage.setItem(localKey(), JSON.stringify(s.lib));
  notice("Медиатека обновлена");
}
export const toggle = (a: string[], v: string) =>
  a.includes(v) ? a.filter((t) => t !== v) : [...a, v];
export function remember(t: Track) {
  if (!s.lib.Tracks.some((v) => v.ID === t.ID)) {
    const { ID, Title, Artist, Album } = t;
    s.lib.Tracks.push({ ID, Title, Artist, Album });
  }
  if (t.Format)
    localStorage.setItem(
      "codec:" + t.ID,
      JSON.stringify({
        Format: t.Format,
        SampleRate: t.SampleRate,
        Bits: t.Bits,
      }),
    );
  if (t.link) localStorage.setItem("link:" + t.ID, t.link);
  if (t.art && !t.art.startsWith("/"))
    localStorage.setItem("art:" + t.ID, t.art);
}
export const art = (t: Track) =>
  pref("cover", "") ||
  artCache.get(t.ID) ||
  t.art ||
  localStorage.getItem("art:" + t.ID) ||
  releases.find((v) => v.ID === t.ID)?.art ||
  avatar(t.Artist);
export function tracks(ids: string[]) {
  return ids
    .map((id) => s.lib.Tracks.find((t) => t.ID === id))
    .filter((v): v is Track => !!v);
}
export function like(t: Track) {
  remember(t);
  s.lib.Likes = toggle(s.lib.Likes, t.ID);
  if (s.lib.Likes.includes(t.ID) && pref("cache", true) && pref("cacheLike"))
    cache(t).catch(notice);
  save();
}
export function addTo(list: Playlist, t: Track) {
  remember(t);
  if (!list.IDs.includes(t.ID)) {
    if (pref("append")) list.IDs.push(t.ID);
    else list.IDs.unshift(t.ID);
    if (pref("cache", true) && pref("cacheList")) cache(t).catch(notice);
  }
  save();
  modal("");
  notice("Сохранено в «" + list.Name + "»");
}
export async function social(Kind?: string, Value = "", Room = "") {
  if (!s.token) {
    if (Kind) notice("Войдите в аккаунт для общения");
    return;
  }
  const data = await api("social", Kind ? { Kind, Value, Room } : undefined);
  if (data.shared && !s.shared) {
    s.shared = true;
    void applyProxy();
    void refreshShared(true).catch(notice);
  }
  if (data.shared === false && s.shared) {
    prepareNext();
    clearShared();
    void applyProxy();
    if (s.tab === 4) s.tab = 1;
  }
  s.social = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, v ?? []]),
  ) as Record<string, any[]>;
  draw();
}
const db = new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open("nodeshift", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("audio");
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
export async function file(id: string, value?: Blob | null) {
  const store = (await db)
    .transaction("audio", value === undefined ? "readonly" : "readwrite")
    .objectStore("audio");
  const key = s.storageID + ":" + id;
  const req =
    value === undefined
      ? store.get(key)
      : value === null
        ? store.delete(key)
        : store.put(value, key);
  return new Promise<Blob | undefined>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as any);
    req.onerror = () => reject(req.error);
  });
}
export const bytes = () => Object.values(s.cached).reduce((a, b) => a + b, 0);
const GB = 1024 ** 3;
async function store(t: Track, blob: Blob) {
  const limit = [1, 2, 5, 10, Infinity][pref("limit", 1)] * GB;
  if (bytes() + blob.size > limit)
    throw Error("Недостаточно места в хранилище");
  await file(t.ID, blob);
  s.cached[t.ID] = blob.size;
  setPref("cacheIndex", s.cached);
}
export async function importFiles(files: File[]) {
  const audioFiles = files.filter(
    (f) => !f.name.match(/\.(lrc|txt|gif|webp|mp4|webm|jpg|jpeg|png)$/i),
  );
  if (!audioFiles.length)
    throw Error("Выберите аудио вместе с файлами оформления");
  for (const f of audioFiles) {
    const [first, ...rest] = f.name.replace(/\.[^.]+$/, "").split(" - ");
    const t = {
      ID: "local:" + crypto.randomUUID(),
      Artist: rest.length ? first : "На устройстве",
      Title: rest.join(" - ") || first,
      Album: "",
    };
    const side = (pattern: RegExp) =>
      files.find(
        (v) =>
          v.name.replace(/\.[^.]+$/, "") === f.name.replace(/\.[^.]+$/, "") &&
          pattern.test(v.name),
      );
    await metadata(
      f,
      t,
      side(/\.(lrc|txt)$/i),
      side(/\.(jpg|jpeg|png|webp)$/i),
      side(/\.(gif|mp4|webm)$/i),
    );
    await store(t, f);
    remember(t);
    save();
  }
  go("list", "Скачанные");
}
export async function clearCache(includeLocal: boolean) {
  if (
    includeLocal &&
    !confirm(
      "Удалить из приложения копии импортированной музыки? Исходные файлы останутся на диске.",
    )
  )
    return;
  for (const id of Object.keys(s.cached))
    if (!id.startsWith("local:") || includeLocal) {
      await file(id, null);
      delete s.cached[id];
    }
  setPref("cacheIndex", s.cached);
  notice("Хранилище очищено");
}
export function canRouteMusic() {
  return (
    !!native &&
    s.shared &&
    !!s.token &&
    endpoints.api === "https://api.nodeshift.pw"
  );
}
export function proxyMode() {
  const idx = pref("proxy", canRouteMusic() ? 2 : 1);
  return idx === 2 && !canRouteMusic() ? 1 : idx;
}
let changes = Promise.resolve();
export function panel(action: string, link?: string, bounds?: number[]) {
  changes = changes
    .then(() => invoke("music_panel", { action, link, bounds }))
    .catch(notice);
  return changes;
}
export function closeStation() {
  if (!s.station) return changes;
  if (s.station.player) {
    s.station.player.close();
    s.current = null;
    s.playing = false;
    s.queue = [];
  }
  s.station = null;
  draw();
  return panel("close");
}
export function openStation(link: string, source: number, title: string) {
  stopForProvider();
  s.embed = "";
  s.station = { link, source, title };
  go("player");
}
export async function applyProxy() {
  const idx = proxyMode();
  await closeStation();
  try {
    await invoke("proxy", {
      address: ["", "system", "system", pref("proxyURL", "")][idx] || "",
    });
    await invoke("music_transport", {
      session: idx === 2 ? s.token : "",
      profile: s.token ? s.storageID : "",
    });
  } catch (e) {
    notice(e);
  }
}
async function sourceResults(
  q: string,
  source: number,
  signal?: AbortSignal,
): Promise<Track[]> {
  if ([6, 7, 8].includes(source)) return fullSearch(q, source);
  const key = sourceKeys[source];
  if (!key) return [];
  const timeout = AbortSignal.timeout(15000);
  const r = await fetch(
    endpoints.catalog + "/search?" + new URLSearchParams({ q, src: key }),
    {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    },
  );
  if (!r.ok) throw Error(services[source] + " недоступен");
  const items: Track[] = await r.json();
  return items.filter((t) => origin(t) === source && t.Title && t.Artist);
}

function combine(groups: Map<number, Track[]>) {
  const found: Track[] = [];
  const seen = new Set<string>();
  const add = (track?: Track) => {
    if (track && !seen.has(track.ID)) {
      seen.add(track.ID);
      found.push(track);
    }
  };
  // Always keep local recordings first. Interleave providers so a slow one never blocks the list.
  for (const src of [6, 7]) groups.get(src)?.forEach(add);
  const remote = catalogs.slice(2).map((i) => groups.get(i) || []);
  for (let i = 0; i < Math.max(...remote.map((arr) => arr.length)); i++)
    for (const list of remote) add(list[i]);
  return found;
}

let searchID = 0;
let activeQuery: AbortController | undefined;
export async function search(
  q: string,
  requested = s.search ? s.source : platform(),
) {
  const source = platform() === ALL ? requested : platform();
  const id = ++searchID;
  activeQuery?.abort();
  const controller = (activeQuery = new AbortController());
  const query = q.trim();
  s.query = q;
  s.source = source;
  s.search = true;
  s.results = [];
  s.searchError = "";
  s.busy = !!query && !/^https?:\/\//i.test(query) && !webOnly.includes(source);
  draw();
  if (!s.busy) return;
  if (source !== 6) await new Promise((resolve) => setTimeout(resolve, 260));
  if (id !== searchID || !s.search) return;
  const groups = new Map<number, Track[]>();
  const sources = source === ALL ? catalogs : [source];
  let failures = 0;
  await Promise.all(
    sources.map(async (src) => {
      try {
        const result = await sourceResults(query, src, controller.signal);
        if (id !== searchID || !s.search) return;
        groups.set(src, result);
        s.results = source === ALL ? combine(groups) : result;
        if (s.results.length) {
          s.busy = false;
          draw();
        }
      } catch {
        failures++;
      }
    }),
  );
  if (id !== searchID || !s.search) return;
  if (!s.results.length && failures)
    s.searchError =
      source === 2
        ? "Каталог не подключён. Поиск доступен на сайте " +
          services[source] +
          "."
        : "Нет результатов в доступных каталогах";
  s.busy = false;
  draw();
}
export function logQuery() {
  if (s.query.trim()) {
    s.history = [s.query, ...s.history.filter((q) => q !== s.query)].slice(
      0,
      10,
    );
    setPref("history", s.history);
  }
}
const isCatalogStream = (t: Track) => /^(ia|dz|sc|ytm|yt):/.test(t.ID);
const streamURL = (t: Track) => {
  const p = new URLSearchParams({ id: t.ID });
  if (t.Artist) p.set("artist", t.Artist);
  if (t.Title) p.set("title", t.Title);
  if (t.duration) p.set("duration", String(Math.round(t.duration)));
  if (t.link) p.set("link", t.link);
  return endpoints.catalog + "/stream?" + p.toString();
};
let activeHls: { destroy(): void } | null = null;
let hlsModule: Promise<typeof import("hls.js")> | null = null;
function loadHls() {
  return (hlsModule ??= import("hls.js"));
}
function clearHls() {
  if (activeHls) {
    activeHls.destroy();
    activeHls = null;
  }
}
let upcoming:
  | {
      id: string;
      pending?: Promise<Blob | undefined>;
      blob?: Blob;
      controller: AbortController;
    }
  | undefined;
let sequence = 0,
  objectURL = "",
  playingBlob: Blob | undefined;
async function download(t: Track, signal?: AbortSignal) {
  const url = isCatalogStream(t) ? streamURL(t) : (await resolve(t)).stream;
  if (!url) throw Error("Файл недоступен на этом устройстве");
  const result = await fetch(url, { signal });
  if (!result.ok) throw Error("Не удалось сохранить аудио");
  return result.blob();
}
function prepareNext(t?: Track) {
  if (upcoming?.id === t?.ID && pref("preload", true)) return;
  upcoming?.controller.abort();
  upcoming = undefined;
  if (!t || !full(t) || s.shuffle || !pref("preload", true)) return;
  const controller = new AbortController();
  upcoming = { id: t.ID, controller };
  if (s.cached[t.ID]) {
    upcoming.pending = file(t.ID).catch(() => undefined);
  } else if (isShared(t)) {
    const maxPreloadSeconds = 600;
    if (!t.duration || t.duration <= maxPreloadSeconds) {
      const next = upcoming;
      void download(t, controller.signal)
        .then((blob) => {
          if (next === upcoming) next.blob = blob;
        })
        .catch(() => {});
    }
  } else if (/^(sc|dz|ytm|yt):/.test(t.ID)) {
    const p = new URLSearchParams({ id: t.ID });
    if (t.Artist) p.set("artist", t.Artist);
    if (t.Title) p.set("title", t.Title);
    if (t.duration) p.set("duration", String(Math.round(t.duration)));
    if (t.link) p.set("link", t.link);
    if (t.ID.startsWith("sc:")) void loadHls();
    fetch(endpoints.catalog + "/resolve?" + p.toString(), {
      signal: controller.signal,
    }).catch(() => {});
  } else {
    const src = t.stream || (isCatalogStream(t) ? streamURL(t) : "");
    if (src) {
      const audioHint = new Audio();
      audioHint.preload = "metadata";
      audioHint.src = src;
      controller.signal.addEventListener(
        "abort",
        () => {
          audioHint.removeAttribute("src");
          audioHint.load();
        },
        { once: true },
      );
    }
  }
}
export async function cache(t: Track) {
  if (!full(t)) return;
  if (t.hls) {
    notice("HLS-поток нельзя сохранить файлом");
    return;
  }
  if (s.cached[t.ID]) return;
  const blob =
    t.ID === s.current?.ID && playingBlob ? playingBlob : await download(t);
  await store(t, blob);
  remember(t);
  save();
  notice("Трек сохранён на устройстве");
}
export function stopForProvider() {
  void closeStation();
  clearHls();
  sequence++;
  audio.pause();
  s.loading = false;
  s.search = false;
  prepareNext();
}
export async function play(
  track: Track,
  queue: Track[] = [track],
  keepPage = false,
) {
  if (s.station) void closeStation();
  const id = ++sequence;
  if (s.search) {
    logQuery();
    activeQuery?.abort();
  }
  s.search = false;
  s.loading = true;
  s.embed = "";
  audio.pause();
  if (upcoming?.id !== track.ID) prepareNext();
  draw();
  try {
    let t = track;
    if (t.ID.startsWith("ref:")) {
      const q = t.Artist.split(",")[0] + " " + t.Title;
      const src = platform();
      const hits =
        src === ALL
          ? localTracks().concat(available)
          : await sourceResults(q, src).catch(() => []);
      if (id !== sequence) return;
      const match = hits.find((v) => identical(v, t));
      if (!match) return void search(q);
      t = match;
    }
    if (!full(t)) {
      if (s.shared) await refreshShared().catch(() => {});
      if (id !== sequence) return;
      const local = exactRecording(t);
      if (!local) {
        const { openRecording } = await import("./providers");
        if (id === sequence) openRecording(t, queue, keepPage);
        return;
      }
      t = local;
    }
    const ready =
      upcoming?.id === t.ID
        ? (upcoming.blob ?? (await upcoming.pending))
        : undefined;
    if (t.ID.startsWith("sc:")) void loadHls();
    if (!ready && !s.cached[t.ID]) t = await resolve(t);
    if (id !== sequence) return;
    const blob = ready ?? (s.cached[t.ID] ? await file(t.ID) : undefined);
    const source = t.stream || (isCatalogStream(t) ? streamURL(t) : "");
    if (!blob && !source) throw Error("Файл недоступен на этом устройстве");
    if (id !== sequence) return;
    prepareNext();
    clearHls();
    if (objectURL) URL.revokeObjectURL(objectURL);
    playingBlob = blob;
    objectURL = blob ? URL.createObjectURL(blob) : "";
    audio.crossOrigin =
      objectURL || isShared(t) || source.startsWith("http://127.0.0.1")
        ? "anonymous"
        : null;
    applyEq();
    audio.onerror = () => {
      if (id === sequence) notice("Поток недоступен. Выберите другую версию.");
    };
    if (t.duration)
      localStorage.setItem("duration:" + t.ID, String(t.duration));
    else t.duration = Number(localStorage.getItem("duration:" + t.ID) || 0);
    audio.playbackRate = pref("speed", 1);
    if (isShared(t)) t = { ...t, stream: undefined, Shared: true };
    s.current = t;
    s.queue = [
      t,
      ...queue.filter((v) => playable(v) && v.ID !== track.ID && v.ID !== t.ID),
    ];
    let started: Promise<void>;
    if (!objectURL && t.hls) {
      const { default: Hls } = await loadHls();
      if (id !== sequence) return;
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          startFragPrefetch: true,
          maxBufferLength: 15,
          maxMaxBufferLength: 30,
          lowLatencyMode: false,
        });
        activeHls = hls;
        hls.on(Hls.Events.ERROR, (_, ev) => {
          if (ev.fatal && id === sequence)
            notice("Поток недоступен. Выберите другую версию.");
        });
        hls.attachMedia(audio);
        hls.loadSource(source);
        started = new Promise<void>((res, rej) => {
          hls.once(Hls.Events.MANIFEST_PARSED, () => {
            if (id !== sequence) return res();
            audio.play().then(res, rej);
          });
        });
      } else {
        audio.src = source;
        started = audio.play();
      }
    } else {
      audio.src = objectURL || source;
      started = audio.play();
    }
    draw();
    await started;
    if (id !== sequence) return;
    prepareNext(s.queue[1]);
    prefetch(s.queue);
    setPref("lastQueue", s.queue);
  } catch (e) {
    if (
      id === sequence &&
      !(e instanceof DOMException && e.name === "AbortError")
    )
      notice(e);
  } finally {
    if (id === sequence) {
      s.loading = false;
      draw();
    }
  }
}
export async function wave(mode = 0) {
  const local = localTracks();
  const src = platform();
  if (src === 6 || (src === ALL && mode === 3)) {
    if (local.length) return play(local[0], local);
    return notice("Добавьте музыку в медиатеку");
  }
  const names = [
    ...new Set([...s.lib.Artists, ...tracks(s.lib.Likes).map((t) => t.Artist)]),
  ];
  const seeds =
    mode === 0 && names.length
      ? names
      : mode === 2
        ? artists.slice(20)
        : ["Alex G", "Lil Peep", "Кишлак", "CUPSIZE", "FACE"];
  const start = Math.floor(Math.random() * seeds.length);
  s.loading = true;
  draw();
  const id = ++sequence;
  const query = seeds[start];
  if (![7, 8, 12, ALL].includes(src)) {
    const hits = await sourceResults(query, src).catch(() => []);
    if (sequence !== id) return;
    s.loading = false;
    const copies = hits.map(exactRecording).filter((t): t is Track => !!t);
    if (copies.length) return play(copies[0], copies);
    if ([0, 1, 5, 11].includes(src) && hits.length) return play(hits[0]);
    return search(query, src);
  }
  const matches = (t: Track) =>
    !names.length ||
    names.some((name) => name.toLowerCase() === t.Artist.toLowerCase());
  const preferred = src === ALL ? local.concat(available).filter(matches) : [];
  if ((src === 7 || src === ALL) && s.shared) {
    await refreshShared().catch(() => {});
    if (id !== sequence) return;
    if (s.sharedTracks.length && (src === 7 || !preferred.length)) {
      const picks = s.sharedTracks.filter(matches);
      const pool = picks.length ? picks : s.sharedTracks;
      return play(pool[Math.floor(Math.random() * pool.length)], pool);
    }
  }
  const jobs: Promise<Track[]>[] = [];
  if (src === 7 || src === ALL)
    jobs.push(catalog().then((items) => items.filter(matches)));
  if (!preferred.length && !(src === ALL && local.length)) {
    for (const target of src === ALL ? [8, 12] : src === 7 ? [] : [src])
      jobs.push(sourceResults(query, target).catch(() => []));
  }
  const first = preferred.length
    ? preferred
    : await Promise.any(
        jobs.map(async (job) => {
          const tracks = await job;
          if (!tracks.length) throw Error("empty");
          return tracks;
        }),
      ).catch(() => [] as Track[]);
  if (id !== sequence) return;
  s.loading = false;
  if (first.length) {
    const t = first[Math.floor(Math.random() * first.length)];
    const started = play(t, first);
    const current = sequence;
    void Promise.all(jobs).then((lists) =>
      started.then(() => {
        if (sequence !== current || !s.current) return;
        const seen = new Set(s.queue.map((v) => v.ID));
        const extras = lists
          .flat()
          .filter((x) => !seen.has(x.ID) && seen.add(x.ID));
        for (let i = extras.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [extras[i], extras[j]] = [extras[j], extras[i]];
        }
        s.queue.push(...extras);
        prepareNext(s.queue[1]);
        setPref("lastQueue", s.queue);
      }),
    );
    return started;
  }
  if (src === ALL && local.length) return play(local[0], local);
  return search(query, src);
}
export function pause() {
  if (s.station?.player) return s.station.player.toggle();
  if (s.station) return go("player");
  if (s.embed) {
    s.embed = "";
    draw();
  }
  if (!s.current) return wave(pref("localWave") ? 3 : 0);
  if (!audio.src) return play(s.current, s.queue);
  if (audio.paused) audio.play().catch(notice);
  else audio.pause();
}
let previous: Track[] = [];
export function skip(back = false) {
  if (back) {
    const t = previous.pop();
    if (t) return play(t, [t, ...s.queue], true);
    if (s.station?.player) return s.station.player.seek(0);
    audio.currentTime = 0;
    return;
  }
  const rest = s.queue.slice(1);
  if (s.current && (rest.length || !s.station?.player))
    previous.push(s.current);
  if (rest.length)
    return play(
      rest[s.shuffle ? Math.floor(Math.random() * rest.length) : 0],
      rest,
      true,
    );
  if (s.station?.player) {
    if (s.playing) pause();
    return;
  }
  if (pref("continue", true)) return wave(pref("localWave") ? 3 : 0);
  audio.pause();
}
audio.onended = () => {
  if (!s.current) return;
  const seconds = Math.max(1, Math.round(audio.duration));
  if (s.token && Number.isFinite(seconds))
    api("social", { Kind: "listen", Value: String(seconds) }).catch(notice);
  setPref("listens", pref("listens", 0) + 1);
  if (
    full(s.current) &&
    !s.current.hls &&
    pref("cache", true) &&
    pref("cachePlayed", true)
  )
    cache(s.current).catch(notice);
  if (s.repeat) {
    audio.currentTime = 0;
    audio.play().catch(notice);
  } else skip();
};
audio.onplay = audio.onpause = () => {
  if (s.station) return;
  s.playing = !audio.paused;
  draw();
};
audio.onseeked = audio.ondurationchange = () => {
  broadcast();
};
channel.onmessage = (e) => {
  if (e.data === "pause") pause();
  if (e.data === "skip") skip();
  if (e.data === "ready") broadcast();
  if (e.data === "close") setPref("overlay", 0);
};
export function broadcast() {
  const t = s.current;
  channel.postMessage({
    title: t?.Title,
    artist: t?.Artist,
    art: t ? art(t) : "",
    playing: s.playing,
    prefs: s.prefs,
  });
  invoke("update_tray", {
    title: t ? t.Artist + " — " + t.Title : "",
    active: s.playing,
    liked: !!t && s.lib.Likes.includes(t.ID),
    logged: !!s.name,
    hide: !!pref("tray", true),
  });
  invoke("discord_presence", {
    enabled: !!pref("discord", true),
    title: t?.Title || "",
    artist: t?.Artist || "",
    art: t?.art || "",
    playing: s.playing,
    showArt: !!pref("rpcArt", true),
    showTime: !!pref("rpcTime", true),
    elapsed: position() || 0,
    duration: duration(),
  }).catch(() => {});
  invoke("playing", {
    title: pref("obs") ? t?.Title || "" : "",
    artist: t?.Artist || "",
    compact: !!pref("compact"),
    hide: !!pref("hidePaused") && !s.playing,
  });
}

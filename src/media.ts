import {
  state as s,
  draw,
  api,
  endpoints,
  file,
  pref,
  notice,
  type Track,
} from "./core";
import { host } from "./services";
export const clean = (text: string) =>
  text.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
export const identical = (a: Track, b: Track) =>
  clean(a.Title) === clean(b.Title) && clean(a.Artist) === clean(b.Artist);
const origins: Record<string, number> = {
  dz: 0,
  sc: 1,
  sp: 2,
  ym: 3,
  vk: 4,
  yt: 5,
  local: 6,
  ns: 7,
  wc: 8,
  am: 10,
  ytm: 11,
  ia: 12,
  bc: 13,
};
export const origin = (t: Track) => origins[t.ID.split(":")[0]] ?? 9;
export const full = (t: Track) =>
  /^(wc|ns|local|ia|dz|sc|ytm|yt):/.test(t.ID);
export function exactRecording(t: Track) {
  return localTracks()
    .concat(available)
    .find(
      (v) =>
        identical(t, v) &&
        (!t.duration || !v.duration || Math.abs(t.duration - v.duration) <= 2),
    );
}
export const path = (t: Track, k: string) =>
  host(
    k === "cover"
      ? parseInt(t.ID.slice(-1), 16) % 2
        ? "cdnl"
        : "cdn"
      : k === "audio"
        ? "stream"
        : "burmaldaka",
  ) +
  "/media/tracks/" +
  t.ID +
  "/" +
  k;
export const artCache = new Map<string, string>();
export type Line = {
  time: number;
  text: string;
  words?: { time: number; text: string }[];
};
export type Sheet = { lines: Line[]; source: string; timed: boolean };
export function lrc(raw: string, source: string): Sheet {
  const lines: Line[] = [],
    stamp = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g,
    word = /<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g;
  const seconds = (m: RegExpMatchArray) =>
    Number(m[1]) * 60 + Number(m[2].replace(":", "."));
  const adjust = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000;
  for (const line of raw.split(/\r?\n/)) {
    const words = Array.from(line.matchAll(word), (m) => ({
      time: seconds(m) + adjust,
      text: m[3],
    }));
    const text = line
      .replace(stamp, "")
      .replace(/<\d+:\d+(?:\.\d+)?>/g, "")
      .trim();
    if (!text) continue;
    for (const m of line.matchAll(stamp))
      lines.push({ time: seconds(m) + adjust, text, words });
  }
  if (lines.length)
    return {
      source,
      lines: lines.sort((a, b) => a.time - b.time),
      timed: true,
    };
  return {
    source,
    lines: raw
      .split(/\r?\n/)
      .filter((a) => a.trim() && !/^\[\w+:.*\]$/.test(a))
      .map((text) => ({ text, time: 0 })),
    timed: false,
  };
}
export async function sheet(
  t: Track,
  duration: number,
  signal: AbortSignal,
): Promise<Sheet | null> {
  const saved = await file("lyrics:" + t.ID);
  if (saved) return JSON.parse(await saved.text());
  if (isShared(t)) return null;
  if (t.ID.startsWith("ns:") && t.Lyrics !== false) {
    const res = await fetch(path(t, "lyrics"), { signal });
    if (res.ok) return lrc(await res.text(), "NodeShift");
  }
  if (
    !duration ||
    !(t.ID.startsWith("local:")
      ? pref("onlineLocal", false)
      : pref("onlineMeta", true)) ||
    t.ID.startsWith("wc:")
  )
    return null;
  const data = await api("enrich?" + params(t, duration, "lyrics"));
  if (signal.aborted || !data) return null;
  const result = lrc(data.synced || data.text || "", data.source);
  if (result.lines.length) await saveSheet(t, result);
  return result;
}
function params(t: Track, duration: number, type: string) {
  return new URLSearchParams({
    artist: t.Artist,
    title: t.Title,
    album: t.Album || "",
    duration: String(duration || 0),
    type,
  });
}
export async function saveSheet(t: Track, result: Sheet) {
  await file("lyrics:" + t.ID, new Blob([JSON.stringify(result)]));
}
export async function metadata(
  f: File,
  t: Track,
  side?: File,
  cover?: File,
  motion?: File,
) {
  try {
    const { parseBlob } = await import("music-metadata");
    const { common, format } = await parseBlob(f);
    if (common.title) t.Title = common.title;
    if (common.artist) t.Artist = common.artist;
    t.Album = common.album || "";
    t.duration = format.duration;
    t.Format =
      format.codec === "FLAC" ? "FLAC" : format.container || format.codec;
    t.SampleRate = format.sampleRate;
    t.Bits = format.bitsPerSample;
    const pic = common.picture?.[0];
    if (
      !cover &&
      pic &&
      pic.data.length < 12 * 1024 * 1024 &&
      /^image\/(png|jpe?g|gif|webp)$/.test(pic.format)
    )
      await file(
        "cover:" + t.ID,
        new Blob([Uint8Array.from(pic.data)], { type: pic.format }),
      );
    const embedded =
      common.lyrics?.find((l) => l.syncText?.length) || common.lyrics?.[0];
    if (!side && embedded) {
      const timed = embedded.syncText
        ?.filter((l) => l.timestamp != null)
        .map((l) => ({ time: l.timestamp! / 1000, text: l.text }));
      if (timed?.length && embedded.timeStampFormat === 2)
        await saveSheet(t, { lines: timed, source: "Теги файла", timed: true });
      else if (embedded.text)
        await saveSheet(t, lrc(embedded.text, "Теги файла"));
    }
  } catch {
    /* Some supported audio streams have no readable tag block. */
  }
  if (cover) await file("cover:" + t.ID, cover);
  if (motion) await file("motion:" + t.ID, motion);
  if (side) await saveSheet(t, lrc(await side.text(), "Файл " + side.name));
  await warm(t);
}
export async function warm(t: Track) {
  if (artCache.has(t.ID)) return;
  if (t.ID.startsWith("local:")) {
    const b = await file("cover:" + t.ID);
    if (b) {
      artCache.set(t.ID, URL.createObjectURL(b));
      draw();
    }
  }
}
const cachedMotion = new Map<string, string>();
export async function motionArt(t: Track, duration: number) {
  const own = await file("motion:" + t.ID);
  if (own)
    return (
      URL.createObjectURL(own) + (own.type.startsWith("image/") ? "#image" : "")
    );
  if (isShared(t)) return "";
  if (t.Motion) {
    const url = path(t, "motion");
    const data = await fetch(url, { method: "HEAD" });
    return (
      url +
      (data.headers.get("Content-Type")?.startsWith("image/") ? "#image" : "")
    );
  }
  if (
    !(t.ID.startsWith("local:")
      ? pref("onlineLocal", false)
      : pref("onlineMeta", true)) ||
    t.ID.startsWith("wc:")
  )
    return "";
  if (cachedMotion.has(t.ID)) return cachedMotion.get(t.ID)!;
  const data = await api("enrich?" + params(t, duration, "art"));
  const url = data?.motion || "";
  cachedMotion.set(t.ID, url);
  if (data?.image && !artCache.has(t.ID) && !t.art) {
    artCache.set(t.ID, data.image);
    draw();
  }
  return url;
}
export function toCatalog(t: Track): Track {
  return {
    ...t,
    stream: path(t, "audio"),
    art: t.Cover ? path(t, "cover") : undefined,
  };
}
export let available: Track[] = [];
let publicTracks: Track[] = [];
let pending: Promise<Track[]> | undefined,
  until = 0;
let sharedPending: Promise<void> | undefined;
let sharedUntil = 0;

export function refreshShared(force = false): Promise<void> {
  if (!s.shared || !s.token) return Promise.resolve();
  if (sharedPending && !force) return sharedPending;
  if (!force && Date.now() < sharedUntil) return Promise.resolve();
  const request = api("catalog?shared=list")
    .then((data) => {
      if (request !== sharedPending || !s.shared) return;
      s.sharedOwner = data.owner;
      s.sharedTracks = (data.tracks || []).map((t: Track) => ({
        ...t,
        Shared: true,
        Lyrics: false,
      }));
      available = s.sharedTracks.concat(publicTracks);
      sharedUntil = Date.now() + 30000;
      draw();
    })
    .finally(() => {
      if (request === sharedPending) sharedPending = undefined;
    });
  sharedPending = request;
  return request;
}
export function clearShared() {
  s.shared = false;
  s.sharedOwner = false;
  s.sharedTracks = [];
  available = publicTracks;
  sharedUntil = 0;
}
export function isShared(t: Track) {
  return (
    !!t.Shared ||
    (t.ID.startsWith("ns:") && s.sharedTracks.some((v) => v.ID === t.ID))
  );
}
export async function catalog() {
  if (!pending || Date.now() > until) {
    until = Date.now() + 30000;
    pending = api("catalog")
      .then((items: Track[]) => (publicTracks = items.map(toCatalog)))
      .catch(() => publicTracks);
  }
  await Promise.all([pending, refreshShared().catch(() => {})]);
  available = s.sharedTracks.concat(publicTracks);
  return available;
}
export async function resolve(t: Track) {
  if (t.ID.startsWith("wc:") && !t.stream) {
    const got = await api("commons?id=" + t.ID.slice(3));
    if (got?.[0]) return got[0] as Track;
  }
  if (t.ID.startsWith("ns:")) {
    if (s.shared && !isShared(t)) await refreshShared();
    const item = available.find((v) => v.ID === t.ID) ?? t;
    if (isShared(item)) {
      const ticket = await api(
        "catalog?shared=play&id=" + encodeURIComponent(t.ID),
      );
      return {
        ...item,
        Shared: true,
        stream: path(t, "audio") + "?ticket=" + encodeURIComponent(ticket),
      };
    }
    return item.stream ? item : toCatalog(item);
  }
  if (/^(sc|dz|ytm|yt):/.test(t.ID)) {
    const p = new URLSearchParams({ id: t.ID });
    if (t.Artist) p.set("artist", t.Artist);
    if (t.Title) p.set("title", t.Title);
    if (t.duration) p.set("duration", String(Math.round(t.duration)));
    if (t.link) p.set("link", t.link);
    try {
      const r = await fetch(endpoints.catalog + "/resolve?" + p.toString(), {
        signal: AbortSignal.timeout(18000),
      });
      if (r.ok) {
        const meta = await r.json();
        return {
          ...t,
          hls: !!meta.hls,
          Title:
            !t.Title || /^(Track \d+|Deezer #\d+|[\w-]{11})$/.test(t.Title)
              ? meta.title || t.Title
              : t.Title,
          Artist:
            !t.Artist ||
            ["Deezer", "YouTube", "YouTube Music", "SoundCloud"].includes(
              t.Artist,
            )
              ? meta.artist || t.Artist
              : t.Artist,
          art: t.art || meta.art || undefined,
          duration: t.duration || meta.duration || undefined,
        };
      }
    } catch {
      /* fall through to direct stream attempt */
    }
  }
  return t;
}
export function localTracks() {
  return s.lib.Tracks.filter((t) => full(t) && !!s.cached[t.ID]);
}
export async function fullSearch(q: string, source: number) {
  const all =
    source === 8
      ? await api("commons?q=" + encodeURIComponent(q))
      : source === 7
        ? await catalog()
        : localTracks();
  if (source === 8 && !all) throw Error("Wikimedia Commons недоступен");
  const tokens = clean(q).split(" ");
  return (all as Track[]).filter(
    (t) =>
      source === 8 ||
      tokens.every((word) =>
        clean(t.Artist + " " + t.Title + " " + t.Album).includes(word),
      ),
  );
}
export function prefetch(queue: Track[]) {
  for (const t of queue.slice(0, 6)) {
    if (t.art) {
      const i = new Image();
      i.decoding = "async";
      i.src = t.art;
    } else warm(t).catch(notice);
  }
}

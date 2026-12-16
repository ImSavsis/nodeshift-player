import { playOnline } from "./onlinePlayer";
import { ArrowUpRight, X } from "lucide-react";
import {
  draw,
  external,
  type Track,
  go,
  invoke,
  native,
  notice,
  services,
  state as s,
  stopForProvider,
  play,
  openStation,
} from "./core";
import { serviceTitle, t } from "./i18n";
import { Icon, Service } from "./ui";
export function provider(input: string) {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password) return;
  const h = u.hostname,
    p = u.pathname,
    link = u.href;
  const item = (i: number, frame = "") => ({ i, frame, link });
  if (h === "open.spotify.com") {
    const m = p.match(
      /^\/(?:intl-\w+\/)?(track|album|playlist|episode)\/([a-zA-Z0-9]+)\/?$/,
    );
    if (m)
      return item(2, "https://open.spotify.com/embed/" + m[1] + "/" + m[2]);
  }
  if (h === "soundcloud.com" && /^\/[\w-]+\/[\w-]+/.test(p))
    return item(
      1,
      "https://w.soundcloud.com/player/?url=" + encodeURIComponent(link),
    );
  if (
    [
      "youtu.be",
      "www.youtube.com",
      "youtube.com",
      "music.youtube.com",
    ].includes(h)
  ) {
    const id = h === "youtu.be" ? p.slice(1) : u.searchParams.get("v");
    if (id && /^[\w-]{11}$/.test(id))
      return item(
        h === "music.youtube.com" ? 11 : 5,
        "https://www.youtube-nocookie.com/embed/" + id,
      );
  }
  if (h === "music.yandex.ru") {
    const m = p.match(/^\/album\/(\d+)(?:\/track\/(\d+))?\/?$/);
    if (m)
      return item(
        3,
        "https://music.yandex.ru/iframe/#" +
          (m[2] ? "track/" + m[2] + "/" : "album/") +
          m[1],
      );
  }
  if (h === "music.apple.com" && /^\/[a-z]{2}\/(album|song|playlist)\//.test(p))
    return item(10, "https://embed.music.apple.com" + p + u.search);
  if (h === "vk.com" && /^\/(music|audio)/.test(p)) return item(4);
  if (h === "archive.org" && /^\/details\//.test(p)) return item(12);
  if (h.endsWith(".bandcamp.com") || h === "bandcamp.com") return item(13);
  if (["deezer.com", "www.deezer.com"].includes(h)) {
    const m = p.match(/^\/(?:[a-z]{2}\/)?(track|album|playlist)\/(\d+)\/?$/);
    if (m) return item(0);
  }
}
export function browser(link: string) {
  if (native) invoke("external", { link }).catch(notice);
  else window.open(link, "_blank", "noopener,noreferrer");
}
export function openTrack(input: string) {
  const source = provider(input);
  if (!source)
    return notice(t("Проверьте ссылку на музыку", "Check the music link"));
  const parsed = new URL(source.link);
  const path = parsed.pathname;
  if (source.i === 0) {
    const dz = path.match(/^\/(?:[a-z]{2}\/)?track\/(\d{1,14})\/?$/);
    if (dz)
      return play({
        ID: "dz:" + dz[1],
        Artist: "Deezer",
        Title: "Track " + dz[1],
        Album: "",
        link: source.link,
      });
  }
  if (source.i === 5 || source.i === 11) {
    const id =
      parsed.hostname === "youtu.be"
        ? path.slice(1)
        : parsed.searchParams.get("v");
    if (id && /^[\w-]{11}$/.test(id))
      return play({
        ID: (source.i === 11 ? "ytm:" : "yt:") + id,
        Artist: source.i === 11 ? "YouTube Music" : "YouTube",
        Title: id,
        Album: "",
        link: source.link,
      });
  }
  if (source.i === 1) {
    const parts = path.split("/").filter(Boolean);
    if (
      parts.length === 2 &&
      ![
        "you",
        "search",
        "discover",
        "stream",
        "settings",
        "charts",
        "stations",
        "upload",
      ].includes(parts[0]) &&
      ![
        "tracks",
        "sets",
        "reposts",
        "likes",
        "albums",
        "popular-tracks",
      ].includes(parts[1])
    ) {
      return void crypto.subtle
        .digest("SHA-256", new TextEncoder().encode(path))
        .then((hash) => {
          const id = Array.from(new Uint8Array(hash).slice(0, 12), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("");
          return play({
            ID: "sc:" + id,
            Artist: parts[0],
            Title: parts[1].replace(/-/g, " "),
            Album: "SoundCloud",
            link: source.link,
          });
        });
    }
  }
  if (native && [0, 1].includes(source.i))
    return openStation(source.link, source.i, path);
  if (!source.frame) return browser(source.link);
  stopForProvider();
  s.embed = source.frame;
  s.original = source.link;
  go("player");
}
export function Widget() {
  const source = provider(s.original);
  if (!source || source.frame !== s.embed) return null;
  return (
    <section className="widget">
      <header>
        <Service i={source.i} />
        <h3>{serviceTitle(services[source.i])}</h3>
        <button className="soft" onClick={() => browser(source.link)}>
          {t("Открыть в браузере", "Open in browser")} <ArrowUpRight />
        </button>
        <Icon
          label={t("Закрыть виджет", "Close widget")}
          onClick={() => {
            s.embed = "";
            draw();
          }}
        >
          <X />
        </Icon>
      </header>
      <iframe
        title={serviceTitle(services[source.i])}
        src={source.frame}
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      />
      <p>
        {t(
          "Длительность и доступ к записи определяет сервис. Если требуется вход, откройте ссылку в браузере.",
          "Playback duration and access are controlled by the provider. If sign-in is required, open the link in your browser.",
        )}
      </p>
    </section>
  );
}

export function openRecording(
  t: Track,
  queue: Track[] = [t],
  keepPage = false,
) {
  const [key, id] = t.ID.split(":");
  const links: Record<string, string> = {
    dz: "https://www.deezer.com/track/" + id,
    yt: "https://www.youtube.com/watch?v=" + id,
    ytm: "https://music.youtube.com/watch?v=" + id,
    sp: "https://open.spotify.com/track/" + id,
  };
  const link = links[key] || t.link || localStorage.getItem("link:" + t.ID);
  const target = link && provider(link);
  if (target) {
    if (
      native &&
      (key === "dz" || key === "sc") &&
      target.i === (key === "dz" ? 0 : 1)
    )
      return playOnline(t, target.link, target.i, queue, keepPage);
    if (key === "yt" || key === "ytm" || key === "sc") return openTrack(link);
    return browser(target.link);
  }
  const i = ({ am: 10, ym: 3, sc: 1, vk: 4, bc: 13 } as Record<string, number>)[
    key
  ];
  if (i !== undefined) external(t.Artist + " " + t.Title, i, i === 1);
}

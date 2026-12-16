import { duration as playbackDuration, seek } from "./onlinePlayer";
import { useEffect, useRef, useState } from "react";
import {
  Captions,
  Upload,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from "lucide-react";
import {
  art,
  file,
  notice,
  pref,
  setPref,
  state as s,
  type Track,
} from "./core";
import { sheet, lrc, saveSheet, motionArt, type Sheet } from "./media";
import { pick, Icon } from "./ui";
export function AnimatedCover({ track: t }: { track: Track }) {
  const [url, set] = useState(""),
    [revision, rev] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const active =
    pref("canvas", true) &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = t.duration || playbackDuration();
  useEffect(() => {
    let alive = true,
      blob = "";
    set("");
    if (active)
      motionArt(t, duration)
        .then((u) => {
          if (u.startsWith("blob:")) blob = u;
          if (alive) set(u);
          else if (blob) URL.revokeObjectURL(blob.split("#")[0]);
        })
        .catch(() => {});
    return () => {
      alive = false;
      if (blob) URL.revokeObjectURL(blob.split("#")[0]);
    };
  }, [t, active, revision, !!duration]);
  useEffect(() => {
    const v = video.current;
    if (!v || !url) return;
    let alive = true,
      remove = () => {};
    if (url.includes(".m3u8")) {
      import("hls.js")
        .then(({ default: Hls }) => {
          if (!alive || !Hls.isSupported()) return;
          const hls = new Hls({
            maxBufferLength: 10,
            capLevelToPlayerSize: true,
          });
          hls.on(Hls.Events.ERROR, (_, ev) => {
            if (ev.fatal) set("");
          });
          hls.loadSource(url);
          hls.attachMedia(v);
          remove = () => hls.destroy();
        })
        .catch(() => set(""));
    } else v.src = url;
    return () => {
      alive = false;
      remove();
    };
  }, [url]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (s.playing) v.play().catch(() => {});
    else v.pause();
  }, [url, s.playing]);
  return (
    <>
      <img width="360" height="360" alt="" src={art(t)} />
      {url.endsWith("#image") ? (
        <img
          width="360"
          height="360"
          alt=""
          className="motionCover"
          src={url}
        />
      ) : (
        url && (
          <video
            muted
            playsInline
            loop
            ref={video}
            className="motionCover"
            onError={() => set("")}
          />
        )
      )}
      <div className="coverTools">
        <Icon
          label="Своя живая обложка"
          onClick={() =>
            pick("video/webm,video/mp4,image/gif,image/webp", async ([f]) => {
              if (f.size > 32 * 1024 * 1024)
                throw Error("Выберите файл до 32 МБ");
              await file("motion:" + t.ID, f);
              setPref("canvas", true);
              rev((r) => r + 1);
            })
          }
        >
          <Upload />
        </Icon>
        <Icon
          label="Сбросить обложку"
          onClick={() =>
            file("motion:" + t.ID, null).then(() => rev((r) => r + 1))
          }
        >
          <RotateCcw />
        </Icon>
      </div>
    </>
  );
}
export function Lyrics({
  track: t,
  elapsed,
}: {
  track: Track;
  elapsed: number;
}) {
  const [data, set] = useState<Sheet | null>(),
    [revision, rev] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const duration = t.duration || playbackDuration(),
    key = "offset:" + t.ID;
  const offset = pref(key, 0),
    now = elapsed + offset;
  const current = data?.timed
    ? data.lines.findLastIndex((l) => l.time <= now)
    : -1;
  useEffect(() => {
    const abort = new AbortController();
    set(undefined);
    sheet(t, duration, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) set(result);
      })
      .catch(() => {
        if (!abort.signal.aborted) set(null);
      });
    return () => abort.abort();
  }, [t, !!duration, revision]);
  useEffect(() => {
    if (!box.current || current === undefined || current < 0) return;
    const node = box.current.children[current] as HTMLElement;
    if (node)
      box.current.scrollTo({
        top: node.offsetTop - box.current.clientHeight * 0.38,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  }, [current]);
  return (
    <section className="lyrics">
      <header>
        <Captions />
        <h3>Текст</h3>
        <small>{data?.source}</small>
        <button
          className="soft"
          style={{ marginLeft: "auto" }}
          onClick={() =>
            pick(".lrc,.txt", async ([f]) => {
              if (f.size > 1e6) throw Error("Файл до 1 МБ");
              const result = lrc(await f.text(), "Мой файл");
              await saveSheet(t, result);
              set(result);
            })
          }
        >
          <Upload />
          LRC / TXT
        </button>
        <Icon
          label="Найти заново"
          onClick={() =>
            file("lyrics:" + t.ID, null).then(() => rev((n) => n + 1))
          }
        >
          <RotateCcw />
        </Icon>
      </header>
      {data?.timed && (
        <div className="offset">
          <Icon
            label="Уменьшить сдвиг"
            onClick={() => setPref(key, offset - 0.5)}
          >
            <ChevronDown />
          </Icon>
          <button onClick={() => setPref(key, 0)}>
            Сдвиг {offset.toFixed(1)} с
          </button>
          <Icon
            label="Увеличить сдвиг"
            onClick={() => setPref(key, offset + 0.5)}
          >
            <ChevronUp />
          </Icon>
        </div>
      )}
      {!data?.lines.length ? (
        <p>
          {data === undefined
            ? "Ищем текст…"
            : "Нет точного совпадения. Загрузите LRC или TXT."}
        </p>
      ) : (
        <div ref={box} className="lines">
          {data.lines.map((l, i) => (
            <button
              key={i}
              className={current === i ? "sung" : ""}
              disabled={!data.timed}
              onClick={() => {
                if (!playbackDuration()) return notice("Запустите трек");
                seek(
                  Math.max(0, Math.min(playbackDuration(), l.time - offset)),
                );
              }}
            >
              {l.words?.length
                ? l.words.map((w, j) => (
                    <span key={j} className={now >= w.time ? "lit" : ""}>
                      {w.text}
                    </span>
                  ))
                : l.text}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

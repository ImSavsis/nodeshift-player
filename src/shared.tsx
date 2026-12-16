import { useEffect, useState } from "react";
import { CloudUpload, Music2, Play, RefreshCw, Search } from "lucide-react";
import {
  api,
  draw,
  endpoints,
  notice,
  play,
  state as s,
  type Track,
} from "./core";
import { clean, refreshShared } from "./media";
import { Icon, Rows, pick } from "./ui";
import { t } from "./i18n";

const MAX_UPLOAD_BYTES = 90 * 1024 ** 2;
const UPLOAD_TIMEOUT = 180000;

async function sendRecording(file: File) {
  if (file.size > MAX_UPLOAD_BYTES)
    throw Error(t("Файл больше 90 МБ", "File exceeds 90 MB"));
  const [first, ...rest] = file.name.replace(/\.[^.]+$/, "").split(" - ");
  const { parseBlob } = await import("music-metadata");
  const tags = await parseBlob(file, { skipCovers: true })
    .then((m) => m.common)
    .catch(() => undefined);
  const title = tags?.title || rest.join(" - ") || first;
  const artist = tags?.artist || (rest.length ? first : s.name);
  const params = new URLSearchParams({
    shared: "upload",
    title,
    artist,
    album: tags?.album || "",
  });
  const response = await fetch(endpoints.api + "/catalog?" + params, {
    method: "POST",
    body: file,
    headers: { Authorization: "Bearer " + s.token },
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT),
  });
  if (!response.ok)
    throw Error(
      response.headers.get("content-type")?.startsWith("text/plain")
        ? (await response.text()).trim()
        : t("Ошибка загрузки", "Upload failed"),
    );
}
async function upload(files: File[]) {
  if (!files.length || s.uploadProgress) return;
  let failed = 0,
    reason = "";
  try {
    for (const [index, file] of files.entries()) {
      s.uploadProgress = index + 1 + " / " + files.length + " · " + file.name;
      draw();
      try {
        await sendRecording(file);
      } catch (e) {
        failed++;
        reason = file.name + " · " + (e as Error).message;
      }
    }
    await refreshShared(true);
    notice(
      failed
        ? t("Не загружено · ", "Failed · ") + failed + " · " + reason
        : t("Каталог обновлён", "Catalog updated"),
    );
  } finally {
    s.uploadProgress = "";
    draw();
  }
}

async function removeRecording(track: Track) {
  if (
    !confirm(
      t(
        "Убрать запись из общего каталога? Скачанные копии останутся на устройствах.",
        "Remove from the shared catalog? Downloaded copies will remain on devices.",
      ) +
        "\n" +
        track.Artist +
        " — " +
        track.Title,
    )
  )
    return;
  await api(
    "catalog?shared=remove&id=" + encodeURIComponent(track.ID),
    undefined,
    "DELETE",
  );
  await refreshShared(true);
}

export function SharedLibrary() {
  const [query, setQuery] = useState("");
  const [lossless, setLossless] = useState(false);
  const [busy, setBusy] = useState(true);
  async function reload() {
    setBusy(true);
    try {
      await refreshShared(true);
    } catch (e) {
      notice(e);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  const count = s.sharedTracks.filter((t) => t.Format === "FLAC").length;
  const minutes = Math.round(
    s.sharedTracks.reduce((n, t) => n + (t.duration || 0), 0) / 60,
  );
  const items = s.sharedTracks.filter(
    (track) =>
      (!lossless || track.Format === "FLAC") &&
      clean(track.Artist + " " + track.Title + " " + track.Album).includes(
        clean(query),
      ),
  );
  return (
    <section className="sharedLibrary">
      <div className="sharedInfo">
        <div>
          <h2>{t("Общий каталог", "Shared catalog")}</h2>
          <small>
            {t("Записей", "Tracks")} · {s.sharedTracks.length}　 {minutes}{" "}
            {t("мин", "min")}　 {count} FLAC
          </small>
        </div>
        <Icon
          label={t("Обновить каталог", "Refresh catalog")}
          disabled={busy}
          onClick={() => void reload()}
        >
          <RefreshCw className={busy ? "loading" : ""} />
        </Icon>
        {s.sharedOwner && (
          <button
            className="white pill"
            disabled={!!s.uploadProgress}
            onClick={() =>
              pick(".mp3,.flac,.wav,.ogg,.opus,.aac,.m4a", upload, true)
            }
          >
            <CloudUpload />
            {t("Загрузить треки", "Upload tracks")}
          </button>
        )}
      </div>
      <p>
        {s.sharedOwner
          ? t(
              "До пяти друзей могут слушать и скачивать записи. FLAC сохраняется целиком, включая теги. Другие форматы конвертируются в MP3 128 кбит/с. До 90 МБ и 1 часа на файл.",
              "Up to five friends can listen and save copies. FLAC keeps the original file and tags. Other files convert to MP3 128 kbps. Up to 90 MB and one hour per file.",
            )
          : t(
              "Музыка, которой с вами поделился владелец каталога.",
              "Music shared with you by the catalog owner.",
            )}
      </p>
      {s.uploadProgress && (
        <p role="status">
          {t("Загрузка", "Uploading")} · {s.uploadProgress}
        </p>
      )}
      {s.sharedTracks.length > 0 && (
        <div className="sharedControls">
          <label>
            <Search />
            <input
              placeholder={t("Поиск в каталоге", "Search catalog")}
              aria-label={t("Поиск в каталоге", "Search catalog")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {(count > 0 || lossless) && (
            <button
              className="formatFilter soft pill"
              aria-pressed={lossless}
              onClick={() => setLossless((v) => !v)}
            >
              {t("Только FLAC", "FLAC only")}
            </button>
          )}
          <button
            className="white pill"
            disabled={!items.length}
            onClick={() => play(items[0], items)}
          >
            <Play />
            {t("Слушать всё", "Play all")}
          </button>
        </div>
      )}
      {!items.length && !busy && (
        <div className="sharedEmpty">
          <Music2 />
          {query
            ? t("Ничего не найдено", "No matches")
            : t("В каталоге пока нет треков", "No tracks in the catalog yet")}
        </div>
      )}
      <Rows
        items={items}
        remove={
          s.sharedOwner
            ? (id) => {
                const tr = items.find((v) => v.ID === id);
                if (tr) void removeRecording(tr).catch(notice);
              }
            : undefined
        }
      />
    </section>
  );
}

import { duration as playbackDuration, position, seek } from "./onlinePlayer";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  SiApplemusic,
  SiBandcamp,
  SiDeezer,
  SiInternetarchive,
  SiWikimediacommons,
  SiSpotify,
  SiSoundcloud,
  SiVk,
  SiYoutube,
  SiYoutubemusic,
} from "react-icons/si";
import { SharedLibrary } from "./shared";
import { SignInMethods, Signal } from "./login";
import { online } from "./services";
import { origin, full, exactRecording } from "./media";
import { AnimatedCover, Lyrics } from "./lyrics";
import { Station, StationMini, StationActions } from "./station";
import { openTrack, Widget, browser, provider } from "./providers";
import { modalTitle, serviceTitle, t } from "./i18n";
import { Captions, Layers } from "lucide-react";
import {
  UserRound,
  LockKeyhole,
  HardDrive,
  Search,
  Check,
  X,
  Plus,
  Heart,
  Download,
  LoaderCircle,
  ArrowUpRight,
  Disc3,
  ChevronLeft,
  ListMusic,
  Play,
  SkipForward,
  Pause,
  SkipBack,
  Volume2,
  Shuffle,
  Repeat1,
  AudioLines,
  Trash2,
  ArrowDownToLine,
} from "lucide-react";
import {
  state as s,
  draw,
  api,
  openStation,
  enter,
  go,
  notice,
  modal,
  search,
  renameUser,
  native,
  platform,
  platformIds,
  ALL,
  webOnly,
  external,
  logQuery,
  services,
  art,
  play,
  like,
  cache,
  remember,
  save,
  toggle,
  artists,
  avatar,
  fetchArtists,
  tracks,
  addTo,
  audio,
  pause,
  skip,
  sync,
  pref,
  setPref,
  importFiles,
  channel,
  logout,
  social,
  type ArtistCard,
  type Track,
} from "./core";
export function Icon({
  label,
  children,
  onClick,
  active = false,
  disabled = false,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon " + (active ? "active" : "")}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
export function Service({ i }: { i: number }) {
  return (
    <span
      className="service"
      style={{
        color: [
          "#a238ff",
          "#ff5500",
          "#1ed760",
          "#ffcf00",
          "#0077ff",
          "#ff1100",
          "currentColor",
          "#c3ff80",
          "#50bde6",
          "currentColor",
          "#ff4663",
          "#ff0033",
          "#d4d4d4",
          "#629aa9",
        ][i],
      }}
    >
      {
        [
          <SiDeezer />,
          <SiSoundcloud />,
          <SiSpotify />,
          <img src="/yandex-music.svg" width="21" height="21" alt="" />,
          <SiVk />,
          <SiYoutube />,
          <HardDrive />,
          <img src="/mark.svg" width="20" height="20" alt="" />,
          <SiWikimediacommons />,
          <Layers />,
          <SiApplemusic />,
          <SiYoutubemusic />,
          <SiInternetarchive />,
          <SiBandcamp />,
        ][i]
      }
    </span>
  );
}
export function Auth() {
  const [mode, change] = useState("login"),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const login = mode === "login",
    newUser = mode === "register";
  function swap(m: string) {
    change(m);
    fail("");
  }
  return (
    <div className="auth">
      <Signal />
      <div className="brand">
        <img src="/mark.svg" width="32" height="32" alt="" />
        nodeshift.pw
      </div>
      {online() ? (
        <SignInMethods />
      ) : (
        <form
          key={mode}
          onSubmit={async (e) => {
            e.preventDefault();
            wait(true);
            fail("");
            try {
              await enter(
                await api(
                  mode,
                  Object.fromEntries(new FormData(e.currentTarget)),
                ),
              );
            } catch (e) {
              fail((e as Error).message);
            } finally {
              wait(false);
            }
          }}
        >
          <h2>
            {login
              ? "С возвращением!"
              : newUser
                ? "Создать аккаунт"
                : "Восстановить доступ"}
          </h2>
          <p>
            {login
              ? "Введите свои данные для входа в аккаунт"
              : newUser
                ? "Придумайте логин и пароль для nodeshift.pw"
                : "Введите код, полученный при регистрации"}
          </p>
          <label>
            <UserRound />
            <input
              required
              maxLength={100}
              name="Login"
              autoComplete="username"
              placeholder={newUser ? "Логин" : "Логин или почта"}
            />
          </label>
          {!login && !newUser && (
            <label>
              <LockKeyhole />
              <input required name="Secret" placeholder="Код восстановления" />
            </label>
          )}
          <label>
            <LockKeyhole />
            <input
              required
              type="password"
              name="Password"
              minLength={8}
              maxLength={128}
              autoComplete={login ? "current-password" : "new-password"}
              placeholder={
                login ? "Пароль" : "Новый пароль, минимум 8 символов"
              }
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="white submit" disabled={busy}>
            {busy
              ? "Подождите…"
              : login
                ? "Войти"
                : newUser
                  ? "Создать"
                  : "Сменить пароль"}
          </button>
          {login ? (
            <>
              <div className="split">
                <span>
                  Нет аккаунта?{" "}
                  <button type="button" onClick={() => swap("register")}>
                    Создать
                  </button>
                </span>
                <button type="button" onClick={() => swap("recover")}>
                  Забыли пароль?
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              className="back"
              onClick={() => swap("login")}
            >
              Вернуться ко входу
            </button>
          )}
          <small>
            Войдя в систему, вы соглашаетесь с нашими{" "}
            <button
              type="button"
              onClick={() => modal("Условия использования")}
            >
              Условиями использования
            </button>{" "}
            и{" "}
            <button type="button" onClick={() => modal("Конфиденциальность")}>
              Политикой конфиденциальности
            </button>
          </small>
          <button className="guest" type="button" onClick={() => enter()}>
            Продолжить как гость
          </button>
        </form>
      )}
    </div>
  );
}
export function Artists() {
  const selected = s.lib.Artists;
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(42);
  const [remote, setRemote] = useState<ArtistCard[]>([]);
  const [charts, setCharts] = useState<ArtistCard[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    fetchArtists("")
      .then((items) => {
        if (active && items.length) setCharts(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRemote([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    const id = setTimeout(() => {
      fetchArtists(q)
        .then((items) => {
          if (active) setRemote(items);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 260);
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [query]);

  const qLower = query.trim().toLowerCase();
  const basePool = [
    ...new Set([
      ...selected,
      ...(query.trim() && platform() !== ALL ? [] : artists),
      ...charts.map((c) => c.name),
    ]),
  ];
  const visible = qLower
    ? [
        ...new Set([
          ...basePool.filter((a) => a.toLowerCase().includes(qLower)),
          ...remote.map((r) => r.name),
        ]),
      ]
    : basePool.slice(0, limit);

  return (
    <div className="onboard">
      <h1>{t("С кого начнём?", "Who should we start with?")}</h1>
      <p>
        {t(
          "Отметьте любимых артистов или найдите любого через поиск — по ним соберём «Мою волну» и «Мой вкус»",
          "Pick artists you love or search for anyone — we'll build My Wave and My Taste around them",
        )}
      </p>
      <div
        className="workSearch"
        style={{ maxWidth: 460, width: "100%", margin: "0 auto 18px" }}
      >
        <Search />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Найти любого артиста…", "Search any artist…")}
        />
        {query && (
          <Icon label={t("Очистить", "Clear")} onClick={() => setQuery("")}>
            <X />
          </Icon>
        )}
      </div>
      {loading && !visible.length && <LoaderCircle className="loading" />}
      <div className="artists">
        {visible.map((a) => (
          <button
            key={a}
            aria-pressed={selected.includes(a)}
            onClick={() => {
              s.lib.Artists = toggle(selected, a);
              save();
            }}
          >
            <div>
              <img src={avatar(a)} width="132" height="132" alt="" />
              {selected.includes(a) && (
                <b>
                  <Check />
                </b>
              )}
            </div>
            <strong>{a}</strong>
          </button>
        ))}
      </div>
      {!qLower && limit < basePool.length && (
        <button
          className="soft pill"
          style={{ marginBottom: 12 }}
          onClick={() => setLimit((n) => n + 42)}
        >
          {t("Показать ещё", "Load more")} ({basePool.length - limit})
        </button>
      )}
      <button
        className={selected.length ? "white pill" : "muted pill"}
        onClick={() => {
          setPref("started", true);
          go("home");
        }}
      >
        {selected.length
          ? t("Продолжить · ", "Continue · ") + selected.length
          : t("Пропустить", "Skip")}
      </button>
    </div>
  );
}
export function SearchBox() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const pasted = /^https?:/i.test(s.query.trim());
  const candidate = provider(s.query);
  const match =
    s.source === ALL || candidate?.i === s.source ? candidate : undefined;
  const direct = ![6, 7, 8, ALL].includes(s.source);
  const shortcuts = s.source === ALL ? [2, 1, 4, 13] : direct ? [s.source] : [];
  function openSearch(i: number, inPlayer = false) {
    logQuery();
    external(s.query, i, inPlayer);
  }
  function submit() {
    if (pasted) return match && openTrack(s.query);
    if (!s.busy && !s.results.length && direct)
      return openSearch(s.source, true);
    logQuery();
    if (s.results.length) play(s.results[0], s.results);
  }
  return (
    <div
      className={"shade searchShade " + (pref("searchStyle") ? "centered" : "")}
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) {
          s.search = false;
          draw();
        }
      }}
    >
      <div className="finder">
        <div className="query">
          <Search />
          <input
            ref={input}
            value={s.query}
            placeholder={t("Что включить?", "What do you want to play?")}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && s.query) submit();
            }}
          />
          <div className="sources">
            {(platform() === ALL ? platformIds : [platform()]).map((i) => (
              <Icon
                key={i}
                label={serviceTitle(services[i])}
                active={i === s.source}
                onClick={() => {
                  search(s.query, i);
                  input.current?.focus();
                }}
              >
                <Service i={i} />
              </Icon>
            ))}
          </div>
          <Icon
            label={t("Закрыть поиск", "Close search")}
            onClick={() => {
              s.search = false;
              draw();
            }}
          >
            <X />
          </Icon>
        </div>
        {!s.query && (
          <div className="sourceLabel">
            {serviceTitle(services[s.source])} ·{" "}
            {s.source === 8 || s.source === 12
              ? t(
                  "Полные записи из открытой коллекции",
                  "Full recordings from open archive",
                )
              : s.source === 6
                ? t(
                    "Поиск по сохранённым и локальным трекам",
                    "Search downloaded and local tracks",
                  )
                : webOnly.includes(s.source)
                  ? t(
                      "Введите запрос и нажмите Enter, чтобы открыть площадку",
                      "Type your query and press Enter to open the service",
                    )
                  : t(
                      "Поиск по названию, исполнителю или ссылке",
                      "Search by title, artist or link",
                    )}
          </div>
        )}
        {(s.query || s.history.length > 0) && (
          <div className="results">
            {!s.query ? (
              s.history.map((q) => (
                <button className="row" key={q} onClick={() => search(q)}>
                  <Search />
                  {q}
                </button>
              ))
            ) : pasted ? (
              match ? (
                <button className="row" onClick={submit}>
                  <Service i={match.i} />
                  {t("Открыть", "Open")} {serviceTitle(services[match.i])}{" "}
                  {match.frame || (native && [0, 1].includes(match.i))
                    ? t("в плеере", "in player")
                    : t("в браузере", "in browser")}
                  <ArrowUpRight />
                </button>
              ) : (
                <p>
                  {candidate
                    ? t(
                        "Ссылка с другой площадки. Выберите её в настройках или включите все источники.",
                        "The link belongs to a different source. Change your source in Settings.",
                      )
                    : t(
                        "Вставьте прямую ссылку на трек, альбом или плейлист.",
                        "Paste a direct link to a track, album, or playlist.",
                      )}
                </p>
              )
            ) : (
              <>
                {s.busy && <LoaderCircle className="loading" />}
                {s.results.length > 0 && <Rows items={s.results} />}
                {!s.busy &&
                  !s.results.length &&
                  !webOnly.includes(s.source) && (
                    <p>
                      {s.searchError || t("Ничего не найдено", "Nothing found")}
                    </p>
                  )}
                {shortcuts.length > 0 && (
                  <div className="searchLinks">
                    {shortcuts.map((i) => (
                      <div className="providerSearch" key={i}>
                        <button
                          className="soft"
                          onClick={() => openSearch(i, i !== 12)}
                        >
                          <Service i={i} />
                          {t("Искать в", "Search on")}{" "}
                          {serviceTitle(services[i])}
                        </button>
                        {native && i !== 12 && (
                          <Icon
                            label={
                              t("В браузере · ", "In browser · ") + services[i]
                            }
                            onClick={() => openSearch(i)}
                          >
                            <ArrowUpRight />
                          </Icon>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
function Quality({
  track,
  detail = false,
}: {
  track: Track;
  detail?: boolean;
}) {
  if (!track.ID.startsWith("ns:") && !track.ID.startsWith("local:"))
    return null;
  const info = track.Format
    ? track
    : s.sharedTracks.find((t) => t.ID === track.ID) ||
      JSON.parse(localStorage.getItem("codec:" + track.ID) || "null");
  if (!info?.Format) return null;
  const flac = info.Format === "FLAC";
  const label = [
    info.Format,
    info.Bits && flac ? info.Bits + " " + t("бит", "bit") : "",
    info.SampleRate
      ? info.SampleRate / 1000 + " " + t("кГц", "kHz")
      : track.Shared && info.Format === "MP3"
        ? "128 " + t("кбит/с", "kbps")
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className={"codec" + (flac ? " lossless" : "")} title={label}>
      {detail ? label : info.Format}
    </span>
  );
}
export function Rows({
  items,
  remove,
}: {
  items: Track[];
  remove?: (id: string) => void;
}) {
  return (
    <>
      {items.map((item, i) => (
        <div className="track row" key={item.ID + i}>
          <button
            onClick={() =>
              play(item, pref("enqueue", true) ? items.slice(i) : [item])
            }
            className="trackTitle"
          >
            <img width="44" height="44" alt="" src={art(item)} />
            <span>
              <strong>{item.Title}</strong>
              <small>{item.Artist}</small>
            </span>
          </button>
          {(s.search || !!pref("service")) && (
            <span title={serviceTitle(services[origin(item)])}>
              <Service i={origin(item)} />
            </span>
          )}
          <Quality track={item} />
          <small>
            {item.Shared && item.duration
              ? Math.floor(item.duration / 60) +
                ":" +
                String(Math.floor(item.duration % 60)).padStart(2, "0")
              : item.ID.startsWith("local:")
                ? t("Файл", "File")
                : full(item)
                  ? t("Целиком", "Full")
                  : exactRecording(item)
                    ? t("Из медиатеки", "From library")
                    : native && [0, 1].includes(origin(item))
                      ? serviceTitle(services[origin(item)])
                      : [1, 5, 11].includes(origin(item))
                        ? t("Виджет", "Widget")
                        : serviceTitle(services[origin(item)]) + " ↗"}
          </small>
          <Icon
            label={t("Сохранить альбом", "Save album")}
            active={s.lib.Albums.includes(item.ID)}
            onClick={() => {
              remember(item);
              s.lib.Albums = toggle(s.lib.Albums, item.ID);
              save();
            }}
          >
            <Disc3 />
          </Icon>
          <Icon
            label={t("В плейлист", "Add to playlist")}
            onClick={() => {
              s.selected = item;
              modal("В плейлист");
            }}
          >
            <Plus />
          </Icon>
          <Icon
            label={t("Любимые", "Favorites")}
            active={s.lib.Likes.includes(item.ID)}
            onClick={() => like(item)}
          >
            <Heart
              fill={s.lib.Likes.includes(item.ID) ? "currentColor" : "none"}
            />
          </Icon>
          {native && item.ID.startsWith("dz:") && (
            <Icon
              label={t("Открыть в окне Deezer", "Open in Deezer window")}
              onClick={() => {
                openStation(
                  "https://www.deezer.com/track/" + item.ID.slice(3),
                  0,
                  item.Title,
                );
              }}
            >
              <ArrowUpRight />
            </Icon>
          )}
          {full(item) && (
            <Icon
              label={
                s.cached[item.ID]
                  ? t("На устройстве", "On device")
                  : t("Сохранить трек", "Save track")
              }
              disabled={!!s.cached[item.ID]}
              onClick={() => cache(item).catch(notice)}
            >
              {s.cached[item.ID] ? <Check /> : <Download />}
            </Icon>
          )}
          {remove && (
            <Icon label={t("Убрать", "Remove")} onClick={() => remove(item.ID)}>
              <X />
            </Icon>
          )}
        </div>
      ))}
    </>
  );
}
export function pick(
  accept: string,
  fn: (files: File[]) => Promise<void>,
  multi = false,
) {
  const el = document.createElement("input");
  el.type = "file";
  el.accept = accept;
  el.multiple = multi;
  el.onchange = () => {
    if (el.files?.length) fn([...el.files]).catch(notice);
  };
  el.click();
}
export function importMusic() {
  pick(
    "audio/*,.flac,.m4a,.mp3,.ogg,.wav,.lrc,.txt,.gif,.png,.webp,.jpg,.jpeg,.mp4,.webm",
    importFiles,
    true,
  );
}
export function Library() {
  const lib = s.lib,
    tabs = [
      t("Все", "All"),
      t("Плейлисты", "Playlists"),
      t("Альбомы", "Albums"),
      t("Исполнители", "Artists"),
      ...(s.shared ? [t("Общий каталог", "Shared catalog")] : []),
    ];
  const list = (
    name: string,
    sub: string,
    count: number,
    icon: ReactNode,
    display = name,
  ) => (
    <button className="tile" key={name} onClick={() => go("list", name)}>
      <div>{icon}</div>
      <strong>{display}</strong>
      <small>{sub}</small>
      <small>
        {count
          ? t("Треков · ", "Tracks · ") + count
          : t("Нет треков", "No tracks")}
      </small>
    </button>
  );
  return (
    <div className="page library">
      <header>
        {tabs.map((tab, i) => (
          <button
            key={i}
            className={i === s.tab ? "active" : ""}
            onClick={() => {
              s.tab = i;
              draw();
            }}
          >
            {tab}
          </button>
        ))}
        {s.tab !== 4 && (
          <div className="tools">
            <Icon
              label={t("Создать плейлист", "Create playlist")}
              onClick={() => {
                s.selected = null;
                modal("Новый плейлист");
              }}
            >
              <Plus />
            </Icon>
            <Icon
              label={t("Добавить файлы", "Import files")}
              onClick={importMusic}
            >
              <ArrowDownToLine />
            </Icon>
            <Icon
              label={t("Выбор артистов", "Choose artists")}
              onClick={() => go("artists")}
            >
              <AudioLines />
            </Icon>
            <Icon
              label={t("Обновить", "Sync")}
              onClick={() => sync().catch(notice)}
            >
              <span className="refresh">⟳</span>
            </Icon>
          </div>
        )}
      </header>
      {s.tab === 4 && s.shared && <SharedLibrary />}
      <div className="tiles">
        {s.tab < 2 && (
          <>
            {list(
              "Любимые",
              t("Лайкнутые треки", "Liked tracks"),
              lib.Likes.length,
              <Heart fill="currentColor" />,
              t("Любимые", "Favorites"),
            )}
            {list(
              "Скачанные",
              t("Кеш и локальное", "Cache & local"),
              Object.keys(s.cached).length,
              <Download />,
              t("Скачанные", "Downloads"),
            )}
            {lib.Lists.map((p) =>
              list(
                p.Name,
                t("Плейлист", "Playlist"),
                p.IDs.length,
                p.IDs.length ? (
                  <img
                    alt=""
                    width="170"
                    height="170"
                    src={art(tracks(p.IDs)[0])}
                  />
                ) : (
                  <ListMusic />
                ),
              ),
            )}
          </>
        )}
        {(!s.tab || s.tab === 2) &&
          tracks(lib.Albums).map((t) => (
            <button
              className="tile"
              key={t.ID}
              onClick={() =>
                search(t.Artist + " " + (t.Album || t.Title), platform())
              }
            >
              <div>
                <img width="170" height="170" alt="" src={art(t)} />
              </div>
              <strong>{t.Album || t.Title}</strong>
              <small>{t.Artist}</small>
            </button>
          ))}
        {(!s.tab || s.tab === 3) &&
          lib.Artists.map((a) => (
            <button className="tile artist" key={a} onClick={() => search(a)}>
              <img alt="" src={avatar(a)} width="170" height="170" />
              <strong>{a}</strong>
            </button>
          ))}
      </div>
      {s.tab === 1 && !lib.Lists.length && (
        <button
          className="empty"
          onClick={() => {
            s.selected = null;
            modal("Новый плейлист");
          }}
        >
          <ListMusic />
          <strong>Плейлистов пока нет</strong>
          <small>
            Создайте плейлист или добавьте его к себе, он появится здесь
          </small>
        </button>
      )}
      {s.tab === 2 && !lib.Albums.length && (
        <button className="empty" onClick={() => search("")}>
          <Disc3 />
          Найдите трек и сохраните его альбом
        </button>
      )}
      {s.tab === 3 && !lib.Artists.length && (
        <button className="empty" onClick={() => go("artists")}>
          Выбрать исполнителей
        </button>
      )}
      {!s.tab && <Rows items={lib.Tracks} />}
    </div>
  );
}
export function List() {
  const local = s.detail === "Скачанные",
    list = s.lib.Lists.find((l) => l.Name === s.detail);
  const items = tracks(
    list?.IDs ?? (local ? Object.keys(s.cached) : s.lib.Likes),
  );
  return (
    <div className="page">
      <header>
        <Icon label="Назад" onClick={() => go("library")}>
          <ChevronLeft />
        </Icon>
        <h2>{s.detail}</h2>
        {items.length > 0 && (
          <Icon label="Слушать всё" onClick={() => play(items[0], items)}>
            <Play />
          </Icon>
        )}
        <Icon
          label="Добавить"
          onClick={() => (local ? importMusic() : search(""))}
        >
          <Plus />
        </Icon>
        {list && (
          <Icon
            label="Удалить плейлист"
            onClick={() => modal("Удалить плейлист")}
          >
            <Trash2 />
          </Icon>
        )}
      </header>
      {!items.length ? (
        <button
          className="empty"
          onClick={() => (local ? importMusic() : search(""))}
        >
          {local ? "Выбрать аудиофайлы" : "Найти музыку"}
        </button>
      ) : (
        <Rows
          items={items}
          remove={
            list
              ? (id) => {
                  list.IDs = list.IDs.filter((t) => t !== id);
                  save();
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
export function Dialog() {
  const name = s.modal;
  const close = () => {
    s.recovery = "";
    modal("");
  };
  const special: Record<string, ReactNode> = {
    "Выберите юзернейм": (
      <>
        <p>{t("Ваше имя в nodeshift.pw", "Your name in nodeshift.pw")}</p>
        <input
          autoFocus
          required
          name="value"
          maxLength={31}
          placeholder="@username"
          aria-label="Username"
          autoComplete="off"
        />
        <small>
          {t(
            "От 3 до 30 символов. Латинские буквы, цифры, точка, дефис и подчёркивание.",
            "Use 3–30 letters, numbers, dots, hyphens or underscores.",
          )}
        </small>
        <button type="button" className="soft" onClick={close}>
          {t("Оставить @", "Keep @")}
          {s.name}
        </button>
      </>
    ),
    "Код восстановления": (
      <>
        <p>
          Сохраните этот код в надёжном месте. Он понадобится для сброса пароля
          и больше не будет показан.
        </p>
        <code>{s.recovery}</code>
        <button
          className="soft"
          onClick={() =>
            navigator.clipboard
              .writeText(s.recovery)
              .then(() => notice("Скопировано"))
              .catch(notice)
          }
        >
          Скопировать
        </button>
      </>
    ),
    "Условия использования": (
      <p>
        Используйте музыку, на которую у вас есть права. Полные записи доступны
        из файлов, каталога NodeShift, Internet Archive и Wikimedia Commons.
        Доступ к записям Deezer определяется вашим аккаунтом на площадке.
      </p>
    ),
    Конфиденциальность: (
      <p>
        В гостевом режиме медиатека остаётся на устройстве. Сервер аккаунта
        хранит настройки приватности, списки, названия и идентификаторы музыки.
        Сообщения общего чата видны участникам сервера. Поиск по каталогу
        передаёт запрос выбранным площадкам. Загруженные изображения и видео
        профиля доступны по прямой ссылке. Онлайн-поиск текстов и обложек
        передаёт название, альбом, длительность и исполнителя в NodeShift и
        связанные каталоги.
      </p>
    ),
    "В плейлист": (
      <>
        {s.lib.Lists.map((l) => (
          <button
            key={l.Name}
            className="row"
            onClick={() => addTo(l, s.selected!)}
          >
            {l.Name}
          </button>
        ))}
        <button className="soft" onClick={() => modal("Новый плейлист")}>
          Создать плейлист
        </button>
      </>
    ),
    "Удалить плейлист": <p>Удалить «{s.detail}» из медиатеки?</p>,
    "Мой вкус": (
      <>
        <button className="row" onClick={() => go("artists")}>
          Изменить любимых артистов
        </button>
        {platform() === ALL && (
          <button
            className="row"
            onClick={() => {
              setPref("localWave", !pref("localWave"));
              close();
            }}
          >
            Только с устройства · {pref("localWave") ? "Да" : "Нет"}
          </button>
        )}
      </>
    ),
    Выйти: <p>Завершить сеанс на этом устройстве?</p>,
  };
  const pass = name === "Пароль" || name === "Почта";
  async function submit(value: string, secret: string) {
    if (name === "Выберите юзернейм") {
      await renameUser(value);
    } else if (name === "Новый плейлист") {
      if (
        !value ||
        ["Любимые", "Скачанные", ...s.lib.Lists.map((l) => l.Name)].includes(
          value,
        )
      )
        return notice("Введите другое название");
      const l = { Name: value, IDs: [] };
      s.lib.Lists.push(l);
      if (s.selected) addTo(l, s.selected);
      else save();
      s.selected = null;
    } else if (name === "Удалить плейлист") {
      s.lib.Lists = s.lib.Lists.filter((l) => l.Name !== s.detail);
      save();
      go("library");
    } else if (name === "Выйти") return logout();
    else if (pass) {
      s.mail = await api("account", {
        Secret: secret,
        [name === "Пароль" ? "Password" : "Mail"]: value,
      });
      notice("Изменения сохранены");
    } else if (name === "Добавить друга") {
      await social("friend", value);
      if (s.token) notice("Заявка отправлена");
    } else if (name === "Создать комнату") {
      await social("create", value);
      if (s.token) {
        s.room = value;
        go("chat");
      }
    } else if (name === "Опубликовать палитру")
      await social(
        "publish",
        value,
        ["Под трек", "Neutral", "AMOLED", "Crimson", "Nord"][
          pref("palette", 1)
        ],
      );
    else if (name === "Ссылка на фон") {
      if (!value.startsWith("https://")) return notice("Введите HTTPS-ссылку");
      setPref("bg", value);
    }
    close();
  }
  return (
    <div
      className="shade dialog"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target && name !== "Код восстановления")
          close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          submit(
            String(d.get("value") || "").trim(),
            String(d.get("secret") || ""),
          ).catch(notice);
        }}
      >
        <header>
          <h3>{modalTitle(name)}</h3>
          <Icon label={t("Закрыть", "Close")} onClick={close}>
            <X />
          </Icon>
        </header>
        {pass && (
          <input
            name="secret"
            required
            type="password"
            placeholder="Текущий пароль"
          />
        )}
        {special[name] ?? (
          <input
            name="value"
            autoFocus
            required
            maxLength={name === "Ссылка на фон" ? 500 : 48}
            type={
              name === "Пароль"
                ? "password"
                : name === "Почта"
                  ? "email"
                  : "text"
            }
            placeholder={
              name === "Пароль"
                ? "Новый пароль"
                : name === "Почта"
                  ? "Новая почта"
                  : name === "Добавить друга"
                    ? "Логин"
                    : name === "Ссылка на фон"
                      ? "https://"
                      : "Название"
            }
          />
        )}
        <button className="white">
          {name === "Выйти"
            ? "Выйти"
            : name === "Удалить плейлист"
              ? "Удалить"
              : special[name]
                ? "Готово"
                : "Сохранить"}
        </button>
      </form>
    </div>
  );
}
export function Transport({ small = false }: { small?: boolean }) {
  return (
    <div className="transport">
      {!small && (
        <Icon
          label="Перемешать"
          active={s.shuffle}
          onClick={() => {
            s.shuffle = !s.shuffle;
            draw();
          }}
        >
          <Shuffle />
        </Icon>
      )}
      <Icon label="Предыдущий" onClick={() => skip(true)}>
        <SkipBack fill="currentColor" />
      </Icon>
      <Icon
        label={s.loading ? "Загрузка" : s.playing ? "Пауза" : "Играть"}
        disabled={s.loading}
        onClick={pause}
      >
        {s.loading ? (
          <LoaderCircle className="loading" />
        ) : s.playing ? (
          <Pause fill="currentColor" />
        ) : (
          <Play fill="currentColor" />
        )}
      </Icon>
      <Icon label="Следующий" onClick={() => skip()}>
        <SkipForward fill="currentColor" />
      </Icon>
      {!small && (
        <Icon
          label="Повтор"
          active={s.repeat}
          onClick={() => {
            s.repeat = !s.repeat;
            draw();
          }}
        >
          <Repeat1 />
        </Icon>
      )}
    </div>
  );
}
function time(t: number) {
  return Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
}
export function Player({ mini = false }: { mini?: boolean }) {
  const tr = s.current,
    [localElapsed, update] = useState(0);
  useEffect(() => {
    const tick = () => update(audio.currentTime);
    tick();
    audio.addEventListener("timeupdate", tick);
    return () => audio.removeEventListener("timeupdate", tick);
  }, []);
  const remote = s.station?.player;
  if (s.station && (!remote || (!mini && remote.show)))
    return mini ? <StationMini /> : <Station />;
  if (s.embed && !mini) return <Widget />;
  if (!tr)
    return (
      <div className="empty">
        <AudioLines />
        {t("Выберите музыку", "Choose music")}
        <button className="white pill" onClick={pause}>
          {t("Моя волна", "My Wave")}
        </button>
      </div>
    );
  const duration = playbackDuration(),
    elapsed = remote ? position() : localElapsed,
    progress = (duration ? (elapsed / duration) * 100 : 0) + "%";
  if (mini)
    return (
      <div
        className={
          "mini edge" +
          pref("edge", 1) +
          " mini" +
          pref("mini", 1) +
          " fill" +
          pref("fill", 2) +
          " progress" +
          pref("progress", 1)
        }
        style={
          {
            "--progress": progress,
            "--image": 'url("' + art(tr) + '")',
            borderRadius: pref("capsule", 1) ? 50 : 12,
          } as any
        }
      >
        <button className="trackTitle" onClick={() => go("player")}>
          <img
            alt=""
            width="44"
            height="44"
            src={art(tr)}
            style={{ borderRadius: pref("round", 1) ? "50%" : 8 }}
          />
          <span>
            <strong>{tr.Title}</strong>
            <small>{tr.Artist}</small>
          </span>
        </button>
        <Transport small />
        <Icon
          label={t("Любимые", "Favorites")}
          active={s.lib.Likes.includes(tr.ID)}
          onClick={() => like(tr)}
        >
          <Heart fill={s.lib.Likes.includes(tr.ID) ? "currentColor" : "none"} />
        </Icon>
      </div>
    );
  return (
    <div className={"player queue" + pref("queuePos")}>
      <div className={"deck style" + pref("player") + " side" + pref("side")}>
        <div className="sleeve">
          <AnimatedCover track={tr} key={tr.ID} />
          {!!pref("inset") && (
            <img
              className="inset"
              width="80"
              height="80"
              alt=""
              src={art(tr)}
            />
          )}
          {pref("visual") === 2 && <Bars />}
        </div>
        <div
          className="deckInfo"
          style={{
            textAlign: (["left", "center", "right"] as const)[pref("align", 1)],
          }}
        >
          <h2>{tr.Title}</h2>
          <p>
            {pref("avatars", true) && (
              <img alt="" width="22" height="22" src={avatar(tr.Artist)} />
            )}
            {tr.Artist}
          </p>
          <Quality track={tr} detail />
          {pref("visual") === 1 && <Bars />}
          <input
            aria-label={t("Позиция", "Seek")}
            className={"seek seek" + pref("seek")}
            type="range"
            min="0"
            disabled={!duration}
            max={duration}
            value={elapsed}
            step=".1"
            onChange={(e) => seek(+e.target.value)}
          />
          <div className="split">
            <small>{time(elapsed)}</small>
            <small>{duration ? time(duration) : "–:––"}</small>
          </div>
          <Transport />
          <div className="volume">
            <Icon
              label={t("В плейлист", "Add to playlist")}
              onClick={() => {
                s.selected = tr;
                modal("В плейлист");
              }}
            >
              <Plus />
            </Icon>
            <Icon
              label={t("Любимые", "Favorites")}
              active={s.lib.Likes.includes(tr.ID)}
              onClick={() => like(tr)}
            >
              <Heart
                fill={s.lib.Likes.includes(tr.ID) ? "currentColor" : "none"}
              />
            </Icon>
            {(!remote || s.station?.source === 1) && (
              <>
                <Volume2 />
                <input
                  aria-label={t("Громкость", "Volume")}
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={audio.volume}
                  onChange={(e) => {
                    setPref("volume", (audio.volume = +e.target.value));
                    remote?.volume(audio.volume);
                  }}
                />
              </>
            )}
            {!remote && (
              <button
                onClick={() =>
                  setPref(
                    "speed",
                    (audio.playbackRate =
                      audio.playbackRate >= 2
                        ? 0.75
                        : audio.playbackRate + 0.25),
                  )
                }
              >
                {audio.playbackRate}×
              </button>
            )}
          </div>
          <div className="songActions">
            <button
              className="soft"
              aria-pressed={!!pref("showLyrics")}
              onClick={() => setPref("showLyrics", !pref("showLyrics"))}
            >
              <Captions />
              {t("Текст", "Lyrics")}
            </button>
            {remote && <StationActions />}
            {tr.ID.startsWith("wc:") && (
              <button
                className="soft"
                onClick={() =>
                  browser(
                    "https://commons.wikimedia.org/?curid=" + tr.ID.slice(3),
                  )
                }
              >
                <Service i={8} />
                {t("Автор и лицензия", "Author & license")}
              </button>
            )}
            {tr.ID.startsWith("ia:") && (
              <button
                className="soft"
                onClick={() =>
                  browser("https://archive.org/details/" + tr.ID.slice(3))
                }
              >
                <Service i={12} />
                Archive.org
              </button>
            )}
            <Icon
              label={t("Другие версии", "Other versions")}
              onClick={() => search(tr.Artist + " " + tr.Title)}
            >
              <Search />
            </Icon>
          </div>
          {pref("next", true) && s.queue[1] && (
            <small>
              {t("Дальше · ", "Up next · ")}
              {s.queue[1].Title}
            </small>
          )}
        </div>
      </div>
      {pref("showLyrics") ? (
        <Lyrics track={tr} elapsed={elapsed} key={tr.ID} />
      ) : (
        pref("queue", true) &&
        s.queue.length > 1 && (
          <div className={"queue " + (pref("queueView") ? "expanded" : "")}>
            <h3>{t("Очередь", "Queue")}</h3>
            <Rows
              items={s.queue.slice(1)}
              remove={(id) => {
                s.queue = s.queue.filter((item) => item.ID !== id);
                draw();
              }}
            />
          </div>
        )
      )}
    </div>
  );
}
function Bars() {
  return (
    <div className={"bars " + (s.playing ? "moving" : "")}>
      {Array.from({ length: 36 }, (_, i) => (
        <i
          key={i}
          style={{
            animationDelay: -i * 0.12 + "s",
            animationDuration: 0.4 + ((i * 13) % 9) / 12 + "s",
          }}
        />
      ))}
    </div>
  );
}
export function Overlay() {
  const [data, set] = useState<any>({});
  useEffect(() => {
    channel.onmessage = (e) => set(e.data);
    channel.postMessage("ready");
  }, []);
  const p = data.prefs || {};
  return (
    <div
      className={"floating mode" + p.overlay}
      style={{
        opacity: (p.opacity ?? 90) / 100,
        borderRadius: p.overlay === 2 ? 80 : p.shape ? 18 : 0,
      }}
      data-tauri-drag-region=""
    >
      {data.art && <img src={data.art} alt="" width="40" height="40" />}
      <span data-tauri-drag-region="">
        <strong>{data.title || "nodeshift.pw"}</strong>
        <small>{data.artist}</small>
      </span>
      <Icon label="Играть" onClick={() => channel.postMessage("pause")}>
        {data.playing ? <Pause /> : <Play />}
      </Icon>
      <Icon label="Дальше" onClick={() => channel.postMessage("skip")}>
        <SkipForward />
      </Icon>
      <Icon label="Закрыть" onClick={() => channel.postMessage("close")}>
        <X />
      </Icon>
    </div>
  );
}

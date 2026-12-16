import { ProfileTop, FriendPage, MyAvatar } from "./profile";
import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import {
  SlidersHorizontal,
  Play,
  Square,
  Minus,
  X,
  Users,
  ChevronRight,
  Globe,
  ChevronLeft,
  Send,
  LoaderCircle,
  LogOut,
} from "lucide-react";
import "@fontsource-variable/inter";
import "@fontsource-variable/unbounded";
import "./style.css";
import "./settings.css";
import "./addition.css";
import {
  state as s,
  draw,
  subscribe,
  snapshot,
  go,
  search,
  platform,
  services,
  native,
  invoke,
  notice,
  pref,
  art,
  artists,
  avatar,
  releases,
  play,
  wave,
  modal,
  pause,
  like,
  connect,
  broadcast,
  social,
  skip,
} from "./core";
import {
  Icon,
  Auth,
  Artists,
  SearchBox,
  Library,
  List,
  Player,
  Overlay,
  Dialog,
} from "./ui";
import { Settings, theme } from "./settings";
import { t, serviceTitle } from "./i18n";

function Light() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext("2d")!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0,
      last = -100;
    function paint(ms: number) {
      if (!reduce) frame = requestAnimationFrame(paint);
      if (
        ms - last < 40 ||
        document.hidden ||
        (!document.hasFocus() &&
          pref("economy", 2) === 2 &&
          last > 0 &&
          !reduce)
      )
        return;
      last = ms;
      const t = ms * 0.00055;
      ctx.clearRect(0, 0, 800, 540);
      const dotColor = getComputedStyle(canvas).color;
      const dots = [
        [164 + Math.sin(t) * 21, 134 + Math.sin(t * 0.82) * 34, 48, 62, -0.36],
        [
          306 + Math.sin(t * 1.1) * 12,
          88 + Math.sin(t * 1.2) * 42,
          43,
          53,
          0.32,
        ],
        [228 + Math.cos(t) * 8, 187 + Math.sin(t * 1.45) * 31, 29, 51, 0.55],
      ];
      for (let y = 1; y < 270; y += 5)
        for (let x = 1; x < 400; x += 5) {
          let light = 0;
          dots.forEach(([cx, cy, w, h, a], i) => {
            const dx = x - cx,
              dy = y - cy,
              angle = a + Math.sin(t + i) * 0.3;
            const d =
              ((dx * Math.cos(angle) + dy * Math.sin(angle)) / w) ** 2 +
              ((dy * Math.cos(angle) - dx * Math.sin(angle)) / h) ** 2;
            light +=
              Math.exp(-d * 1.55) * (0.99 + 0.22 * Math.cos(t * 2 + i * 2));
          });
          if (light < 0.1) continue;
          ctx.fillStyle = dotColor;
          ctx.globalAlpha = Math.min(1, light * 2.7);
          ctx.beginPath();
          ctx.arc(
            x * 2,
            y * 2,
            Math.min(4.6, Math.pow(light, 0.68) * 5.45),
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      canvas.style.setProperty("--glow", String(0.84 + 0.16 * Math.sin(t * 2)));
    }
    paint(0);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <canvas aria-hidden ref={ref} className="light" width="800" height="540" />
  );
}
function Home() {
  const selected = s.lib.Artists,
    related = [...new Set([...selected, ...artists.slice(10), ...artists])];
  const mixes = [
    t("Моя волна", "My Wave"),
    t("Открытия", "Discover"),
    t("Новые имена", "New Names"),
  ];
  return (
    <div className="page home">
      <Light />
      <div className="hero">
        <h1>
          {t("На твоей", "On your")}
          <br /> <em>{t("волне", "wave")}</em>
        </h1>
        <p>
          {selected.length
            ? selected.slice(0, 3).join(" · ")
            : t("Персональная подборка", "Personal mix")}
        </p>
        <div>
          <button
            className="white pill"
            onClick={() => wave(pref("localWave") ? 3 : 0)}
          >
            {s.loading ? (
              <LoaderCircle className="loading" />
            ) : (
              <Play fill="currentColor" />
            )}
            {t("Слушать", "Listen")}
          </button>
          <Icon
            label={t("Настроить волну", "Tune wave")}
            onClick={() => modal("Мой вкус")}
          >
            <SlidersHorizontal />
          </Icon>
          <button className="browseFull" onClick={() => search("")}>
            <Globe />
            {serviceTitle(services[platform()])}
          </button>
        </div>
      </div>
      <div className="mixes">
        {mixes.map((m, i) => (
          <button
            key={m}
            onClick={() => wave(i === 0 && pref("localWave") ? 3 : i)}
          >
            <img
              src={"/art/m" + i + ".png"}
              width={[272, 256, 208][i]}
              height="168"
              alt=""
            />
            <strong>{m}</strong>
            <small>
              {related.slice(i * 3, i * 3 + 4).map((a, j) => (
                <React.Fragment key={a}>
                  {j < 3 && (
                    <img src={avatar(a)} width="14" height="14" alt="" />
                  )}
                  {a}
                  {j < 3 ? ", " : ""}
                </React.Fragment>
              ))}{" "}
              и ещё {[13, 24, 18][i]}
            </small>
          </button>
        ))}
      </div>
      <h2>{t("Релизы", "Releases")}</h2>
      <div className="rail">
        {[
          ...([7, 9].includes(platform()) ? s.sharedTracks.slice(0, 12) : []),
          ...(platform() === 6 || (platform() === 7 && s.sharedTracks.length)
            ? []
            : releases),
          ...([6, 9].includes(platform())
            ? s.lib.Tracks.filter((t) => t.ID.startsWith("local:"))
            : []),
        ].map((tr, i) => (
          <button key={tr.ID} onClick={() => play(tr)}>
            <img alt="" src={art(tr)} width="160" height="160" />
            <strong>{tr.Title}</strong>
            <small>{tr.Artist}</small>
            {i === 7 && !tr.Shared && <small>2026</small>}
          </button>
        ))}
      </div>
      <h2>
        {t("Похоже на", "Similar to")}{" "}
        <small>
          {related.slice(0, 3).map((a, i) => (
            <React.Fragment key={a}>
              <img alt="" width="20" height="20" src={avatar(a)} />
              {a}
              {i < 2 ? ", " : ""}
            </React.Fragment>
          ))}
        </small>
      </h2>
      <div className="rail">
        {related.map((a) => (
          <button key={a} onClick={() => search(a)}>
            <img
              alt=""
              className="circle"
              src={avatar(a)}
              width="160"
              height="160"
            />
            <strong>{a}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}
const paths = {
  home: "M2.5 10Q2 7.5 5 6L10 3Q12 2 14 3L19 6Q22 7.5 21.5 10L20.4 18Q20 21 17 21H7Q4 21 3.6 18Z M12 15v3",
  player:
    "M10 4 18.5 9Q22.5 11.8 18.5 14.8L10 19.8 M8.1 21Q3 23 3 17V7Q3 1 8 3",
  search: "M7 3.3A9 9 0 1 1 4.1 6 M18.1 18.1 22 22",
  library:
    "M2 7V6Q2 2 6 2H8Q9.5 2 12 5Q13 6 15 6H18Q22 6 22 10V11H2V18Q2 22 6 22H18Q22 22 22 17V16",
  settings:
    "M5 19Q3 18 3 15V9Q3 6 5 5L10 2Q12 1 14 2L19 5Q21 6 21 8 M21 11V15Q21 18 19 19L14 22Q12 23 10 22L8 21 M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12",
};
function Nav() {
  function link(k: keyof typeof paths, title: string) {
    const active =
      k === "search"
        ? s.search
        : !s.search &&
          (s.page === k ||
            (k === "home" && s.page === "artists") ||
            (k === "library" && s.page === "list"));
    return (
      <Icon
        label={title}
        active={active}
        onClick={() => {
          if (k === "search") {
            if (s.search) {
              s.search = false;
              draw();
            } else search("");
          } else go(k);
        }}
      >
        <svg viewBox="0 0 24 24">
          <path
            d={paths[k]}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            fill={active && k !== "search" ? "currentColor" : "none"}
          />
          {active && k === "home" && (
            <path d="M12 14v4" stroke="var(--base)" strokeWidth="1.6" />
          )}
          {active && k === "settings" && (
            <circle cx="12" cy="12" r="3" fill="var(--base)" />
          )}
        </svg>
      </Icon>
    );
  }
  return (
    <nav
      className={
        "navStyle" + pref("navStyle") + (pref("autoHide") ? " autoHide" : "")
      }
    >
      <div>
        <Icon label="nodeshift.pw" onClick={() => go("home")}>
          <img alt="" width="32" height="32" src="/mark.svg" />
        </Icon>
        {link("home", t("Главная", "Home"))}
      </div>
      <div>
        {link("player", t("Плеер", "Player"))}
        {link("search", t("Поиск", "Search"))}
        {link("library", t("Медиатека", "Library"))}
      </div>
      <div>
        {link("settings", t("Настройки", "Settings"))}
        <button
          className="avatar"
          title={t("Профиль", "Profile")}
          aria-label={t("Профиль", "Profile")}
          onClick={() => go("profile")}
        >
          <MyAvatar />
          <i />
        </button>
      </div>
    </nav>
  );
}
function TitleBar() {
  const win = native?.window.getCurrentWindow();
  return (
    <>
      <div className="drag" data-tauri-drag-region="" />
      <div className={"titlebar " + (pref("buttons") === 2 ? "mac" : "")}>
        <Icon label="Свернуть" onClick={() => win?.minimize()}>
          <Minus />
        </Icon>
        <Icon
          label="Развернуть"
          onClick={() =>
            win
              ? win.toggleMaximize()
              : document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen()
          }
        >
          <Square />
        </Icon>
        <Icon
          label="Закрыть"
          onClick={() =>
            win
              ? pref("tray", true) && s.name
                ? win.hide()
                : win.close()
              : window.close()
          }
        >
          <X />
        </Icon>
      </div>
    </>
  );
}
function Ranking({ monthly = false }: { monthly?: boolean }) {
  const items = s.social[monthly ? "monthly" : "all"] || [];
  return (
    <div>
      {monthly ? "Месячные слушатели" : "За всё время"}
      {items.length ? (
        items.map((user, i) => (
          <div className="row" key={user.Name}>
            <b>{i + 1}</b>
            <div className="avatar">{user.Name[0].toUpperCase()}</div>
            <span>
              @{user.Name}
              <small>Прослушиваний · {user.Count}</small>
            </span>
            <small style={{ marginLeft: "auto" }}>
              {user.Seconds >= 3600
                ? (user.Seconds / 3600).toFixed(1) + " ч"
                : user.Seconds >= 60
                  ? Math.round(user.Seconds / 60) + " мин"
                  : user.Seconds + " сек"}
            </small>
          </div>
        ))
      ) : (
        <p>
          {s.token
            ? "Пока нет прослушиваний"
            : monthly
              ? "Войдите для просмотра статистики"
              : "На устройстве · " + pref("listens")}
        </p>
      )}
    </div>
  );
}
function Profile() {
  const { friends = [], requests = [] } = s.social;
  const activeHandle = "@" + s.name;
  return (
    <div className="page community">
      <ProfileTop />
      <header>
        <h2>{t("Друзья", "Friends")}</h2>
        <Icon
          label={t("Добавить друга", "Add friend")}
          onClick={() => modal("Добавить друга")}
        >
          <ChevronRight />
        </Icon>
        <button
          className="userButton"
          title={t("Активный юзернейм", "Active username")}
          onClick={() => go("settings")}
        >
          {activeHandle}
        </button>
        <Icon label={t("Выйти", "Sign out")} onClick={() => modal("Выйти")}>
          <LogOut />
        </Icon>
      </header>
      {!friends.length && !requests.length && (
        <button className="none" onClick={() => modal("Добавить друга")}>
          <Users />
          {t("Пока нет друзей", "No friends yet")}
        </button>
      )}
      {friends.map((f) => (
        <div className="row" key={f}>
          <button className="row" onClick={() => go("friend", f)}>
            <Users />@{f}
          </button>
          <button
            className="soft"
            onClick={() => {
              if (
                confirm(t("Удалить из друзей @", "Remove friend @") + f + "?")
              )
                social("unfriend", f).catch(notice);
            }}
          >
            {t("Удалить из друзей", "Remove friend")}
          </button>
        </div>
      ))}
      {requests.map((f) => (
        <div className="row" key={f}>
          @{f}
          <button onClick={() => social("friend", f).catch(notice)}>
            {t("Принять", "Accept")}
          </button>
          <button onClick={() => social("reject", f).catch(notice)}>
            {t("Отклонить", "Decline")}
          </button>
        </div>
      ))}
      <h2>{t("Слушатели", "Listeners")}</h2>
      <div className="listeners">
        <Ranking />
        <Ranking monthly />
      </div>
    </div>
  );
}
function Chat() {
  const news = s.page === "news";
  const msgs = (s.social.messages || []).filter((m) => m.Room === s.room);
  return (
    <div className="page chat">
      <header>
        <Icon label="Назад" onClick={() => go("profile")}>
          <ChevronLeft />
        </Icon>
        <h2>{news ? "Новости" : s.room || "Общий"}</h2>
        {!news && s.room && (
          <button
            onClick={() =>
              social("leave", s.room, s.room)
                .then(() => go("profile"))
                .catch(notice)
            }
          >
            Покинуть комнату
          </button>
        )}
      </header>
      {news ? (
        <p>
          Добро пожаловать в nodeshift.pw. Начните с выбора артистов или
          добавьте свои файлы в медиатеку.
        </p>
      ) : (
        <>
          <section>
            {msgs.map((m) => (
              <p key={m.At}>
                <b>{m.Name}</b> {m.Text}
              </p>
            ))}
          </section>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem(
                "text",
              ) as HTMLInputElement;
              social("message", input.value, s.room)
                .then(() => (input.value = ""))
                .catch(notice);
            }}
          >
            <input
              placeholder="Сообщение"
              name="text"
              required
              maxLength={400}
            />
            <button>
              <Send />
            </button>
          </form>
        </>
      )}
    </div>
  );
}
const pages: Record<string, () => React.ReactNode> = {
  auth: Auth,
  home: Home,
  artists: Artists,
  library: Library,
  list: List,
  settings: Settings,
  player: () => <Player />,
  profile: Profile,
  friend: FriendPage,
  chat: Chat,
  news: Chat,
};
function App() {
  useSyncExternalStore(subscribe, snapshot);
  const [max, setMax] = useState(false),
    [hidden, setHidden] = useState(false);
  const Page = pages[s.page],
    mini =
      (s.current || s.station) && s.page !== "player" && s.page !== "artists";
  const overlay = !!pref("overlay") && (!pref("autoOverlay") || hidden);
  useEffect(() => {
    const update = () => {
      setHidden(document.hidden);
      native?.window.getCurrentWindow().isMaximized().then(setMax);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (s.modal) modal("");
        else if (s.search) {
          s.search = false;
          draw();
        } else if (s.page === "settings" || s.page === "player") go("home");
        return;
      }
      if (!s.name || s.modal) return;
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search("");
        return;
      }
      if ((e.target as HTMLElement).matches("input,textarea,button")) return;
      if (s.station && (!s.station.player || s.station.player.show)) return;
      if (e.code === "Space") {
        e.preventDefault();
        pause();
      }
      if (e.code === "ArrowRight" && e.ctrlKey) skip();
    };
    const wheel = (e: WheelEvent) => {
      const el = (e.target as HTMLElement).closest(".rail,.previews,.mixes");
      if (
        el &&
        Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
        el.scrollWidth > el.clientWidth
      ) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    document.addEventListener("keydown", key);
    document.addEventListener("wheel", wheel, { passive: false });
    document.addEventListener("visibilitychange", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("wheel", wheel);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  useEffect(() => {
    broadcast();
  }, [s.current, s.playing, s.prefs, s.name, s.lib.Likes]);
  useEffect(() => {
    if (!native) return;
    const off = native.event.listen(
      "tray-action",
      ({ payload }: { payload: string }) => {
        if (!s.name) return;
        if (payload === "toggle") pause();
        if (payload === "next") skip();
        if (payload === "previous") skip(true);
        if (payload === "favorite" && s.current) like(s.current);
      },
    );
    return () => {
      off.then((fn: () => void) => fn());
    };
  }, []);
  useEffect(() => {
    if (!native) return;
    const full = pref("overlay") === 1,
      scale = pref("scale", 100) / 100;
    const id = setTimeout(
      () =>
        invoke("overlay", {
          enabled: overlay,
          width: full
            ? screen.availWidth - 32
            : Math.max(pref("width", 340) * scale, 260),
          height: full
            ? screen.availHeight - 55
            : Math.max(pref("height", 58) * scale, 50),
          position: pref("position", 2),
        })
          .then(() => setTimeout(broadcast, 300))
          .catch(notice),
      150,
    );
    return () => clearTimeout(id);
  }, [
    overlay,
    pref("overlay"),
    pref("scale"),
    pref("position"),
    pref("width"),
    pref("height"),
  ]);
  useEffect(() => {
    if (
      !s.token ||
      !["profile", "chat", "settings", "library"].includes(s.page)
    )
      return;
    const load = () => social().catch(notice);
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [s.page]);
  React.useLayoutEffect(() => {
    document.querySelector("main")?.scrollTo({ top: 0, behavior: "instant" });
  }, [s.page, s.section]);
  return (
    <div
      className={
        "shell pos" +
        pref("nav", 2) +
        (mini ? " withMini" : "") +
        (s.name ? "" : " login")
      }
      style={theme(max)}
    >
      {s.name && <Nav />}
      <main className={"screen-" + s.page}>
        <Page />
      </main>
      {mini && <Player mini />}
      <TitleBar />
      {s.search && <SearchBox />}
      {s.modal && <Dialog />}
      {s.message && (
        <div className="toast" role="status">
          {s.message}
        </div>
      )}
    </div>
  );
}
const root = createRoot(document.getElementById("root")!);
if (location.hash === "#overlay") {
  document.body.style.background = "transparent";
  root.render(<Overlay />);
} else
  connect()
    .then(() => root.render(<App />))
    .catch((e) => root.render(<p>{String(e)}</p>));

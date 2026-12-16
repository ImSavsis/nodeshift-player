import { showProvider } from "./onlinePlayer";
import { useEffect, useLayoutEffect, useRef } from "react";
import { ArrowUpRight, X, RefreshCw, ChevronLeft } from "lucide-react";
import {
  state as s,
  invoke,
  panel,
  closeStation,
  go,
  services,
  proxyMode,
} from "./core";
import { Icon, Service } from "./ui";
import { browser, openTrack } from "./providers";
import { t } from "./i18n";

let displayed: typeof s.station = null;
export function Station() {
  const place = useRef<HTMLDivElement>(null);
  const current = s.station!;
  const { source, title, link } = current;
  const name = services[source];
  const hidden = s.search || !!s.modal;
  useEffect(() => {
    if (
      source !== 1 ||
      current.player ||
      !new URL(link).pathname.startsWith("/search")
    )
      return;
    let alive = true;
    const id = window.setInterval(() => {
      invoke("music_selection")
        .then((selected) => {
          if (selected && alive && s.station === current) {
            alive = false;
            openTrack(selected);
          }
        })
        .catch(() => {});
    }, 650);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [current, link, source]);
  function layout(reload = false) {
    const box = place.current?.getBoundingClientRect();
    if (!box || hidden || box.width < 1 || box.height < 1) return;
    const bounds = [box.x, box.y, box.width, box.height].map((n) =>
      Math.max(0, Math.round(n * window.devicePixelRatio)),
    );
    void panel(
      reload || (displayed !== current && !current.player)
        ? current.player
          ? "track"
          : "open"
        : "bounds",
      link,
      bounds,
    );
    if (reload && current.player) void panel("bounds", link, bounds);
    displayed = current;
  }
  useLayoutEffect(() => {
    if (hidden) return;
    const observer = new ResizeObserver(() => layout());
    observer.observe(place.current!);
    const resize = () => layout();
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      void panel("hide");
    };
  }, [current, hidden]);
  return (
    <section className="stationPanel">
      <header>
        <Icon
          label={t("Свернуть плеер", "Minimize player")}
          onClick={() => go("home")}
        >
          <ChevronLeft />
        </Icon>
        <Service i={source} />
        <div>
          <strong>{title}</strong>
          <small>
            {name} ·{" "}
            {proxyMode() === 2
              ? t("Франкфурт", "Frankfurt")
              : t("Веб-плеер", "Web player")}
          </small>
        </div>
        {current.player && (
          <button className="soft" onClick={() => showProvider(false)}>
            {t("К плееру", "Back to player")}
          </button>
        )}
        <Icon
          label={t("Перезагрузить", "Reload")}
          onClick={() => {
            current.player?.reset();
            layout(true);
          }}
        >
          <RefreshCw />
        </Icon>
        <Icon
          label={t("Открыть в браузере", "Open in browser")}
          onClick={() => browser(link)}
        >
          <ArrowUpRight />
        </Icon>
        <Icon
          label={t("Закрыть ", "Close ") + name}
          onClick={() => void closeStation()}
        >
          <X />
        </Icon>
      </header>
      <div ref={place} className="stationHost" />
      <small>
        {t(
          "Для полного воспроизведения войдите в свой аккаунт на площадке. Управление треком находится в её плеере.",
          "Sign in to your provider for full playback. Use the controls in its player.",
        )}
      </small>
    </section>
  );
}
export function StationMini() {
  const { title, source } = s.station!;
  return (
    <div className="stationMini">
      <button onClick={() => go("player")}>
        <Service i={source} />
        <strong>{title}</strong>
      </button>
      <Icon
        label={t("Закрыть ", "Close ") + services[source]}
        onClick={() => void closeStation()}
      >
        <X />
      </Icon>
    </div>
  );
}

export function StationActions() {
  const { source, player } = s.station!;
  const name = services[source];
  const status = player!.status;
  const hint = {
    login: t(
      "Войдите в Deezer для полной версии",
      "Sign in to Deezer for full playback",
    ),
    interaction: t(
      "Нужно действие в плеере площадки",
      "Check the provider player",
    ),
    excerpt: t(
      "Площадка отдаёт только фрагмент",
      "Only a preview is available",
    ),
    region: t(
      "Площадка недоступна. Проверьте режим прокси",
      "Service unavailable. Check your proxy settings",
    ),
    unavailable: t(
      "Запись недоступна для воспроизведения",
      "Track unavailable",
    ),
    loading: t("Подключаем плеер…", "Connecting…"),
    ready: t("Запускаем трек…", "Starting track…"),
    active: "",
    ended: "",
  }[status];
  return (
    <>
      <button
        className="soft"
        aria-label={t("Открыть ", "Open ") + name}
        onClick={() => showProvider()}
      >
        <Service i={source} />
        {status === "login" ? t("Войти в Deezer", "Sign in to Deezer") : name}
      </button>
      <Icon
        label={t("Закрыть ", "Close ") + name}
        onClick={() => void closeStation()}
      >
        <X />
      </Icon>
      {hint && (
        <small role="status" className="playHint">
          {hint}
        </small>
      )}
    </>
  );
}

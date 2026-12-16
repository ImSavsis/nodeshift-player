import React, { useState, type ReactNode } from "react";
import { SiDiscord, SiLastdotfm, SiObsstudio } from "react-icons/si";
import { FcGoogle } from "react-icons/fc";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Monitor,
  Mail,
  KeyRound,
  Globe,
  Unplug,
  Music,
  RefreshCw,
  Plus,
  ChevronLeft,
  LogOut,
  Check,
  Link,
  Upload,
  Search,
  Image,
  Disc,
  AudioLines,
  MousePointer,
  SlidersHorizontal,
  PanelLeft,
  PanelRight,
  PanelTop,
  PanelBottom,
} from "lucide-react";
import {
  state as s,
  modal,
  save,
  draw,
  pref,
  setPref,
  sync,
  notice,
  go,
  native,
  invoke,
  bytes,
  clearCache,
  audio,
  applyProxy,
  canRouteMusic,
  proxyMode,
  endpoints,
  social,
  art,
  applyEq,
  eqBands,
  eqPresets,
  broadcast,
  checkUpdates,
  applyUpdate,
  appVersion,
  platformIds,
  services,
  platform,
} from "./core";
import { sectionTitle, serviceTitle, t } from "./i18n";
import { Icon, pick, Service } from "./ui";
const sections = [
  "Общее",
  "Вид",
  "Плеер",
  "Мини плеер",
  "Оверлей",
  "Кастом",
  "Мастерская",
  "Интеграции",
  "Хранилище",
  "Прокси",
  "Приватность",
  "Безопасность",
];
const palettes = ["Под трек", "Neutral", "AMOLED", "Crimson", "Nord"];
const colors = ["#212329", "#090909", "#000000", "#180b10", "#161d26"];
const typefaces = [
  [
    "Стандартный",
    "Inter",
    "Arial",
    "Segoe UI",
    "Roboto",
    "Helvetica Neue",
    "Tahoma",
  ],
  ["Unbounded", "Trebuchet MS", "Verdana"],
  ["Georgia", "Times New Roman"],
  ["Consolas", "Courier New"],
];
const scales = [0.75, 0.9, 1, 1.1, 1.25];
const radii = [0, 5, 12, 22];
export function theme(max: boolean) {
  const light =
    pref("theme") === 1 ||
    (pref("theme") === 2 && matchMedia("(prefers-color-scheme:light)").matches);
  const pal = pref("palette", 1),
    bg = pref("bg", "") || (!pal && s.current ? art(s.current) : "");
  const font = pref("font", "Стандартный");
  const scale =
    max && pref("fullScale")
      ? scales[pref("fullScale") - 1]
      : scales[pref("zoom", 2)];
  return {
    "--active-tone": light
      ? "#346000"
      : pal === 1
        ? "#c3ff80"
        : "var(--accent)",
    "--base": light ? "#efefef" : "#060606",
    "--bg": light ? "#fff" : colors[pal],
    "--panel": light
      ? "#f0f0f0"
      : pal === 1
        ? "#0e0e0e"
        : "color-mix(in srgb,var(--bg),#fff 5%)",
    "--soft": light ? "#e4e4e4" : "#ffffff09",
    "--fg": light ? "#101010" : "#fafafa",
    "--muted": light ? "#595959" : "#989898",
    "--accent": light
      ? "#111"
      : pal === 3
        ? "#ff8b9b"
        : pal === 4
          ? "#a1deef"
          : "#fafafa",
    "--r": radii[pref("radius", 2)] + "px",
    "--glass": bg ? pref("glass", 84) + "%" : "100%",
    "--font": ["Стандартный", "Inter"].includes(font)
      ? '"Inter Variable"'
      : font === "Unbounded"
        ? '"Unbounded Variable"'
        : font,
    "--weight": [500, 400, 500, 600, 700][pref("weight")],
    "--bgimg": bg ? "url(" + JSON.stringify(bg) + ")" : "none",
    "--cursor": pref("cursor")
      ? "url(" + JSON.stringify(pref("cursor")) + "),auto"
      : "auto",
    "--knob": pref("knob")
      ? "url(" + JSON.stringify(pref("knob")) + ")"
      : "none",
    zoom: scale * [0.8, 0.9, 1, 1.1, 1.2][pref("size", 2)],
  } as React.CSSProperties;
}
function row(
  title: string,
  sub: string,
  controls: ReactNode,
  icon?: ReactNode,
  stack = false,
) {
  return (
    <div key={title} className={"setting " + (stack ? "stack" : "")}>
      {icon}
      <div>
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </div>
      {controls}
    </div>
  );
}
function group(...children: ReactNode[]) {
  return (
    <section className="group">
      {children.map((c, i) => (
        <React.Fragment key={i}>{c}</React.Fragment>
      ))}
    </section>
  );
}
function cap(title: string) {
  return <h4>{title}</h4>;
}
function change(k: string, v: any) {
  if (k === "autostart") {
    if (!native) return notice("Доступно в приложении Windows");
    invoke("plugin:autostart|" + (v ? "enable" : "disable"))
      .then(() => setPref(k, v))
      .catch(notice);
    return;
  }
  setPref(k, v);
  if (k === "proxy") applyProxy();
  if (k === "discord" || k === "rpcArt" || k === "rpcTime") broadcast();
}
function sw(
  k: string,
  title: string,
  sub: string,
  start = false,
  icon?: ReactNode,
  off = false,
) {
  const on = !!pref(k, start);
  return row(
    title,
    sub,
    <button
      aria-label={title}
      role="switch"
      aria-checked={on}
      className="switch"
      disabled={off}
      onClick={() => change(k, !on)}
    >
      <i />
    </button>,
    icon,
  );
}
function choices(
  k: string,
  options: ReactNode[],
  def = 0,
  labels?: string[],
  action?: (i: number) => void,
) {
  return (
    <div className="choices">
      {options.map((v, i) => (
        <button
          key={i}
          title={labels?.[i]}
          aria-pressed={i === pref(k, def)}
          onClick={() => (action ? action(i) : change(k, i))}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
function pickOne(
  k: string,
  title: string,
  sub: string,
  opts: string,
  def = 0,
  stack = false,
) {
  return row(title, sub, choices(k, opts.split("|"), def), null, stack);
}
function slider(
  k: string,
  title: string,
  min: number,
  max: number,
  def: number,
  unit = "%",
) {
  const v = pref(k, def);
  return (
    <label className="slider" key={k}>
      <span style={{ width: (100 * (v - min)) / (max - min) + "%" }} />
      <b>{title}</b>
      {v}
      {unit}
      <input
        aria-label={title}
        type="range"
        min={min}
        max={max}
        value={v}
        onChange={(e) => setPref(k, +e.target.value)}
      />
    </label>
  );
}
function preview(
  k: string,
  opts: string[],
  def = 0,
  action?: (i: number) => void,
) {
  return (
    <div className={"previews " + (k === "mini" ? "miniMock" : k)}>
      {opts.map((name, i) => (
        <button
          key={i}
          aria-pressed={pref(k, def) === i}
          onClick={() => (action ? action(i) : setPref(k, i))}
        >
          <div
            className={"mock m" + i}
            style={k === "palette" ? { background: colors[i] } : {}}
          >
            <i />
            <b />
            <span />
            <u />
            <em />
          </div>
          {name}
        </button>
      ))}
    </div>
  );
}
const positions = [
  <PanelTop />,
  <PanelBottom />,
  <PanelLeft />,
  <PanelRight />,
];
function General() {
  const current = serviceTitle(services[platform()]);
  return (
    <>
      {group(
        row(
          t("Язык приложения", "App language"),
          t("Русский или English", "Russian or English"),
          choices(
            "lang",
            ["us", "ru"].map((f) => <i className={"flag " + f} />),
            1,
            ["English", "Русский"],
          ),
        ),
        row(
          t("Платформа", "Source") + " · " + current,
          platform() === 9
            ? t(
                "Поиск по всем доступным каталогам",
                "Search all available catalogs",
              )
            : t("Искать только здесь", "Search here only"),
          <div className="sourceChoices">
            {choices(
              "platform",
              platformIds.map((i) => <Service i={i} />),
              0,
              platformIds.map((i) => serviceTitle(services[i])),
              (i) => {
                s.source = platformIds[i];
                setPref("platform", i);
              },
            )}
          </div>,
          undefined,
          true,
        ),
      )}
      {cap(t("Медиатека", "Library"))}
      {group(
        row(
          t("Предпочтения артистов", "Artist preferences"),
          t("Выбрано артистов · ", "Selected artists · ") +
            s.lib.Artists.length,
          <button className="soft" onClick={() => go("artists")}>
            {t("Открыть", "Open")}
          </button>,
        ),
        pickOne(
          "append",
          t("Добавление", "Playlist insertion"),
          t(
            "Куда встаёт трек, добавленный в плейлист",
            "Where a newly added track is placed",
          ),
          t("В начало|В конец", "At top|At bottom"),
        ),
        row(
          t("Синхронизировать", "Sync library"),
          s.token
            ? t("Медиатека с других устройств", "Library across your devices")
            : t(
                "Сейчас открыт гостевой профиль",
                "Currently using guest profile",
              ),
          <Icon
            label={t("Синхронизировать", "Sync")}
            onClick={() => sync().catch(notice)}
          >
            <RefreshCw />
          </Icon>,
        ),
        row(
          t("Общий кеш треков", "Local track cache"),
          t(
            "Файлы хранятся только на устройстве",
            "Files are stored locally on this device",
          ),
          <Unplug />,
        ),
      )}
      {cap(t("Запуск", "Startup"))}
      {group(
        sw(
          "autostart",
          t("Автозапуск", "Launch at startup"),
          t(
            "nodeshift.pw открывается при запуске Windows",
            "Open nodeshift.pw when Windows starts",
          ),
        ),
        sw(
          "autoUpdate",
          t("Автообновление", "Auto-update"),
          t(
            "Автоматически проверять новые версии при запуске",
            "Automatically check for new versions on startup",
          ),
          true,
        ),
        row(
          t("Обновления", "Updates"),
          s.update?.available
            ? t("Доступна версия v", "Available v") +
                s.update.latest +
                (s.update.notes ? " · " + s.update.notes : "")
            : t("Текущая версия · v", "Current version · v") +
                (s.update?.current || appVersion),
          s.update?.available ? (
            <button
              className="white"
              disabled={s.updating}
              onClick={() => void applyUpdate()}
            >
              {s.updating
                ? t("Загрузка…", "Downloading…")
                : t("Обновить", "Update now")}
            </button>
          ) : (
            <button
              className="soft"
              disabled={!native}
              onClick={() => void checkUpdates(false)}
            >
              {t("Проверить", "Check")}
            </button>
          ),
        ),
        sw(
          "tray",
          t("Сворачивать в трей", "Minimize to tray"),
          t(
            "Крестик прячет окно в трей, музыка играет дальше",
            "Close button hides window to tray while music keeps playing",
          ),
          true,
        ),
        pickOne(
          "economy",
          t("Экономия ресурсов", "Power saving"),
          t("Когда упрощать эффекты", "When to reduce visual effects"),
          t(
            "Выключено|При сворачивании|В фоне",
            "Off|When minimized|In background",
          ),
          2,
          true,
        ),
      )}
    </>
  );
}
function View() {
  const families = typefaces[pref("family")];
  return (
    <>
      {group(
        pickOne(
          "theme",
          "Тема",
          "Тёмный, светлый или как в системе",
          "Тёмная|Светлая|Системная",
        ),
        row(
          "Цвет",
          "Готовые палитры, цвета обложки или своя тема",
          preview("palette", palettes, 1),
          null,
          true,
        ),
        row(
          "Прозрачность",
          "Стекло включается само, когда стоит свой фон",
          <button
            className="outline"
            onClick={() => setPref("trans", !pref("trans"))}
          >
            Выбрать
          </button>,
        ),
        !!pref("trans") && slider("glass", "Непрозрачность", 35, 100, 84),
      )}
      {cap("Текст")}
      {group(
        row(
          "Шрифт",
          "Каким шрифтом написано всё приложение",
          choices(
            "family",
            ["Система", "Модерн", "Засечки", "Моно"],
            0,
            undefined,
            (i) => {
              setPref("family", i);
              setPref("font", typefaces[i][0]);
            },
          ),
          null,
          true,
        ),
        <div className="previews fonts">
          {families.map((f) => (
            <button
              key={f}
              aria-pressed={pref("font", "Стандартный") === f}
              onClick={() => setPref("font", f)}
            >
              <b
                style={{
                  fontFamily: f === "Unbounded" ? "Unbounded Variable" : f,
                }}
              >
                Aa
              </b>
              {f}
            </button>
          ))}
        </div>,
        pickOne(
          "size",
          "Размер шрифта",
          "Текст и всё вокруг него станет крупнее или меньше",
          "12|14|16 Авто|18|20",
          2,
        ),
        pickOne(
          "weight",
          "Жирность шрифта",
          "Насколько толстые буквы в обычном тексте",
          "Авто|400|500|600|700",
          0,
          true,
        ),
      )}
      {cap("Форма")}
      {group(
        row(
          "Скругление углов",
          "Насколько круглые углы у панелей, обложек и кнопок",
          <>
            <div className="mockWindow">
              {[1, 2, 3, 4, 5].map((i) => (
                <i key={i} />
              ))}
            </div>
            {choices("radius", ["Нет", "Маленькое", "Среднее", "Большое"], 2)}
          </>,
          null,
          true,
        ),
        sw(
          "service",
          "Показывать площадки",
          "Значок сервиса рядом с длительностью трека",
        ),
        row(
          "Кнопки окна",
          "Как выглядят кнопки свернуть, развернуть и закрыть",
          <>
            <div className="mockWindow">
              <small>●　●　●　　　　　　　　　　　　　　　−　□　×</small>
              {[1, 2, 3, 4, 5].map((i) => (
                <i key={i} />
              ))}
            </div>
            {choices("buttons", ["Авто", "Windows", "macOS"])}
          </>,
          null,
          true,
        ),
        pickOne(
          "zoom",
          "Масштаб в окне",
          "Размер всего интерфейса, когда окно не на весь экран",
          "75%|90%|100%|110%|125%",
          2,
          true,
        ),
        pickOne(
          "fullScale",
          "Масштаб на весь экран",
          "Размер интерфейса, когда окно развёрнуто",
          "Авто|75%|90%|100%|110%|125%",
          0,
          true,
        ),
      )}
      {cap("Вкладки")}
      {group(
        row(
          "Позиция вкладок",
          "У какого края окна стоит панель вкладок",
          choices("nav", positions, 2, ["Сверху", "Снизу", "Слева", "Справа"]),
        ),
        row(
          "Стиль вкладок",
          "Как выглядит панель вкладок",
          preview("navStyle", ["Полный", "Круглый", "Плавающий"]),
          null,
          true,
        ),
        pickOne(
          "searchStyle",
          "Поиск",
          "Как открывается поиск",
          "Сверху|Окном",
        ),
        sw("autoHide", "Скрытие элементов", "Неактивные панели прячутся"),
      )}
    </>
  );
}
function Playback() {
  return (
    <>
      {group(
        row(
          "Стиль плеера",
          "Как выглядит большой плеер",
          <>
            <div className={"example p" + pref("player")}>
              <i />
              <span>
                <b />
                <b />
                <b />
                <em>●　⬤　●</em>
              </span>
            </div>
            {choices("player", ["Обычный", "Пластинка", "Большой"])}
          </>,
          null,
          true,
        ),
        row(
          "Выравнивание заголовка",
          "Где в плеере стоят название и исполнитель",
          choices(
            "align",
            [<AlignLeft />, <AlignCenter />, <AlignRight />],
            1,
            ["Слева", "Центр", "Справа"],
          ),
        ),
        sw(
          "avatars",
          "Аватарки артистов",
          "Маленькое фото перед именем исполнителя",
          true,
        ),
        row(
          "Визуализатор",
          "Где показывать визуализатор в плеере",
          preview("visual", ["Выключено", "Полоса", "На обложке"]),
          null,
          true,
        ),
        row(
          "Тип ползунка",
          "Как выглядит полоска времени трека",
          preview("seek", ["Обычный", "Тонкий", "Плавный"]),
          null,
          true,
        ),
      )}
      {cap("Обложка")}
      {group(
        sw(
          "canvas",
          "Живые обложки",
          "Показывать анимацию, если она найдена",
          true,
        ),
        pickOne(
          "side",
          "Позиция обложки",
          "С какой стороны плеера стоит обложка",
          "Слева|Справа",
        ),
        sw("inset", "Обложка в обложке", "Малая обложка внутри большой"),
      )}
      {cap("Очередь")}
      {group(
        pickOne(
          "restore",
          "При запуске",
          "Что восстанавливать при открытии",
          "Ничего|Трек|Очередь",
          2,
        ),
        sw(
          "queue",
          "Показывать очередь",
          "Список следующих треков рядом с плеером",
          true,
        ),
        sw(
          "next",
          "Предпросмотр следующего трека",
          "Какой трек будет играть следующим",
          true,
        ),
        pickOne(
          "queuePos",
          "Положение очереди",
          "С какой стороны плеера стоит очередь",
          "Снизу|Слева|Справа",
        ),
        row(
          "Вид очереди",
          "Как подробно показаны треки в очереди",
          preview("queueView", ["Обычный", "Развернутый"]),
          null,
          true,
        ),
        sw(
          "continue",
          "Продолжать очередь",
          "Когда очередь закончится, дальше играет подборка",
          true,
        ),
        sw(
          "enqueue",
          t("Добавлять следующие", "Enqueue following tracks"),
          t(
            "В очередь встают и треки, которые идут после него",
            "Automatically queue tracks that follow",
          ),
          true,
        ),
      )}
      {cap(t("Эквалайзер", "Equalizer"))}
      {group(
        row(
          t("Пресет эквалайзера", "Equalizer preset"),
          t("5-полосный аудиоэквалайзер", "5-band audio equalizer"),
          <div className="choices">
            {eqPresets.map((preset) => {
              const cur: number[] = pref("eq", [0, 0, 0, 0, 0]);
              const active = preset.gains.every((g, i) => cur[i] === g);
              return (
                <button
                  key={preset.name}
                  aria-pressed={active}
                  onClick={() => {
                    setPref("eq", [...preset.gains]);
                    applyEq();
                  }}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>,
          null,
          true,
        ),
        ...eqBands.map((freq, idx) => {
          const cur: number[] = pref("eq", [0, 0, 0, 0, 0]);
          const val = cur[idx] ?? 0;
          const label = freq >= 1000 ? freq / 1000 + " kHz" : freq + " Hz";
          return (
            <label className="slider" key={freq}>
              <span style={{ width: ((val + 12) / 24) * 100 + "%" }} />
              <b>{label}</b>
              {val > 0 ? "+" + val : val} dB
              <input
                aria-label={label}
                type="range"
                min={-12}
                max={12}
                step={1}
                value={val}
                onChange={(e) => {
                  const next = [...pref("eq", [0, 0, 0, 0, 0])];
                  next[idx] = +e.target.value;
                  setPref("eq", next);
                  applyEq();
                }}
              />
            </label>
          );
        }),
      )}
    </>
  );
}
function Mini() {
  return (
    <>
      {group(
        row(
          "Стиль",
          "Маленький плеер у края окна, пока большой закрыт",
          preview("mini", ["Полный", "Закруглённый", "Гибрид"], 1),
          null,
          true,
        ),
      )}
      {cap("Вид")}
      {group(
        row(
          "Позиция",
          "У какого края окна он стоит",
          choices("edge", positions, 1, ["Сверху", "Снизу", "Слева", "Справа"]),
        ),
        row(
          "Фон",
          "Чем залит мини плеер",
          preview("fill", ["Тема", "Обложка", "Цвет обложки"], 2),
          null,
          true,
        ),
        row(
          "Прогресс",
          "Как видно, сколько трека прошло",
          preview("progress", ["Линия", "Фоном", "Вокруг обложки"], 1),
          null,
          true,
        ),
        pickOne(
          "round",
          "Обложка",
          "Форма обложки в мини плеере",
          "По умолчанию|Круглая",
          1,
        ),
        pickOne(
          "capsule",
          "Форма",
          "Форма самого мини плеера",
          "По умолчанию|Капсула",
          1,
        ),
      )}
    </>
  );
}
function OverlaySettings() {
  return (
    <>
      {group(
        row(
          "Режим",
          "Маленький плеер поверх других программ и игр",
          preview("overlay", [
            "Отключен",
            "Полноэкранный",
            "Остров",
            "Карточка",
          ]),
          null,
          true,
        ),
        sw(
          "autoOverlay",
          "Появляться само",
          "Разворачивается, когда окно свёрнуто или скрыто",
        ),
      )}
      {cap("Окно")}
      {group(
        pickOne(
          "shape",
          "Форма",
          "Углы плашки оверлея",
          "Квадратная|Скруглённая",
        ),
        row(
          "Положение на экране",
          "В каком месте экрана он стоит",
          <div className="dots">
            {Array.from({ length: 9 }, (_, i) => (
              <button
                aria-label={"Позиция " + (i + 1)}
                key={i}
                aria-pressed={pref("position", 2) === i}
                onClick={() => setPref("position", i)}
              >
                <i />
              </button>
            ))}
          </div>,
          null,
          true,
        ),
      )}
      {cap("Размер и прозрачность")}
      {group(
        slider("opacity", "Непрозрачность", 20, 100, 90),
        slider("scale", "Масштаб", 60, 140, 100),
        slider("width", "Ширина", 260, 580, 340, "px"),
        slider("height", "Высота", 50, 140, 58, "px"),
      )}
    </>
  );
}
function Privacy() {
  function privacy(
    k: string,
    t: string,
    d: string,
    def = 1,
    vals = "Все|Друзья|Никто",
  ) {
    return row(
      t,
      d,
      <div className="choices">
        {vals.split("|").map((v, i) => (
          <button
            key={v}
            aria-pressed={(s.lib.Privacy[k] ?? def) === i}
            onClick={() => {
              s.lib.Privacy[k] = i;
              save();
            }}
          >
            {v}
          </button>
        ))}
      </div>,
    );
  }
  return (
    <>
      {group(
        sw(
          "onlineMeta",
          "Тексты и обложки",
          "Искать по исполнителю, названию, альбому и длительности",
          true,
        ),
        sw(
          "onlineLocal",
          "Для моих файлов",
          "Передавать эти данные каталогам для поиска оформления",
          false,
        ),
      )}
      {group(
        privacy(
          "online",
          "Онлайн статус",
          "Видно ли другим, что вы сейчас в сети",
        ),
        privacy("activity", "Активность", "Статус и текущий трек"),
        privacy(
          "friends",
          "Количество друзей",
          "Кто видит, сколько у вас друзей",
        ),
        privacy(
          "stats",
          "Статистика профиля",
          "Число прослушиваний и суммарная длительность",
          2,
        ),
        privacy("lists", "Плейлисты", "Ваши открытые плейлисты в профиле", 0),
        privacy("likes", "Любимое", "Треки, которые вы лайкнули", 2),
        privacy(
          "device",
          "Устройство",
          "Кто видит, с ПК или телефона вы слушаете",
        ),
        privacy(
          "dates",
          "Даты активности",
          "Когда вы зарегистрировались и заходили",
        ),
        privacy(
          "requests",
          "Заявки в друзья",
          "Кто может позвать вас в друзья",
          0,
          "Все|Друзья друзей|Никто",
        ),
      )}
      {cap("Очередь и слушать вместе")}
      {group(
        privacy(
          "queue",
          "Кто кидает треки в очередь",
          "Друг предлагает трек, вы решаете",
          0,
          "Друзья|Выбранные|Никто",
        ),
        privacy(
          "listen",
          "Слушать с вами",
          "Друг подключается к тому, что играет у вас",
          1,
          "Сразу|Спрашивать|Никто",
        ),
      )}
    </>
  );
}
function Security() {
  return (
    <>
      {group(
        row(
          t("Юзернейм", "Username"),
          "@" + s.name,
          <button disabled={!s.token} onClick={() => go("profile")}>
            {t("Изменить", "Change")}
          </button>,
          <Globe />,
        ),
        row(
          t("Пароль", "Password"),
          "••••••••",
          <button
            disabled={!s.token || s.external}
            onClick={() => modal("Пароль")}
          >
            {t("Изменить", "Change")}
          </button>,
          <KeyRound />,
        ),
        row(
          t("Почта", "Email"),
          s.mail || t("Не указана", "Not set"),
          <button
            disabled={!s.token || s.external}
            onClick={() => modal("Почта")}
          >
            {t("Изменить", "Change")}
          </button>,
          <Mail />,
        ),
      )}
      {cap("Способ входа")}
      {group(
        row(
          "NodeShift",
          s.provider === "sso"
            ? "Текущий аккаунт"
            : "Google и почта на sso.nodeshift.space",
          null,
          <FcGoogle />,
        ),
        row(
          "Discord",
          s.provider === "discord"
            ? "Текущий аккаунт"
            : "Отдельный профиль при входе через Discord",
          null,
          <SiDiscord color="#5865f2" />,
        ),
      )}
      {cap("Устройства")}
      {group(
        row(
          "Windows · @" + s.name,
          "Текущее устройство",
          <button onClick={() => modal("Выйти")}>Выйти</button>,
          <Monitor />,
        ),
        row(
          "Войти на другом устройстве",
          "Вход по коду пока недоступен",
          <button disabled>Ввести код</button>,
          <KeyRound />,
        ),
      )}
    </>
  );
}
function Storage() {
  const [local, choose] = useState(false);
  const mb = (n: number) => (n / 1024 / 1024).toFixed(1),
    total = bytes(),
    files = Object.entries(s.cached)
      .filter(([id]) => id.startsWith("local:"))
      .reduce((n, [, size]) => n + size, 0);
  return (
    <>
      {group(
        <div className="storage">
          <div>
            <div className="ring">
              <b>{mb(total)}</b>МБ
            </div>
            из {["1 ГБ", "2 ГБ", "5 ГБ", "10 ГБ", "∞"][pref("limit", 1)]}
          </div>
          <div>
            Что очистить?
            {["Загрузки", "Локальные копии", "Прочее"].map((a, i) => (
              <button key={a} disabled={i !== 1} onClick={() => choose(!local)}>
                <i>{(!i || (i === 1 && local)) && <Check />}</i>
                {a}
                <small>{mb([total - files, files, 0][i])} МБ</small>
              </button>
            ))}
          </div>
        </div>,
      )}
      {group(
        sw(
          "cache",
          "Кеширование треков",
          "Сохранять доступные полные записи на компьютере",
          true,
        ),
        pickOne(
          "limit",
          "Размер хранилища",
          "Сколько места на диске можно занять",
          "1 ГБ|2 ГБ|5 ГБ|10 ГБ|∞",
          1,
        ),
        sw(
          "cachePlayed",
          "Прослушанное ♫",
          "Каждый трек, который вы дослушали",
          true,
        ),
        sw(
          "preload",
          "Быстрый переход",
          "Подгружать следующий трек из очереди",
          true,
        ),
        sw("cacheLike", "Лайк ♥", "Треки, которые вы лайкнули"),
        sw("cacheList", "Плейлист ☷", "Треки, которые вы добавили в плейлист"),
      )}
      {cap("Данные")}
      {group(
        row(
          "История поиска",
          "Запросы и открытые из поиска результаты",
          <button
            onClick={() => {
              s.history = [];
              setPref("history", []);
              notice("История очищена");
            }}
          >
            Очистить
          </button>,
        ),
        row(
          "Настройки треков",
          "Скорость воспроизведения",
          <button
            onClick={() => {
              setPref("speed", 1);
              audio.playbackRate = 1;
            }}
          >
            Сбросить
          </button>,
        ),
      )}
      <button
        className="white wide"
        onClick={() => clearCache(local).catch(notice)}
      >
        Очистить {mb(local ? total : total - files)} МБ
      </button>
    </>
  );
}
function Proxy() {
  const opts = ["Выключено", "Обычный", "Потоковый", "Свой прокси", "Zapret"],
    idx = proxyMode();
  return (
    <>
      {group(
        <div className="route">
          <span>
            <Monitor />
            Ваш компьютер
          </span>
          <b>
            <Globe />
            {opts[idx]}
          </b>
          <span>
            <Music />
            Музыка
          </span>
        </div>,
      )}
      {cap("Режим прокси")}
      {group(
        <div className="modes">
          {opts.map((v, i) => (
            <button
              key={v}
              disabled={(i === 2 && !canRouteMusic()) || i === 4}
              aria-pressed={idx === i}
              onClick={() => change("proxy", i)}
            >
              <Globe />
              <div>
                <strong>{v}</strong>
                <small>
                  {
                    [
                      "Музыка идёт напрямую",
                      "Системные настройки для каталога и аудио",
                      canRouteMusic()
                        ? "Deezer и SoundCloud через Франкфурт"
                        : "Доступно участникам общего каталога в Windows",
                      "HTTP или HTTPS для каталога и аудио",
                      "Недоступно",
                    ][i]
                  }
                </small>
              </div>
            </button>
          ))}
        </div>,
        idx === 3 && (
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              const address = String(
                new FormData(e.currentTarget).get("address"),
              );
              try {
                await invoke("proxy", { address });
                setPref("proxyURL", address);
                notice("Настройки применены");
              } catch (e) {
                notice(e);
              }
            }}
          >
            <input
              type="url"
              required
              name="address"
              placeholder="http://host:port"
              defaultValue={pref("proxyURL", "")}
            />
            <button>Применить</button>
          </form>
        ),
      )}
    </>
  );
}
function Integrations() {
  return (
    <>
      {group(
        sw(
          "discord",
          "Discord Rich Presence",
          t(
            "Слушает nodeshift.pw · трек, прогресс и кнопка nodeshift.pw",
            "Listening to nodeshift.pw · track, progress & nodeshift.pw button",
          ),
          true,
          <SiDiscord color="#5865f2" />,
          !native,
        ),
        sw(
          "rpcArt",
          t("Кастомная обложка", "Track artwork"),
          t("Обложка трека в статусе", "Show track cover in Discord status"),
          true,
          null,
          !native,
        ),
        sw(
          "rpcTime",
          t("Прогресс воспроизведения", "Playback progress"),
          t(
            "Полоска времени трека в статусе",
            "Show elapsed/remaining time in status",
          ),
          true,
          null,
          !native,
        ),
      )}
      {group(
        row(
          "Last.fm",
          "Не подключено",
          <button className="outline" disabled>
            Подключить
          </button>,
          <SiLastdotfm color="red" />,
        ),
        sw(
          "lastHistory",
          "История прослушиваний",
          "Отправлять прослушанные треки в Last.fm",
          false,
          null,
          true,
        ),
        sw(
          "lastNow",
          "Сейчас играет",
          "Текущий трек в профиле",
          false,
          null,
          true,
        ),
      )}
      {group(
        row(
          "OBS Studio",
          "Виджет текущего трека для трансляций",
          null,
          <SiObsstudio />,
        ),
        pickOne(
          "compact",
          "Размер плашки",
          "Насколько большая плашка на трансляции",
          "Стандартный|Компактный",
        ),
        sw(
          "hidePaused",
          "Скрывать при паузе",
          "Плашка пропадает с трансляции на паузе",
        ),
        pref("obs") ? (
          <>
            <input
              value={endpoints.catalog + "/obs"}
              readOnly
              onClick={(e) => e.currentTarget.select()}
            />
            <button className="soft wide" onClick={() => setPref("obs", false)}>
              Отключить
            </button>
          </>
        ) : (
          <button
            className="white wide"
            onClick={() => {
              setPref("obs", true);
              navigator.clipboard
                .writeText(endpoints.catalog + "/obs")
                .then(() => notice("Ссылка на источник OBS скопирована"))
                .catch(notice);
            }}
          >
            Создать
          </button>
        ),
      )}
    </>
  );
}
function upload(slot: string) {
  pick("image/png,image/jpeg,image/webp,image/gif", async (files) => {
    const f = files[0];
    if (f.size > 1500000) throw Error("Выберите картинку до 1,5 МБ");
    const reader = new FileReader();
    reader.onload = () => {
      try {
        setPref(slot, reader.result);
        notice("Сохранено");
      } catch {
        notice("Недостаточно места для картинки");
      }
    };
    reader.readAsDataURL(f);
  });
}
function Custom() {
  const slots = ["bg", "cover", "visual", "cursor", "knob"],
    names = ["Фон", "Обложка", "Визуализатор", "Курсор", "Ползунок"];
  const filled = slots.filter((k) => k !== "visual" && pref(k));
  return (
    <>
      {group(
        ...slots.map((k, i) =>
          row(
            names[i],
            [
              "За всем окном приложения",
              "Вместо обложек треков",
              "На обложке, пока играет музыка",
              "Вместо указателя мыши",
              "На бегунке ползунков",
            ][i],
            <Icon
              label={names[i]}
              onClick={() => {
                if (k === "visual") {
                  s.section = "Плеер";
                  draw();
                } else upload(k);
              }}
            >
              <Plus />
            </Icon>,
            [
              <Image />,
              <Disc />,
              <AudioLines />,
              <MousePointer />,
              <SlidersHorizontal />,
            ][i],
          ),
        ),
      )}
      {cap("Ваши файлы")}
      {group(
        <div className="custom">
          {filled.length ? (
            filled.map((k) => (
              <button key={k} className="soft" onClick={() => setPref(k, "")}>
                Убрать · {names[slots.indexOf(k)]}
              </button>
            ))
          ) : (
            <>
              <strong>Файлов пока нет</strong>
              <small>
                Загрузите картинку с компьютера или вставьте прямую ссылку
              </small>
            </>
          )}
          <div>
            <button className="soft" onClick={() => upload("bg")}>
              <Upload />
              Файл
            </button>
            <button className="soft" onClick={() => modal("Ссылка на фон")}>
              <Link />
              Ссылка
            </button>
          </div>
        </div>,
      )}
      {cap("Пресеты")}
      {group(
        <div className="custom">
          <strong>{pref("preset") ? "Мой пресет" : "Пресетов пока нет"}</strong>
          <small>Пресет запоминает палитру, тему и скругления</small>
          <div>
            <button
              className="soft"
              onClick={() =>
                setPref("preset", {
                  theme: pref("theme"),
                  palette: pref("palette", 1),
                  radius: pref("radius", 2),
                })
              }
            >
              <Plus />
              Сохранить
            </button>
            <button
              className="soft"
              disabled={!pref("preset")}
              onClick={() => {
                for (const [k, v] of Object.entries(pref("preset", {})))
                  setPref(k, v);
              }}
            >
              Применить
            </button>
          </div>
        </div>,
      )}
    </>
  );
}
function Workshop() {
  const [q, set] = useState("");
  const themes = [
    {
      Name: "Состояние",
      Palette: "Nord",
      Author: "nodeshift.pw",
      Downloads: 0,
      kind: 2,
    },
    ...palettes.map((p) => ({
      Name: p,
      Palette: p,
      Author: "nodeshift.pw",
      Downloads: 0,
      kind: 1,
    })),
    ...(s.social.themes || []),
  ];
  const filter = pref("filter"),
    sort = pref("sort");
  if (sort === 1) themes.reverse();
  else if (sort === 2) themes.sort((a, b) => b.Downloads - a.Downloads);
  return (
    <>
      <div className="workSearch">
        <Search />
        <input
          placeholder="Название, автор или #тег"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        <button className="soft" onClick={() => modal("Опубликовать палитру")}>
          <Plus />
          Опубликовать
        </button>
      </div>
      {group(
        pickOne(
          "filter",
          "Показать",
          "",
          "Все|Пресеты|Фоны|Эквалайзер",
          0,
          true,
        ),
        pickOne("sort", "Сначала", "", "Популярные|Новые|Скачиваемые", 0, true),
      )}
      <div className="workshop">
        {themes
          .filter(
            (t) =>
              (!filter || filter === (t.kind || 1)) &&
              (t.Name + " " + t.Author).toLowerCase().includes(q.toLowerCase()),
          )
          .map((t, i) => {
            const n = palettes.indexOf(t.Palette);
            function install() {
              setPref("palette", n);
              setPref("bg", t.kind === 2 ? "/art/winter.png" : "");
            }
            return (
              <div key={i}>
                <div
                  className="scene"
                  style={{
                    background:
                      t.kind === 2
                        ? "url(/art/winter.png) center/cover"
                        : colors[n],
                  }}
                >
                  {t.kind !== 2 && (
                    <img alt="" src="/mark.svg" width="46" height="46" />
                  )}
                </div>
                <strong>{t.Name}</strong>
                <small>
                  @{t.Author} · {t.Downloads} скачиваний
                </small>
                <div className="row">
                  <button
                    className="soft"
                    onClick={() => {
                      const old = s.prefs;
                      s.prefs = {
                        ...old,
                        palette: n,
                        bg: t.kind === 2 ? "/art/winter.png" : "",
                      };
                      draw();
                      setTimeout(() => {
                        s.prefs = JSON.parse(
                          localStorage.getItem("settings:" + s.storageID) ||
                            "{}",
                        );
                        draw();
                      }, 2500);
                    }}
                  >
                    Примерить
                  </button>
                  <button
                    className="white"
                    onClick={() => {
                      install();
                      if (t.Author !== "nodeshift.pw")
                        social("install", t.Name, t.Author).catch(notice);
                      notice("Установлено");
                    }}
                  >
                    Установить
                  </button>
                </div>
              </div>
            );
          })}
      </div>
      {filter === 3 && (
        <div className="workshop">
          {eqPresets.map((preset) => (
            <div key={preset.name}>
              <div className="scene" style={{ background: "#14181f" }}>
                <AudioLines size={42} />
              </div>
              <strong>{preset.name}</strong>
              <small>
                {preset.gains.map((g) => (g > 0 ? "+" + g : g)).join(" / ")} dB
              </small>
              <div className="row">
                <button
                  className="white"
                  onClick={() => {
                    setPref("eq", [...preset.gains]);
                    applyEq();
                    notice(
                      t(
                        "Пресет эквалайзера применён",
                        "Equalizer preset applied",
                      ),
                    );
                  }}
                >
                  {t("Применить", "Apply")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
export function Settings() {
  const Page = [
    General,
    View,
    Playback,
    Mini,
    OverlaySettings,
    Custom,
    Workshop,
    Integrations,
    Storage,
    Proxy,
    Privacy,
    Security,
  ][sections.indexOf(s.section)];
  return (
    <div className="preferences">
      <aside>
        <div className="row">
          <Icon
            label={t("К главной", "Back to home")}
            onClick={() => go("home")}
          >
            <ChevronLeft />
          </Icon>
          <span>
            <strong>@{s.name}</strong>
            <small>nodeshift.pw</small>
          </span>
          <Icon label={t("Выйти", "Sign out")} onClick={() => modal("Выйти")}>
            <LogOut />
          </Icon>
        </div>
        {sections.map((name) => (
          <button
            className={s.section === name ? "active" : ""}
            key={name}
            onClick={() => {
              s.section = name;
              draw();
            }}
          >
            {sectionTitle(name)}
          </button>
        ))}
      </aside>
      <div className="options">
        <h3>{sectionTitle(s.section)}</h3>
        <Page />
      </div>
    </div>
  );
}

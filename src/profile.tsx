import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  Camera,
  Check,
  ChevronLeft,
  Image,
  Move,
  PenLine,
  Trash2,
  X,
} from "lucide-react";
import {
  state as s,
  api,
  draw,
  notice,
  go,
  file,
  endpoints,
  pref,
  setPref,
  renameUser,
} from "./core";
import { t } from "./i18n";
import { Icon, pick } from "./ui";
import { host } from "./services";
type Slot = "Avatar" | "Header" | "Artwork";
type Frame = { ID: string; X: number; Y: number; Zoom: number };
type Profile = {
  Display: string;
  Bio: string;
  Status: string;
  Accent: string;
  Background: string;
  Avatar: Frame;
  Header: Frame;
  Artwork: Frame;
  Align: number;
  Shape: number;
  Size: number;
  Shade: number;
  Radius: number;
  Visible: boolean;
};
const empty = (): Frame => ({ ID: "", X: 50, Y: 50, Zoom: 1 });
function defaults(): Profile {
  return {
    Display: "",
    Bio: "",
    Status: "",
    Accent: "#ffffff",
    Background: "#161616",
    Avatar: empty(),
    Header: empty(),
    Artwork: empty(),
    Align: 0,
    Shape: 0,
    Size: 112,
    Shade: 24,
    Radius: 18,
    Visible: false,
  };
}
function profile(): Profile {
  const data = s.token ? s.profile : pref("guestProfile");
  return data?.Accent ? data : defaults();
}
const limit = 16 * 1024 * 1024;
function src(id: string) {
  return id ? host("srcnet") + "/media/profiles/" + id : "";
}
function Media({ frame, url }: { frame: Frame; url?: string }) {
  const [local, set] = useState("");
  useEffect(() => {
    if (!frame.ID.startsWith("local:") || url) return;
    let valid = true,
      object = "";
    file(frame.ID).then((b) => {
      if (valid && b) {
        object = URL.createObjectURL(b);
        set(object);
      }
    });
    return () => {
      valid = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [frame.ID, url]);
  const source = url || (frame.ID.startsWith("local:") ? local : src(frame.ID));
  if (!source) return null;
  const point = frame.X + "% " + frame.Y + "%";
  const style = {
    objectPosition: point,
    transformOrigin: point,
    transform: "scale(" + frame.Zoom + ")",
  };
  const video = /\.(webm|mp4)$/i.test(frame.ID);
  return video ? (
    <video
      key={source}
      style={style}
      muted
      autoPlay={!matchMedia("(prefers-reduced-motion: reduce)").matches}
      loop
      playsInline
      src={source}
    />
  ) : (
    <img
      width="512"
      height="512"
      style={style}
      alt=""
      draggable={false}
      src={source}
    />
  );
}
export function MyAvatar() {
  const p = profile();
  return p.Avatar.ID ? (
    <span className="myAvatar">
      <Media frame={p.Avatar} />
    </span>
  ) : (
    <>{(p.Display || s.name)[0]?.toUpperCase()}</>
  );
}
type Selected = Partial<Record<Slot, { file: File; url: string }>>;
function Card({
  p,
  selected = {},
  name = s.name,
  edit,
  slot,
  drag,
}: {
  p: Profile;
  selected?: Selected;
  name?: string;
  edit?: () => void;
  slot?: Slot;
  drag?: (e: PointerEvent<HTMLDivElement>, k: Slot) => void;
}) {
  function area(k: Slot) {
    return (
      <div
        className={"crop " + k + (slot === k ? " chosen" : "")}
        onPointerDown={(e) => drag?.(e, k)}
      >
        <Media frame={p[k]} url={selected[k]?.url} />
        {k === "Avatar" && !p.Avatar.ID && (
          <b>{(p.Display || name)[0]?.toUpperCase()}</b>
        )}
        {slot === k && <Move />}
      </div>
    );
  }
  return (
    <article
      className={"identity align" + p.Align + " shape" + p.Shape}
      style={
        {
          "--tone": p.Accent,
          "--size": p.Size + "px",
          "--shade": p.Shade / 100,
          backgroundColor: p.Background,
          borderRadius: p.Radius,
        } as CSSProperties
      }
    >
      {area("Artwork")}
      {area("Header")}
      <div className="person">
        {area("Avatar")}
        <div>
          <h2>{p.Display || "@" + name}</h2>
          {p.Display && <small>@{name}</small>}
          {p.Status && <strong>{p.Status}</strong>}
        </div>
        {edit && (
          <button className="editProfile" onClick={edit}>
            <PenLine />
            {t("Изменить профиль", "Edit profile")}
          </button>
        )}
      </div>
      {p.Bio && <p>{p.Bio}</p>}
    </article>
  );
}
export function ProfileTop() {
  const [editing, set] = useState(false);
  const p = profile();
  return (
    <>
      <Card p={p} edit={() => set(true)} />
      {editing && <Editor initial={p} close={() => set(false)} />}
    </>
  );
}
export function FriendPage() {
  const [p, set] = useState<Profile>(),
    [error, fail] = useState("");
  useEffect(() => {
    api("profile?name=" + encodeURIComponent(s.detail))
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  return (
    <div className="page">
      <Icon label="Назад" onClick={() => go("profile")}>
        <ChevronLeft />
      </Icon>
      {p ? <Card p={p} name={s.detail} /> : <p>{error || "Загрузка…"}</p>}
    </div>
  );
}
function Editor({ initial, close }: { initial: Profile; close: () => void }) {
  const [p, patch] = useState(initial),
    [slot, select] = useState<Slot>("Header"),
    [selected, set] = useState<Selected>({}),
    [busy, wait] = useState(false),
    [handle, setHandle] = useState("@" + s.name),
    [handleState, setHandleState] = useState<
      "same" | "checking" | "free" | "taken" | "invalid" | "reserved"
    >("same");
  const urls = useRef<string[]>([]);
  useEffect(
    () => () => urls.current.forEach((url) => URL.revokeObjectURL(url)),
    [],
  );
  useEffect(() => {
    if (!s.token) return;
    const clean = handle.replace(/^@/, "").trim().toLowerCase();
    if (clean === s.name) {
      setHandleState("same");
      return;
    }
    if (!/^[a-z0-9._-]{3,30}$/.test(clean)) {
      setHandleState("invalid");
      return;
    }
    let active = true;
    setHandleState("checking");
    const id = setTimeout(() => {
      api("username?name=" + encodeURIComponent(clean))
        .then((res) => {
          if (!active) return;
          if (res?.same) setHandleState("same");
          else if (res?.available) setHandleState("free");
          else if (res?.reason === "reserved") setHandleState("reserved");
          else if (res?.reason === "invalid") setHandleState("invalid");
          else setHandleState("taken");
        })
        .catch(() => {
          if (active) setHandleState("invalid");
        });
    }, 280);
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [handle]);
  const frame = p[slot];
  function change(value: Partial<Profile>) {
    patch((old) => ({ ...old, ...value }));
  }
  function crop(value: Partial<Frame>) {
    change({ [slot]: { ...frame, ...value } });
  }
  function chooseFor(targetSlot: Slot) {
    select(targetSlot);
    pick(
      "image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm",
      async ([f]) => {
        if (f.size > limit)
          throw Error(t("Размер файла до 16 МБ", "Max file size is 16 MB"));
        const url = URL.createObjectURL(f);
        urls.current.push(url);
        if (f.type.startsWith("video/")) {
          const v = document.createElement("video");
          v.src = url;
          v.preload = "metadata";
          await new Promise<void>((ok, fail) => {
            v.onloadedmetadata = () => ok();
            v.onerror = () =>
              fail(
                Error(t("Не удалось открыть видео", "Failed to open video")),
              );
          });
          if (!v.videoWidth || v.duration > 60)
            throw Error(
              t(
                "Загрузите видео до 60 секунд",
                "Video must be under 60 seconds",
              ),
            );
        } else {
          const img = document.createElement("img");
          img.src = url;
          await img.decode();
        }
        set((old) => ({ ...old, [targetSlot]: { file: f, url } }));
        change({
          [targetSlot]: {
            ...empty(),
            ID: "local:" + crypto.randomUUID() + "." + f.type.split("/")[1],
          },
        });
      },
    );
  }
  function removeFor(targetSlot: Slot) {
    change({ [targetSlot]: empty() });
    set((old) => ({ ...old, [targetSlot]: undefined }));
  }
  function drag(e: PointerEvent<HTMLDivElement>, k: Slot) {
    if (k !== slot) {
      select(k);
      return;
    }
    const el = e.currentTarget,
      media = el.querySelector<HTMLImageElement | HTMLVideoElement>(
        "img,video",
      );
    if (!media) return;
    const x = e.clientX,
      y = e.clientY;
    const ratio =
      media instanceof HTMLVideoElement
        ? media.videoWidth / media.videoHeight
        : media.naturalWidth / media.naturalHeight;
    const w = el.clientWidth,
      h = el.clientHeight;
    const dx = Math.max(w, h * ratio) * frame.Zoom - w,
      dy = Math.max(h, w / ratio) * frame.Zoom - h;
    const bound = (v: number) => Math.max(0, Math.min(100, v));
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) =>
      crop({
        X: dx > 0.1 ? bound(frame.X - ((ev.clientX - x) * 100) / dx) : frame.X,
        Y: dy > 0.1 ? bound(frame.Y - ((ev.clientY - y) * 100) / dy) : frame.Y,
      });
    el.onlostpointercapture = () => {
      el.onpointermove = null;
    };
  }
  async function save() {
    wait(true);
    try {
      const cleanHandle = handle.replace(/^@/, "").trim().toLowerCase();
      if (s.token && cleanHandle !== s.name) {
        if (handleState === "taken")
          throw Error(
            t("Этот @юзернейм уже занят", "This @username is already taken"),
          );
        if (handleState === "reserved")
          throw Error(
            t("Этот @юзернейм зарезервирован", "This @username is reserved"),
          );
        if (handleState === "invalid")
          throw Error(
            t(
              "Юзернейм: 3–30 символов (a-z, 0-9, ., _, -)",
              "Username: 3–30 chars (a-z, 0-9, ., _, -)",
            ),
          );
        await renameUser(cleanHandle);
      }
      const result = structuredClone(p);
      for (const key of Object.keys(selected) as Slot[]) {
        const item = selected[key];
        if (!item) continue;
        if (s.token) {
          const r = await fetch(endpoints.api + "/upload", {
            headers: { Authorization: "Bearer " + s.token },
            method: "POST",
            body: item.file,
          });
          if (!r.ok) throw Error(await r.text());
          result[key].ID = await r.json();
        } else await file(result[key].ID, item.file);
      }
      if (s.token) s.profile = await api("profile", result, "PUT");
      else setPref("guestProfile", result);
      draw();
      close();
      notice(t("Профиль сохранён", "Profile saved"));
    } catch (e) {
      notice(e);
    } finally {
      wait(false);
    }
  }
  function range(
    title: string,
    value: number,
    min: number,
    max: number,
    fn: (v: number) => void,
  ) {
    return (
      <label className="tune">
        {title}
        <input
          type="range"
          min={min}
          max={max}
          value={value}
          onChange={(e) => fn(+e.target.value)}
        />
        <output>{Math.round(value)}</output>
      </label>
    );
  }
  return (
    <div className="shade editBackdrop">
      <div
        role="dialog"
        aria-label={t("Профиль", "Profile")}
        className="editor"
      >
        <header>
          <h3>{t("Настройки профиля", "Profile settings")}</h3>
          <Icon label={t("Закрыть", "Close")} onClick={close}>
            <X />
          </Icon>
        </header>
        <div className="editLayout">
          <div>
            <Card
              p={p}
              name={handle.replace(/^@/, "").trim().toLowerCase() || s.name}
              selected={selected}
              slot={slot}
              drag={drag}
            />
            <div
              className="row"
              style={{ marginTop: 12, flexWrap: "wrap", gap: 8 }}
            >
              <button className="soft" onClick={() => chooseFor("Avatar")}>
                <Camera />
                {t("Аватар", "Avatar")}
              </button>
              {p.Avatar.ID && (
                <Icon
                  label={t("Убрать аватар", "Remove avatar")}
                  onClick={() => removeFor("Avatar")}
                >
                  <Trash2 />
                </Icon>
              )}
              <button className="soft" onClick={() => chooseFor("Header")}>
                <Image />
                {t("Баннер", "Banner")}
              </button>
              {p.Header.ID && (
                <Icon
                  label={t("Убрать баннер", "Remove banner")}
                  onClick={() => removeFor("Header")}
                >
                  <Trash2 />
                </Icon>
              )}
            </div>
            <details style={{ marginTop: 12 }}>
              <summary
                style={{
                  cursor: "pointer",
                  color: "var(--muted)",
                  fontSize: 13,
                }}
              >
                {t(
                  "Дополнительно (цвета и стиль карточки)",
                  "More (card colors & style)",
                )}
              </summary>
              <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
                <div className="split">
                  <label>
                    {t("Акцент", "Accent")}{" "}
                    <input
                      type="color"
                      value={p.Accent}
                      onChange={(e) => change({ Accent: e.target.value })}
                    />
                  </label>
                  <label>
                    {t("Фон", "Background")}{" "}
                    <input
                      type="color"
                      value={p.Background}
                      onChange={(e) => change({ Background: e.target.value })}
                    />
                  </label>
                </div>
                <div className="choices">
                  {[
                    t("Круг", "Circle"),
                    t("Скругление", "Rounded"),
                    t("Квадрат", "Square"),
                  ].map((a, i) => (
                    <button
                      key={a}
                      aria-pressed={p.Shape === i}
                      onClick={() => change({ Shape: i })}
                    >
                      {a}
                    </button>
                  ))}
                </div>
                {frame.ID &&
                  range(
                    t("Масштаб фото", "Photo zoom"),
                    frame.Zoom * 100,
                    100,
                    300,
                    (v) => crop({ Zoom: v / 100 }),
                  )}
              </div>
            </details>
          </div>
          <div className="personal">
            {s.token && (
              <label>
                {t("Юзернейм (@)", "Username (@)")}
                <input
                  value={handle}
                  maxLength={31}
                  placeholder="@username"
                  onChange={(e) => setHandle(e.target.value)}
                />
                {handleState !== "same" && (
                  <small
                    style={{
                      color:
                        handleState === "free"
                          ? "#7ee787"
                          : handleState === "checking"
                            ? "var(--muted)"
                            : "#ff7b72",
                    }}
                  >
                    {handleState === "checking"
                      ? t("Проверка…", "Checking…")
                      : handleState === "free"
                        ? t("Свободен ✓", "Available ✓")
                        : handleState === "taken"
                          ? t("Уже занят", "Already taken")
                          : handleState === "reserved"
                            ? t("Зарезервирован", "Reserved")
                            : t(
                                "3–30 символов: a-z, 0-9, ., _, -",
                                "3–30 chars: a-z, 0-9, ., _, -",
                              )}
                  </small>
                )}
              </label>
            )}
            <label>
              {t("Имя", "Display name")}
              <input
                value={p.Display}
                maxLength={40}
                placeholder={s.name}
                onChange={(e) => change({ Display: e.target.value })}
              />
            </label>
            <label>
              {t("Статус", "Status")}
              <input
                value={p.Status}
                maxLength={80}
                placeholder={t(
                  "Что сейчас слушаете?",
                  "What are you listening to?",
                )}
                onChange={(e) => change({ Status: e.target.value })}
              />
            </label>
            <label>
              {t("О себе", "Bio")}
              <textarea
                rows={2}
                maxLength={400}
                value={p.Bio}
                onChange={(e) => change({ Bio: e.target.value })}
              />
            </label>
            {s.token ? (
              <label>
                <input
                  type="checkbox"
                  checked={p.Visible}
                  onChange={(e) => change({ Visible: e.target.checked })}
                />{" "}
                {t("Показывать профиль другим", "Public profile")}
              </label>
            ) : (
              <small>
                {t(
                  "Гостевой профиль хранится на этом устройстве.",
                  "Guest profile is stored on this device.",
                )}
              </small>
            )}
            <button
              className="white wide"
              onClick={save}
              disabled={
                busy ||
                (s.token !== "" &&
                  handleState !== "same" &&
                  handleState !== "free")
              }
            >
              <Check />
              {busy ? t("Сохранение…", "Saving…") : t("Сохранить", "Save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { SiDiscord } from "react-icons/si";
import { FcGoogle } from "react-icons/fc";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
import { enter, invoke, native, notice, modal } from "./core";
import { t } from "./i18n";
import { host } from "./services";

async function auth(path: string, data: object) {
  const r = await fetch(host("oauth") + "/music/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(14000),
  });
  if (!r.ok)
    throw Error(
      r.headers.get("content-type")?.includes("text/plain")
        ? (await r.text()).slice(0, 160)
        : t("Сервис входа временно недоступен", "Sign-in service temporarily unavailable"),
    );
  return r.json();
}

function randomSlug() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.slice(0, 16) + "-" + hex.slice(16, 24);
}

export function SignInMethods() {
  const [step, set] = useState(false),
    [code, otp] = useState(""),
    [busy, wait] = useState(false),
    [providerName, setProviderName] = useState("sso"),
    [liveSlug, setLiveSlug] = useState(""),
    [secondsLeft, setSecondsLeft] = useState(600);
  const [discord, available] = useState<boolean>();

  useEffect(() => {
    const stop = new AbortController();
    fetch(host("oauth") + "/music/providers", { signal: stop.signal })
      .then((r) => r.json())
      .then((data) => available(data.discord))
      .catch(() => {});
    return () => stop.abort();
  }, []);

  const flow = useRef<{ id: string; proof: string; expires: number } | null>(null),
    pending = useRef(false);

  useEffect(() => {
    const listener = native?.event.listen(
      "login-return",
      ({ payload }: { payload: string }) => {
        try {
          const u = new URL(payload);
          if (
            u.protocol === "nodeshiftpw:" &&
            u.hostname === "login" &&
            u.searchParams.get("id") === flow.current?.id
          )
            void verify(u.searchParams.get("code") || "");
        } catch {
          /* ignore malformed deep link */
        }
      },
    );
    return () => {
      flow.current = null;
      listener?.then((off: () => void) => off());
    };
  }, []);

  // Automatic polling + 1-second dynamic slug & 10-minute expiration countdown
  useEffect(() => {
    if (!step) return;
    let active = true;

    const tickTimer = setInterval(() => {
      const cur = flow.current;
      if (!cur || !active) return;
      const rem = Math.max(0, Math.ceil((cur.expires - Date.now()) / 1000));
      setSecondsLeft(rem);
      setLiveSlug(randomSlug());
      if (rem <= 0) {
        cancel();
        notice(
          t(
            "Время одноразовой сессии входа истекло (10 минут)",
            "Single-use sign-in session expired (10 minutes)",
          ),
        );
      }
    }, 1000);

    const pollTimer = setInterval(async () => {
      const cur = flow.current;
      if (!cur || !active || pending.current) return;
      if (Date.now() >= cur.expires) return;
      pending.current = true;
      try {
        const account = await auth("finish", { id: cur.id, proof: cur.proof });
        if (!active || cur !== flow.current) return;
        if (!account?.waiting && account?.token) {
          flow.current = null;
          if (native) void invoke("focus_window").catch(() => {});
          await enter(account);
        }
      } catch {
        /* ignore transient or expired ticket while polling */
      } finally {
        pending.current = false;
      }
    }, 1200);

    return () => {
      active = false;
      clearInterval(tickTimer);
      clearInterval(pollTimer);
    };
  }, [step]);

  function cancel() {
    flow.current = null;
    set(false);
    wait(false);
    otp("");
  }

  async function start(provider: string) {
    wait(true);
    setProviderName(provider);
    try {
      const ticket = await auth("start", { provider });
      const expires = Number(ticket.expires) || Date.now() + 600_000;
      flow.current = { id: ticket.id, proof: ticket.proof, expires };
      setLiveSlug(ticket.slug || randomSlug());
      setSecondsLeft(Math.max(1, Math.ceil((expires - Date.now()) / 1000)));
      if (native) {
        await invoke("register_login").catch(() => {});
        await invoke("external", { link: ticket.url });
      } else window.open(ticket.url, "_blank", "noopener");
      set(true);
    } catch (e) {
      cancel();
      notice(e);
    } finally {
      wait(false);
    }
  }

  async function verify(value: string) {
    const request = flow.current;
    if (!request || pending.current || (value && !/^\d{8}$/.test(value))) return;
    pending.current = true;
    wait(true);
    try {
      const account = await auth("finish", {
        id: request.id,
        proof: request.proof,
        code: value,
      });
      if (request !== flow.current) return;
      if (account.waiting)
        return notice(
          t("Сначала завершите вход в браузере", "Finish signing in via your browser first"),
        );
      flow.current = null;
      if (native) void invoke("focus_window").catch(() => {});
      await enter(account);
    } catch (e) {
      notice(e);
    } finally {
      pending.current = false;
      wait(false);
    }
  }

  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <form
      className="onlineAuth"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) step ? void verify(code) : void start("sso");
      }}
    >
      <h2>
        {step ? (
          t("Ожидание входа…", "Waiting for sign-in…")
        ) : (
          <>
            {t("Музыка", "Music")}
            <br />
            {t("в твоём", "in your")} <em>{t("ритме", "rhythm")}</em>
          </>
        )}
      </h2>
      {step ? (
        <>
          <p>
            {t(
              "Подтвердите вход в открывшемся браузере — плеер примет сессию автоматически.",
              "Confirm sign-in in your browser — the player will sign in automatically.",
            )}
          </p>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 14px",
              borderRadius: 12,
              background: "var(--soft)",
              fontFamily: "ui-monospace, Consolas, monospace",
              fontSize: 12,
              color: "var(--muted)",
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <LoaderCircle className="loading" size={15} />/{liveSlug}/
            </span>
            <b>
              {mm}:{ss}
            </b>
          </div>
          <button
            type="button"
            className="soft"
            disabled={busy}
            onClick={() => void start(providerName)}
          >
            {t("Создать новую ссылку", "Generate new link")} <ArrowUpRight />
          </button>
          <details style={{ fontSize: 13, color: "var(--muted)" }}>
            <summary style={{ cursor: "pointer" }}>
              {t("Ввести резервный код вручную", "Enter backup code manually")}
            </summary>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              <label>
                <input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  placeholder={t("8 цифр", "8 digits")}
                  maxLength={8}
                  value={code}
                  onChange={(e) => otp(e.target.value.replace(/\D/g, ""))}
                />
              </label>
              <button
                className="white submit"
                disabled={busy || code.length !== 8}
              >
                {t("Подтвердить", "Confirm")}
              </button>
            </div>
          </details>
          <button type="button" className="back" onClick={cancel}>
            {t("Отмена", "Cancel")}
          </button>
        </>
      ) : (
        <>
          <p>
            {t(
              "Войдите, чтобы слушать свои подборки и открывать медиатеку на других устройствах.",
              "Sign in to sync your mixes and open your library across devices.",
            )}
          </p>
          <button className="white submit" disabled={busy}>
            {t("Войти через NodeShift", "Sign in with NodeShift")}{" "}
            {busy ? <LoaderCircle className="loading" /> : <ArrowUpRight />}
          </button>
          <small>
            {t("Почта,", "Email,")} <FcGoogle /> Google{" "}
            {t("и регистрация на", "& sign up at")} <b>sso.nodeshift.space</b>
          </small>
          <button
            type="button"
            className="soft discordLogin"
            disabled={busy || discord === false}
            onClick={() => void start("discord")}
          >
            <SiDiscord color="#8690ff" />
            {discord === false
              ? t("Discord пока недоступен", "Discord unavailable")
              : t("Войти через Discord", "Sign in with Discord")}
          </button>
          <button className="guest" type="button" onClick={() => void enter()}>
            {t("Продолжить как гость", "Continue as guest")}
          </button>
          <div className="policies">
            <button
              type="button"
              onClick={() => modal("Условия использования")}
            >
              {t("Условия", "Terms")}
            </button>
            <button type="button" onClick={() => modal("Конфиденциальность")}>
              {t("Конфиденциальность", "Privacy")}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

export function Signal() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext("2d")!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = -100,
      frame = 0;
    function paint(ms: number) {
      if (!reduce) frame = requestAnimationFrame(paint);
      if (ms - last < 42 || document.hidden) return;
      last = ms;
      const tm = ms * 0.0006;
      ctx.clearRect(0, 0, 1200, 1200);
      for (let row = 0; row < 85; row++) {
        const y = row * 10 + 180;
        for (let col = 0; col < 104; col++) {
          const x = col * 10 + 85;
          const u = (x - 600) / 24 + 20,
            v = (y - 600) / 24 + 20;
          const stripe =
            (u >= 5 &&
              u <= 11 &&
              v > 12 - (u - 5) * 0.8 &&
              v < 33 - (u - 5) * 0.8) ||
            (u > 13 && u < 27 && v > u - 6 && v < u + 6) ||
            (u >= 29 &&
              u < 35 &&
              v > 11 - (u - 29) * 0.8 &&
              v < 33 - (u - 29) * 0.9);
          const pin =
            Math.hypot(u - 17, Math.max(0, Math.abs(v - 30.5) - 2.5)) < 1.6 ||
            Math.hypot(u - 22, Math.max(0, Math.abs(v - 9.5) - 2.5)) < 1.6;
          const pulse = Math.pow(
            (1 + Math.cos(x * 0.008 - y * 0.005 - tm * 1.6)) / 2,
            4,
          );
          const dy =
            Math.sin(x * 0.009 + y * 0.004 + tm) * 19 +
            Math.cos(x * 0.004 - tm) * 11;
          const halo = Math.max(
            0,
            1 - ((x - 600) / 510) ** 2 - ((y - 600) / 425) ** 2,
          );
          if (!stripe && !pin && halo <= 0) continue;
          ctx.globalAlpha = pin
            ? 1
            : stripe
              ? 0.68 + pulse * 0.32
              : halo * (0.22 + 0.42 * pulse);
          ctx.fillStyle =
            pin || (stripe && pulse > 0.7)
              ? "#c3ff80"
              : stripe
                ? "#edf1e9"
                : "#8c9680";
          ctx.beginPath();
          ctx.arc(
            x + Math.sin(y * 0.007 + tm) * 9,
            y + dy,
            stripe || pin ? 3.15 + pulse * 1.62 : 1.55,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    }
    paint(0);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <canvas
      aria-hidden
      className="signal"
      ref={ref}
      width={1200}
      height={1200}
    />
  );
}

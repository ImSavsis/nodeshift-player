import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { readFile, mkdtemp, mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = path.resolve("test-results");
await mkdir(dir, { recursive: true });
const data = await mkdtemp(dir + "/native-");
const client = spawn("release/nodeshift.pw.exe", [], {
  windowsHide: true,
  env: {
    ...process.env,

    WEBVIEW2_USER_DATA_FOLDER: data,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=0 --mute-audio" +
      (process.env.NS_TEST_PAC
        ? " --proxy-pac-url=" + process.env.NS_TEST_PAC
        : ""),
  },
});
let browser, page;
try {
  let port;
  for (let i = 0; i < 80; i++) {
    if (client.exitCode !== null)
      throw Error("Desktop exit " + client.exitCode);
    port = await readFile(
      path.join(data, "EBWebView", "DevToolsActivePort"),
      "utf8",
    )
      .then((v) => v.split("\n")[0])
      .catch(() => null);
    if (port) break;
    await wait(200);
  }
  if (!port) throw Error("WebView2 test endpoint missing");
  browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
  const ctx = browser.contexts()[0];
  page = ctx.pages()[0] || (await ctx.waitForEvent("page", { timeout: 5000 }));
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e);
    console.log(String(e));
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 200));
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await page.waitForSelector(".guest");
  await page.waitForSelector(".onlineAuth");
  const providers = await page.evaluate(
    async () =>
      await (await fetch("https://oauth.nodeshift.pw/music/providers")).json(),
  );
  assert.equal(providers.sso, true);
  assert.ok(providers.discord);
  await page.waitForSelector(".discordLogin:enabled");
  assert.equal(await page.title(), "nodeshift.pw");
  const discordReady = await page.evaluate(async () => {
    const r = await fetch("https://oauth.nodeshift.pw/music/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "discord" }),
    });
    return (await r.json()).url;
  });
  const dest = await ctx.request.get(discordReady, { maxRedirects: 0 });
  assert.equal(dest.status(), 302);
  const target = new URL(dest.headers().location);
  assert.equal(target.origin, "https://discord.com");
  assert.equal(target.searchParams.get("code_challenge_method"), "S256");
  assert.equal(
    target.searchParams.get("redirect_uri"),
    "https://oauth.nodeshift.pw/music/discord/callback",
  );
  assert.ok(
    !target.searchParams.has("code_verifier") &&
      !target.searchParams.has("client_secret"),
  );
  console.log("Discord redirect OK");
  await wait(150);
  await page.screenshot({ path: dir + "/new-login.png" });
  const ticket = await page.evaluate(async () => {
    const r = await fetch("https://oauth.nodeshift.pw/music/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "sso" }),
    });
    if (!r.ok) throw Error("SSO unavailable");
    return (await r.json()).url;
  });
  const login = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const tab = await login.newPage();
    await tab.goto(ticket, { waitUntil: "domcontentloaded", timeout: 18000 });
    assert.equal(new URL(tab.url()).origin, "https://sso.nodeshift.space");
    const ready = await tab.evaluate(
      () =>
        sessionStorage.getItem("post_login_via") === "token" &&
        sessionStorage
          .getItem("post_login_redirect")
          ?.startsWith("https://oauth.nodeshift.pw/music/sso/callback?state="),
    );
    assert.ok(ready);
    console.log("SSO redirect OK");
  } finally {
    await login.close();
  }
  await click("Продолжить как гость");
  await click("Пропустить");
  await page.waitForSelector(".hero");
  await page.screenshot({ path: dir + "/new-home.png" });
  await page.evaluate(() => {
    const real = HTMLMediaElement.prototype.play;
    document.addEventListener(
      "click",
      () => (window.pressed = performance.now()),
      true,
    );
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) {
        const at = window.pressed;
        this.addEventListener(
          "playing",
          () => {
            window.measured = {
              ms: Math.round(performance.now() - at),
              duration: this.duration,
            };
          },
          { once: true },
        );
      }
      return real.apply(this, arguments);
    };
  });
  async function measure(label, action) {
    await page.evaluate(() => (window.measured = null));
    await action();
    await page.waitForFunction(() => window.measured, null, { timeout: 17000 });
    const data = await page.evaluate(() => window.measured);
    console.log(label, JSON.stringify(data));
    return data;
  }
  await click("Поиск");
  await click("Deezer");
  await page.locator(".query input").fill("Daft Punk");
  await page.waitForSelector(".results .trackTitle", { timeout: 19000 });
  assert.ok(
    (await page.locator(".results .track").first().innerText()).includes(
      "Deezer",
    ),
  );
  const trackName = await page
    .locator(".results .trackTitle strong")
    .first()
    .innerText();
  async function checkViewCount(count) {
    for (let i = 0; i < 60; i++) {
      const n = await page.evaluate(
        async () =>
          (await window.__TAURI__.webview.getAllWebviews()).filter(
            (v) => v.label === "music-player",
          ).length,
      );
      if (n === count) return;
      await wait(150);
    }
    throw Error("Unexpected number of music WebViews");
  }
  await page.locator(".results .trackTitle").first().click();
  await page.waitForSelector(".player .deck");
  assert.equal(await page.locator(".deckInfo h2").innerText(), trackName);
  await checkViewCount(1);
  if (process.env.NS_VERIFY_MUSIC === "1") {
    await page.waitForFunction(
      () =>
        document.querySelector(".playHint")?.textContent?.includes("Войдите"),
      null,
      { timeout: 21000 },
    );
    assert.equal(await page.locator('.player [aria-label="Пауза"]').count(), 0);
    console.log("Deezer sign-in prompt OK");
  }
  const nextTitle = await page
    .locator(".queue .trackTitle strong")
    .first()
    .innerText();
  await click("Следующий");
  await page.waitForFunction(
    (v) => document.querySelector(".deckInfo h2")?.innerText === v,
    nextTitle,
  );
  await click("Предыдущий");
  await page.waitForFunction(
    (v) => document.querySelector(".deckInfo h2")?.innerText === v,
    trackName,
  );
  console.log("Deezer queue OK");
  await click("Главная");
  await page.waitForSelector(".mini .trackTitle");
  await click("Следующий");
  await page.waitForFunction(
    (v) =>
      document.querySelector(".mini .trackTitle strong, .deckInfo h2")
        ?.innerText === v,
    nextTitle,
  );
  assert.ok(
    await page.locator(".hero").isVisible(),
    "Switching tracks should keep Home visible",
  );
  await click("Предыдущий");
  await page.waitForFunction(
    (v) => document.querySelector(".mini .trackTitle strong")?.innerText === v,
    trackName,
  );
  console.log("Mini player queue OK");
  await click("Плеер");
  await page.waitForSelector(".player .deck");
  await click("Открыть Deezer");
  await page.waitForSelector(".stationPanel");
  await click("К плееру");
  await page.waitForSelector(".player .deck");
  await click("Закрыть Deezer");
  await checkViewCount(0);
  console.log("Embedded Deezer lifecycle OK");
  await click("Поиск");
  await click("Deezer");
  await page.locator(".query input").fill("Daft Punk");
  await page
    .getByRole("button", { name: "Открыть в окне Deezer" })
    .first()
    .click();
  await page.waitForSelector(".stationPanel");
  await click("Закрыть Deezer");
  await click("Поиск");
  await click("SoundCloud");
  await page.locator(".query input").fill("https://soundcloud.com/you/likes");
  await page.locator(".query input").press("Enter");
  await page.waitForSelector(".stationPanel");
  await checkViewCount(1);
  await click("Закрыть SoundCloud");
  await checkViewCount(0);
  console.log("SoundCloud panel OK");
  await click("Поиск");
  await click("SoundCloud");
  await page
    .locator(".query input")
    .fill("https://soundcloud.com/forss/flickermood");
  await page.locator(".query input").press("Enter");
  await page.waitForSelector(".player .deck");
  await checkViewCount(1);
  if (process.env.NS_VERIFY_MUSIC === "1") {
    await page.waitForFunction(
      () => Number(document.querySelector(".seek")?.value) > 0.5,
      null,
      { timeout: 35000 },
    );
    const bar = page.locator(".seek");
    assert.ok(Number(await bar.getAttribute("max")) > 200);
    await bar.evaluate((el) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(el, "47");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () => Number(document.querySelector(".seek")?.value) > 48.4,
      null,
      { timeout: 16000 },
    );
    console.log(
      "SoundCloud progress",
      await bar.inputValue(),
      await bar.getAttribute("max"),
    );
    await click("Пауза");
    await page.waitForSelector('.player [aria-label="Играть"]');
    await page.screenshot({ path: dir + "/sc-play.png" });
    await click("Играть");
    await page.waitForSelector('.player [aria-label="Пауза"]');
  }
  await click("Закрыть SoundCloud");
  await checkViewCount(0);
  console.log("SoundCloud player OK");
  await click("Поиск");
  await page.locator(".query input").clear();
  await click("Wikimedia Commons");
  await page.locator(".query input").fill("Beethoven");
  await page.waitForSelector(".results .trackTitle", { timeout: 19000 });
  const first = () => page.locator(".results .trackTitle").first().click();
  const initial = await measure("network", first);
  assert.ok(initial.duration > 0 && Number.isFinite(initial.duration));
  await click("Плеер");
  await page.locator(".seek").evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(el, "7");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForFunction(
    () => Number(document.querySelector(".seek").value) > 7.1,
  );
  await page.screenshot({ path: dir + "/new-player.png" });
  await click("Главная");
  await wait(2400);
  await measure("next", () => click("Следующий"));
  await measure("replay", () => click("Предыдущий"));
  await click("Пауза");
  await click("Поиск");
  await click("Wikimedia Commons");
  await page.locator(".query input").fill("Beethoven");
  await page.waitForSelector(".results .trackTitle", { timeout: 19000 });
  await page.screenshot({ path: dir + "/commons.png" });
  const recording = await measure("full", first);
  assert.ok(recording.duration > 30);
  await click("Пауза");
  assert.equal(errors.length, 0);
  console.log("online OK");
} finally {
  if (page && !page.isClosed()) {
    console.log(
      (
        await page
          .locator("body")
          .innerText({ timeout: 1000 })
          .catch(() => "")
      ).slice(-300),
    );
    await page.screenshot({ path: dir + "/native-last.png" }).catch(() => {});
    await page
      .evaluate(() => window.__TAURI__.window.getCurrentWindow().close())
      .catch(() => {});
  }
  await browser?.close();
  await wait(800);
  if (client.exitCode === null) client.kill();
}

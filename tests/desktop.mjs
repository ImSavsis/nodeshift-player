import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { readFile, mkdtemp, mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = path.resolve("test-results");
await mkdir(dir, { recursive: true });
const data = await mkdtemp(dir + "/native-");
const client = spawn("src-tauri/target/release/nodeshift.exe", [], {
  windowsHide: true,
  env: {
    ...process.env,
    NODESHIFT_DATA: data,
    WEBVIEW2_USER_DATA_FOLDER: data,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=0 --mute-audio",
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
  console.log("native UI", page.url());
  await click("Создать");
  await page.locator("[name=Login]").fill("user");
  await page.locator("[name=Password]").fill("demo-pass");
  await click("Создать");
  await page.waitForSelector(".dialog code");
  await click("Готово");
  await click("CUPSIZE");
  await click("Продолжить · 1");
  await page.waitForSelector(".hero");
  assert.equal(await page.locator("main").evaluate((el) => el.scrollTop), 0);
  await page.screenshot({ path: dir + "/native.png" });
  console.log("registration OK");
  await click("Поиск");
  await click("Wikimedia Commons");
  await page.locator(".query input").fill("Beethoven");
  await page.locator(".results .trackTitle").first().click({ timeout: 18000 });
  await page.waitForSelector('.mini [aria-label="Пауза"]', { timeout: 15000 });
  await click("Любимые");
  await click("Пауза");
  await click("Плеер");
  await page.waitForSelector(".deck");
  await click("Главная");
  console.log("catalog OK");
  await click("Настройки");
  await click("Оверлей");
  const popup = ctx.waitForEvent("page", { timeout: 6500 });
  await click("Остров");
  const overlay = await popup;
  await overlay.waitForSelector(".floating strong", { timeout: 6000 });
  await wait(400);
  console.log("overlay", await overlay.locator(".floating strong").innerText());
  await overlay.getByRole("button", { name: "Закрыть" }).click();
  await click("Медиатека");
  await page.locator(".tile").first().click();
  assert.ok(await page.locator(".track strong").count());
  assert.equal(errors.length, 0);
  console.log("desktop OK");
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

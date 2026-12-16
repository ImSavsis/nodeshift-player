import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { createServer } from "vite";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const out = path.resolve("test-results");
await mkdir(out, { recursive: true });
const data = await mkdtemp(out + "/api-");
const options = {
  windowsHide: true,
  env: { ...process.env, NODESHIFT_DATA: data },
  stdio: "inherit",
};
const root = "src-tauri/target/release/";
const api = spawn(root + "nodeshift-server.exe", [], options);
const catalog = spawn(root + "nodeshift.exe", ["--catalog"], options);
let browser, server, page;
try {
  server = await createServer({
    server: { port: 5173, host: "127.0.0.1", strictPort: true },
  });
  await server.listen();
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--mute-audio"],
  });
  page = await browser.newPage({
    viewport: { width: 1843, height: 1002 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e);
    console.log(String(e));
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 200));
  });
  page.setDefaultTimeout(7500);
  const click = (label) =>
    page.getByRole("button", { name: label, exact: true }).first().click();
  const shot = async (n) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: out + "/" + n + ".png",
      animations: "disabled",
    });
  };
  const expect = (selector) => page.locator(selector).first().waitFor();
  await page.goto("http://127.0.0.1:5173/", { waitUntil: "domcontentloaded",timeout:30000 });
  await expect(".guest");
  await shot("login");
  await click("Создать");
  await page.locator("[name=Login]").fill("demo");
  await page.locator("[name=Password]").fill("testpassword");
  await click("Создать");
  await expect(".dialog code");
  await click("Готово");
  assert.ok(
    await page.locator(".onboard").evaluate((el) => el.clientWidth > 1500),
  );
  await shot("artists");
  await click("CUPSIZE");
  await click("Lil Peep");
  await click("Продолжить · 2");
  await expect(".hero");
  await shot("home");
  await click("Медиатека");
  await shot("library");
  await click("Создать плейлист");
  await page.locator(".dialog input").fill("Избранное");
  await click("Сохранить");
  const file = Buffer.alloc(44100 * 2 * 12 + 44);
  file.write("RIFF");
  file.writeUInt32LE(file.length - 8, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(44100, 24);
  file.writeUInt32LE(88200, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(file.length - 44, 40);
  const select = page.waitForEvent("filechooser");
  await click("Добавить файлы");
  await (
    await select
  ).setFiles([
    {
      name: "Test - Мелодия.wav",
      mimeType: "audio/wav",
      buffer: file,
    },
    {
      name: "Test - Мелодия.lrc",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "[00:00.00]<00:00.00>Один <00:01.00>два\n[00:04.25]Вторая строка",
      ),
    },
    {
      name: "Test - Мелодия.gif",
      mimeType: "image/gif",
      buffer: Buffer.from(
        "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
        "base64",
      ),
    },
  ]);
  await expect(".track");
  await click("Любимые");
  await click("В плейлист");
  await click("Избранное");
  await page.locator(".trackTitle").first().click();
  await expect(".mini");
  await click("Плеер");
  await expect(".deck");
  await click("Пауза");
  await page.waitForTimeout(120);
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /interrupted by a call/,
  );
  await shot("player");
  await click("Текст");
  await expect(".lines button");
  await page.locator(".lines button").nth(1).click();
  await page.waitForFunction(
    () => Number(document.querySelector(".seek").value) >= 4,
  );
  assert.equal(await page.locator(".lines .sung").innerText(), "Вторая строка");
  assert.equal(await page.locator(".motionCover").count(), 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await click("Текст");
  await expect("img.motionCover");
  await page.emulateMedia({ reducedMotion: "reduce" });
  console.log("Lyrics and cover OK");
  await click("Настройки");
  for (const name of [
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
  ]) {
    await page.locator("aside").getByText(name, { exact: true }).click();
    assert.equal(await page.locator("h3").innerText(), name);
    if (["Плеер", "Вид", "Прокси", "Хранилище"].includes(name))
      await shot(name);
  }
  await click("Профиль");
  await expect(".community");
  await click("Изменить профиль");
  await page.locator(".personal input").nth(1).fill("Тестовый профиль");
  await page.locator(".personal input").first().fill("@demo_name");
  const banner = page.waitForEvent("filechooser");
  await click("Баннер");
  await (await banner).setFiles(path.resolve("public/art/r5.png"));
  await page.locator(".editor summary").click();
  await expect(".editor .tune input");
  await page.locator(".editor .tune input").first().press("ArrowRight");

  await shot("editing");
  await page.locator(".editor .white").click();
  await page.locator(".editor").waitFor({ state: "hidden" });
  await expect(".identity .Header img");
  await page.locator(".identity .Header img").evaluate((img) => img.decode());
  assert.equal(
    await page.locator(".identity h2").innerText(),
    "Тестовый профиль",
  );
  await shot("profile");
  await click("Поиск");
  await page.locator(".query input").fill("https://open.spotify.com/track/1");
  await page.waitForSelector(".results button");
  await page.route("https://open.spotify.com/**", (r) =>
    r.fulfill({ body: "<html></html>", contentType: "text/html" }),
  );
  await page.locator(".results button").first().click();
  assert.equal(
    await page.locator("iframe").getAttribute("src"),
    "https://open.spotify.com/embed/track/1",
  );
  await click("Закрыть виджет");
  await click("Поиск");
  await click("Закрыть поиск");
  await click("Настройки");
  await page.locator("aside").getByText("Общее", { exact: true }).click();
  const selectSource = (name) =>
    page.locator('.sourceChoices [title="' + name + '"]').click();
  await selectSource("Deezer");
  await shot("platforms");
  const calls = [];
  await page.route("**/dev/search?*", (r) => {
    const params = new URL(r.request().url()).searchParams;
    const key = params.get("src");
    calls.push(key);
    return r.fulfill({
      json: [
        { ID: key + ":1", Title: "Мелодия", Artist: "Test", Album: "" },
        { ID: "yt:wrong", Title: "Wrong service", Artist: "Test", Album: "" },
        { ID: key + ":2", Title: "Track two", Artist: "Test", Album: "" },
      ],
    });
  });
  const playback = [];
  page.on("request", (r) => {
    if (/preview|dzcdn|stream.*dz/i.test(r.url())) playback.push(r.url());
  });
  await click("Поиск");
  await page.locator(".query input").fill("Test");
  await expect(".results .trackTitle");
  assert.deepEqual(calls, ["dz"]);
  assert.equal(await page.locator(".sources button").count(), 1);
  assert.equal(await page.locator(".results .track").count(), 2);
  assert.ok(
    (await page.locator(".results").innerText()).includes("Из медиатеки"),
  );
  await shot("search");
  await page.locator(".results .trackTitle").first().click();
  await expect('.mini [aria-label="Пауза"]');
  assert.deepEqual(playback, []);
  await click("Пауза");
  await selectSource("Яндекс Музыка");
  await click("Главная");
  await page.locator(".home .rail").last().locator("button").first().click();
  await expect(".results .trackTitle");
  assert.deepEqual(calls, ["dz", "ym"]);
  await page.locator(".query input").fill("https://www.deezer.com/track/1");
  await expect(".results p");
  assert.equal(await page.locator(".results button").count(), 0);
  await click("Закрыть поиск");
  await click("Настройки");
  await selectSource("Все источники");
  await click("Поиск");
  await page.locator(".query input").fill("Test");
  await page.waitForFunction(
    () => document.querySelectorAll(".results .track").length >= 10,
  );
  for (const key of ["am", "dz", "ym", "sc", "sp", "ytm", "yt", "ia"])
    assert.ok(calls.includes(key), key);
  await click("Закрыть поиск");
  console.log("Strict sources, aggregated search and local Deezer match OK");
  await click("Главная");
  await page.locator(".hero .white").click();
  await page.waitForSelector('.mini [aria-label="Пауза"]', { timeout: 19000 });
  await click("Пауза");
  await click("Главная");
  await page.setViewportSize({ width: 1280, height: 720 });
  await shot("laptop");
  await click("Настройки");
  await click("Вид");
  await shot("laptopSettings");
  await click("Светлая");
  await click("Тёмная");
  await click("Мини плеер");
  await click("Гибрид");
  await click("Кастом");
  await click("Сохранить");
  await click("Применить");
  await click("Выйти");
  await page.locator(".dialog .white").click();
  await expect(".guest");
  await page.locator("[name=Login]").fill("demo_name");
  await page.locator("[name=Password]").fill("testpassword");
  await click("Войти");
  await expect(".hero");
  await click("Профиль");
  await expect(".identity .Header img");
  await page.locator(".identity .Header img").evaluate((img) => img.decode());
  assert.equal(
    await page.locator(".identity h2").innerText(),
    "Тестовый профиль",
  );
  await click("Медиатека");
  await page.locator(".tile").filter({ hasText: "Избранное" }).click();
  await expect(".track");
  assert.equal(await page.locator(".track strong").innerText(), "Мелодия");
  assert.equal(errors.length, 0);
  console.log("UI OK");
} catch (e) {
  await page?.screenshot({ path: out + "/error.png" });
  throw e;
} finally {
  await browser?.close();
  await server?.close();
  api.kill();
  catalog.kill();
}

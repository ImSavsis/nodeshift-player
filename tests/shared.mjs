import { pbkdf2Sync } from "node:crypto";
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "vite";
import { readFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const out = path.resolve("test-results");
await mkdir(out, { recursive: true });
const data = await mkdtemp(out + "/api-");
await writeFile(
  path.join(data, "store.json"),
  JSON.stringify({
    Users: {
      owner: {
        Name: "owner",
        StorageID: "test-owner",
        Salt: "local",
        Hash: pbkdf2Sync(
          "testpassword",
          "local",
          600000,
          32,
          "sha256",
        ).toString("hex"),
        Library: { Artists: ["Test"] },
      },
    },
  }),
);
const options = {
  windowsHide: true,
  env: {
    ...process.env,
    NODESHIFT_DATA: data,
    NODESHIFT_SHARED_OWNER: "test-owner",
  },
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
  await page.goto("http://127.0.0.1:5173/", {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await expect(".guest");

  await page.locator("[name=Login]").fill("owner");
  await page.locator("[name=Password]").fill("testpassword");
  await click("Войти");
  await expect(".hero");
  await click("Медиатека");
  await click("Общий каталог");
  await expect(".sharedLibrary .white");
  function recording(seconds) {
    const file = Buffer.alloc(44100 * 2 * seconds + 44);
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

    for (let i = 0; i < 44100 * seconds; i++)
      file.writeInt16LE(
        Math.round(1000 * Math.sin((i / 44100) * 440 * 2 * Math.PI)),
        44 + i * 2,
      );
    return {
      name: "Test - Запись " + seconds + ".wav",
      mimeType: "audio/wav",
      buffer: file,
    };
  }
  const chooser = page.waitForEvent("filechooser");
  await click("Загрузить треки");
  const sample = path.join(data, "Test - Запись 71.flac");
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=71",
      "-ar",
      "48000",
      "-sample_fmt",
      "s32",
      "-c:a",
      "flac",
      sample,
    ],
    { windowsHide: true },
  );
  const flac = await readFile(sample);
  await (
    await chooser
  ).setFiles([
    recording(66),
    { name: path.basename(sample), mimeType: "audio/flac", buffer: flac },
  ]);
  await page.waitForFunction(
    () => document.querySelectorAll(".sharedLibrary .track").length === 2,
    null,
    { timeout: 35000 },
  );
  assert.ok(
    (await page.locator(".sharedLibrary").innerText()).includes("FLAC"),
  );
  assert.ok((await page.locator(".sharedLibrary").innerText()).includes("MP3"));
  await click("Только FLAC");
  assert.equal(await page.locator(".sharedLibrary .track").count(), 1);
  await click("Только FLAC");
  await shot("shared");
  await page.evaluate(async () => {
    window.player = await import("/src/core.ts");
  });
  await click("Слушать всё");
  await page.waitForFunction(() => {
    const { audio, state } = window.player;
    return (
      state.current?.Format === "FLAC" &&
      !audio.paused &&
      audio.currentTime > 0.15 &&
      Number.isFinite(audio.duration) &&
      audio.duration > 70 &&
      audio.seekable.length > 0
    );
  });
  const result = await page.evaluate(() => {
    const { state: s, audio: a } = window.player;
    a.currentTime = 47;
    return [
      s.current.Format,
      s.current.SampleRate,
      s.current.Bits,
      Math.round(a.duration),
    ];
  });
  assert.deepEqual(result, ["FLAC", 48000, 24, 71]);
  console.log("Format verified", result);
  await page.waitForFunction(
    () =>
      window.player.audio.currentTime > 48 &&
      window.player.audio.currentTime < 55,
  );
  await page.evaluate(() => window.player.skip());
  await page.waitForFunction(() => {
    const { audio, state } = window.player;
    return (
      state.current.Format === "MP3" &&
      audio.src.startsWith("blob:") &&
      !audio.paused &&
      audio.duration > 65 &&
      audio.currentTime > 0.1
    );
  });
  const last = page.locator(".sharedLibrary .track").last();
  const saveButton = last.getByRole("button", { name: "Сохранить трек" });
  if (await saveButton.count()) await saveButton.click();
  await last.getByRole("button", { name: "На устройстве" }).waitFor();
  assert.ok(
    await page.evaluate(async () => {
      const { state: s } = await import("/src/core.ts");
      return (
        s.cached[s.current.ID] > 1000000 &&
        !JSON.stringify([localStorage, s.current, s.queue]).includes("ticket=")
      );
    }),
  );
  page.once("dialog", (dialog) => dialog.accept());
  await last.getByRole("button", { name: "Убрать" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll(".sharedLibrary .track").length === 1,
  );
  assert.equal(errors.length, 0);
  console.log("Shared upload, seek, preload, cache and removal OK");
} catch (e) {
  await page?.screenshot({ path: out + "/shared-error.png" });
  throw e;
} finally {
  await browser?.close();
  await server?.close();
  api.kill();
  catalog.kill();
}

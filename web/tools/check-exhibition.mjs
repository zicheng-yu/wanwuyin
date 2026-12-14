// Run after npm run build. Exercises the static site; all external requests are
// intercepted. No API key or paid generation is used by this check.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const output = fileURLToPath(new URL("../../output/playwright/", import.meta.url));
mkdirSync(output, { recursive: true });
const executablePath = process.env.CHROME_PATH ?? (process.platform === "win32"
  ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : "/usr/bin/google-chrome");
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const base = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1366, height: 645 } });
const errors = [];
const shot = name => page.screenshot({ path: output + name + ".jpg", quality: 88 });
const goto = path => page.goto(base + "/" + path);
const ready = () => page.waitForFunction(() => !document.getElementById("flip")?.disabled && document.documentElement.dataset.makerReady);
const inFrame = async selector => {
  const box = await page.locator(selector).boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(box && box.x >= -1 && box.y >= -1 && box.y + box.height <= height + 1 && box.x + box.width <= width + 1,
    selector + " is outside " + width + "×" + height + " " + JSON.stringify(box));
};
page.on("pageerror", e => errors.push(e.message));
page.on("dialog", dialog => dialog.accept());

const secret = "test-visitor-not-a-real-key";
const host = "https://api.aholo.cn";
const glb = readFileSync(new URL("../public/objects/elephant/model.glb", import.meta.url));
let createCount = 0, uploaded = false, release = false, loseResponse = false, blockDownload = false;
const leaks = [];
page.on("request", request => {
  if (request.url().includes(secret) || request.postData()?.includes(secret) ||
      (!request.url().startsWith(host + "/") && request.headers().authorization)) leaks.push("credential leak");
  if (request.url().startsWith(base + "/api/")) leaks.push("static page used server");
});
await page.route("https://**/*", async route => {
  const req = route.request(), url = new URL(req.url());
  const json = d => route.fulfill({ json: { c: "0", d } });
  if (url.origin === host) {
    assert.equal(req.headers().authorization, secret);
    if (url.pathname === "/asset/v1/token") return json({ globalDomain: "https://upload.example", ousToken: "file-only", blockSize: 1024 });
    if (url.pathname.endsWith("/task/create")) {
      const body = req.postDataJSON();
      assert.equal(body.version, "G1-Turbo");
      assert.deepEqual(body.outputFormat, ["glb"]);
      if (url.pathname.includes("img-to-3d")) assert.equal(body.img, "https://files.example/photo.png");
      else assert.ok(body.prompt.includes("长颈鹿"));
      createCount++;
      if (loseResponse) return route.abort();
      return json(100 + createCount);
    }
    if (url.pathname.endsWith("/task/get")) {
      assert.equal(url.searchParams.get("taskid"), String(100 + createCount));
      return json(release ? { status: 3, outputs: [{content: "NOT_REQUESTED"}, {content: "https://files.example/model.glb?expires=soon"}] }
        : {status: 1});
    }
  }
  if (url.hostname === "upload.example") {
    assert.equal(req.headers()["ous-token-v2"], "file-only");
    if (url.pathname.endsWith("/single/upload")) {
      assert.ok(req.postDataBuffer().includes(Buffer.from("md5")));
      uploaded = true; return json({});
    }
    return json({ status: 5, url: "https://files.example/photo.png" });
  }
  if (url.hostname === "files.example") return blockDownload ? route.abort() : route.fulfill({ body: glb, contentType: "model/gltf-binary" });
  errors.push("unexpected network request " + url.hostname);
  return route.abort();
});

const enterKey = async () => {
  await page.click("#open-key");
  assert.equal(await page.getAttribute("#lux3d-key", "type"), "password");
  await page.fill("#lux3d-key", secret);
  await page.click("#apply-key");
  assert.equal(await page.isChecked("#offline-toggle"), false);
};
try {
  await goto("");
  await page.waitForFunction(() => document.querySelector("#tour")?.disabled === false);
  assert.equal(await page.locator("#specimens button").count(), 8);
  for (const [width, height] of [[1280, 600], [1366, 645], [1366, 768], [1536, 864], [1920, 1080], [3840, 2160], [1600, 900]]) {
    await page.setViewportSize({ width, height });
    await inFrame("#start"); await inFrame("#specimens"); await inFrame("#plate");
  }
  await shot("exhibition-home");
  await page.click("#tour");
  await page.waitForFunction(() => document.querySelector("#name").textContent === "蓝鲸" && !document.querySelector("#tour").disabled);
  await page.click("#tour");
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector("#name").textContent === "大白鲨" && !document.querySelector("#tour").disabled);
  await page.click("#plate");
  await page.waitForFunction(() => document.title === "ready");
  await shot("exhibition-shark");
  await page.setViewportSize({ width: 1366, height: 645 });
  await inFrame("#steps"); await inFrame("#make");
  await page.click("#next-seal"); await page.waitForFunction(() => document.querySelector("#title").textContent === "蚂蚁");
  await page.click("#prev-seal"); await page.waitForFunction(() => document.querySelector("#title").textContent === "大白鲨");
  console.log("PASS projection sizes, autoplay, keyboard and triptych navigation");
  await page.click("#make"); await ready();
  assert.equal(await page.textContent("#result-label"), "大白鲨");
  await inFrame("#rub"); await inFrame("#open-key");
  await shot("exhibition-maker");
  await page.click("#open-key");
  await shot("exhibition-key");
  await page.click("#cancel-key");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.uncheck("#offline-toggle");
  await page.fill("#prompt", "我想摸摸长颈鹿");
  await page.click("#submit-seal");
  assert.ok(await page.locator("#key-dialog").isVisible());
  assert.equal(createCount, 0);
  await page.click("#cancel-key");
  await enterKey();
  await page.fill("#prompt", "我想摸摸长颈鹿");
  await page.click("#submit-seal");
  await page.waitForFunction(() => document.querySelector("#status-title").textContent.includes("成形"));
  const saved = await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const req = indexedDB.open("wanwuyin-maker");
      req.onsuccess = () => resolve(req.result);
    });
    const request = db.transaction("state").objectStore("state").getAll();
    return new Promise(resolve => { request.onsuccess = () => resolve(JSON.stringify([request.result, localStorage, sessionStorage])); });
  });
  assert.ok(!saved.includes(secret) && saved.includes('"taskId":"101"'));
  await page.reload(); await ready();
  await page.locator("#message").filter({ hasText:"API Key" }).waitFor();
  assert.equal(await page.inputValue("#lux3d-key"), "");
  release = true; await enterKey();
  await page.waitForFunction(() => document.querySelector("#result-label").textContent === "长颈鹿" && !document.querySelector("#flip").disabled);
  assert.equal(createCount, 1);
  await page.click("#flip");
  await page.locator("#rub:enabled").click();
  await page.waitForFunction(() => document.querySelector("#rub").getAttribute("aria-pressed") === "true");
  console.log("PASS direct generation, ephemeral key, resumed lookup, IndexedDB GLB, flip and rubbing");
  await page.click("#photo-tab");
  await page.setInputFiles("#photo", { name: "photo.png", mimeType:"image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6oYQAAAAASUVORK5CYII=", "base64") });
  await page.fill("#seal-name", "熊猫"); await page.click("#submit-seal");
  await page.waitForFunction(() => document.querySelector("#result-label").textContent === "熊猫" && !document.querySelector("#flip").disabled);
  assert.ok(uploaded); assert.equal(createCount, 2);
  await page.reload(); await ready();
  await page.locator("#collection-grid button").last().click();
  await page.waitForFunction(() => document.querySelector("#result-label").textContent === "熊猫" && !document.querySelector("#flip").disabled);
  console.log("PASS photo upload token isolation and saved browser-only model after reload");
  blockDownload = true;
  await enterKey(); await page.fill("#prompt", "小长颈鹿"); await page.fill("#seal-name", "小鹿");
  await page.click("#submit-seal");
  await page.locator("#model-link").waitFor();
  await page.setInputFiles("#import-glb", { name: "seal.glb", mimeType: "model/gltf-binary", buffer: glb });
  await page.waitForFunction(() => document.querySelector("#result-label").textContent === "小鹿" && !document.querySelector("#flip").disabled);
  assert.equal(createCount, 3);
  await page.click("#open-key"); await page.click("#clear-key");
  assert.ok(await page.isChecked("#offline-toggle"));
  console.log("PASS manual GLB recovery after blocked download, key clearing");
  loseResponse = true;
  await enterKey(); await page.fill("#prompt", "一只长颈鹿宝宝"); await page.fill("#seal-name", "鹿宝宝");
  await page.click("#submit-seal");
  await page.locator("#message").filter({ hasText:"尚未确认" }).waitFor();
  await page.reload(); await ready(); await enterKey();
  await page.locator("#message").filter({ hasText:"结果未知" }).waitFor();
  assert.equal(createCount, 4);
  assert.deepEqual(leaks, []); assert.deepEqual(errors, []);
  console.log("PASS no automatic resubmission after unknown create, no key forwarded to other hosts");
  await page.click("#prepare-offline");
  await page.waitForFunction(() => document.querySelector("#offline-status").textContent.includes("已备好大象"));
  await page.context().setOffline(true);
  await goto("");
  await page.waitForFunction(() => document.querySelector("#tour")?.disabled === false);
  await page.locator("#specimens button").nth(3).click();
  await page.click("#plate");
  await page.waitForFunction(() => document.title === "ready");
  assert.equal(await page.textContent("#title"), "大白鲨");
  await goto("seal.html?view=set&materials=1");
  await page.waitForFunction(() => document.title === "ready");
  assert.equal(await page.locator(".tag").count(), 3);
  assert.deepEqual(errors, []);
  console.log("PASS offline exhibition home, shark and materials");
} catch (e) {
  console.error(page.url(), errors, await page.locator("body").innerText().catch(() => ""));
  await shot("exhibition-failure");
  throw e;
} finally {
  await browser.close();
  await server.close();
}

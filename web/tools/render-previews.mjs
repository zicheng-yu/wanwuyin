// With Vite running, render the exhibition shelf from the same GLBs as the live stage.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";

const base = process.env.MAKER_BASE_URL ?? "http://127.0.0.1:5199";
const executablePath = process.env.CHROME_PATH ?? (process.platform === "win32"
  ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : "/usr/bin/google-chrome");
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  await page.route(base + "/preview.html", route => route.fulfill({ contentType: "text/html", body: "<body style='margin:0'></body>" }));
  await page.goto(base + "/preview.html");
  const images = await page.evaluate(async () => {
    const { SealStage } = await import("/src/seal-stage.ts");
    const stage = new SealStage(document.body, () => {});
    const canvas = document.querySelector("canvas");
    canvas.style.cssText = "display:block;width:100%;height:100%";
    const previews = {};
    for (const seal of await (await fetch("seals.json")).json()) {
      await stage.show(seal);
      previews[seal.name] = await new Promise(resolve => requestAnimationFrame(() => {
        resolve(canvas.toDataURL("image/webp", 0.9).split(",")[1]);
      }));
    }
    return previews;
  });
  const output = new URL("../public/previews/", import.meta.url);
  mkdirSync(output, { recursive: true });
  for (const [name, data] of Object.entries(images)) {
    writeFileSync(new URL(name + ".webp", output), Buffer.from(data, "base64"));
  }
} finally {
  await browser.close();
}

import { mergeSeals } from "./maker-cache";
import { SealStage } from "./seal-stage";
import type { SealDef } from "./seal-geo";

const byId = (id: string) => document.getElementById(id)!;
const poster = byId("poster") as HTMLImageElement;
const tour = byId("tour") as HTMLButtonElement;
const list = byId("specimens"), hint = byId("hint"), model = byId("model");
const pad = (n: number) => String(n).padStart(2, "0");

// A contour print behind the object, independent of WebGL.
const lines = document.querySelector(".contours")!;
for (let i = 0; i < 32; i++) {
  const ring = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const r = 94 + 7.3 * i;
  ring.setAttribute("d", `M${-r * 0.95} 0 C${-r} ${-r * 0.61} ${-r * 0.52} ${-r} ${-i * 0.7} ${-r}
    C${r * 0.72} ${-r} ${r * 0.94} ${-r * 0.4} ${r} 0
    S${r * 0.79} ${r * 0.96} 0 ${r * 0.96} S${-r * 0.9} ${r * 0.61} ${-r * 0.95} 0`);
  lines.append(ring);
}

let stage: SealStage | undefined;
let index = 0, version = 0, touring = false;
let seals: SealDef[] = [];
try {
  stage = new SealStage(model, text => { if (touring) hint.textContent = text; });
} catch { /* Posters keep the exhibition browsable without WebGL. */ }

function setTour(enabled: boolean) {
  touring = enabled;
  tour.setAttribute("aria-pressed", String(enabled));
  tour.querySelector("span")!.textContent = enabled ? "停止演示" : "自动演示";
  document.body.classList.toggle("touring", enabled);
}

async function present(next: number, autoplay = false) {
  if (!seals.length) return;
  const ticket = ++version;
  index = (next + seals.length) % seals.length;
  const def = seals[index];
  setTour(autoplay);
  const buttons = Array.from(list.children);
  buttons.forEach((el, i) => el.setAttribute("aria-pressed", String(i === index)));
  if (list.scrollWidth > list.clientWidth) buttons[index].scrollIntoView({ inline: "center", block: "nearest" });
  byId("number").textContent = pad(index + 1);
  byId("name").textContent = def.label;
  byId("cells").textContent = def.cells;
  byId("measure").textContent = def.real;
  byId("plate").setAttribute("href", "seal.html?seal=" + def.name);
  byId("start").setAttribute("href", "maker.html?offline=1&seal=" + def.name);
  poster.src = "previews/" + def.name + ".webp";
  poster.hidden = false;
  model.style.visibility = "hidden";
  model.setAttribute("aria-label", def.label + "印章");
  tour.disabled = true;
  hint.textContent = "正在加载立体印章…";
  try {
    if (!stage) throw new Error("WebGL unavailable");
    if (!await stage.show(def) || ticket !== version) return;
    model.style.visibility = "visible";
    poster.hidden = true;
    tour.disabled = false;
    hint.textContent = "拖动旋转";
    if (autoplay) {
      await stage.play(0, 12, true);
      if (ticket === version) void present(index + 1, true);
    }
  } catch {
    if (ticket !== version) return;
    setTour(false);
    hint.textContent = "静态预览";
    tour.disabled = true;
  }
}

tour.addEventListener("click", () => {
  if (touring) {
    version++;
    setTour(false);
    stage?.reset();
    hint.textContent = "拖动旋转";
  } else void present(index, true);
});
byId("previous").addEventListener("click", () => void present(index - 1));
byId("next").addEventListener("click", () => void present(index + 1));
addEventListener("keydown", e => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    void present(index + (e.key === "ArrowLeft" ? -1 : 1));
    if (list.contains(document.activeElement)) (list.children[index] as HTMLElement)?.focus();
  }
  if (e.key === "Escape" && touring) tour.click();
});

seals = mergeSeals(await fetch("seals.json").then(r => r.json()).catch(() => []));
if (!seals.length) {
  hint.textContent = "印章清单未加载，请刷新重试";
  byId("shelf").hidden = true;
} else {
  byId("total").textContent = pad(seals.length);
  seals.forEach((def, i) => {
    const pick = document.createElement("button");
    pick.type = "button";
    const thumb = new Image();
    thumb.src = "previews/" + def.name + ".webp";
    thumb.alt = "";
    pick.append(thumb, def.label);
    pick.addEventListener("click", () => void present(i));
    list.append(pick);
  });
  const requested = new URLSearchParams(location.search).get("seal");
  void present(Math.max(0, seals.findIndex(s => s.name === requested)),
    new URLSearchParams(location.search).get("tour") === "1");
}

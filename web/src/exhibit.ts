import { collection } from "./maker-store";

const params = new URLSearchParams(location.search);
const path = location.pathname;
const section = path.endsWith("maker.html") ? "maker" : path.endsWith("seal.html")
  ? params.has("materials") ? "materials" : "set" : "home";
const nav = document.getElementById("main-nav")!;
nav.querySelector(`[data-section="${section}"]`)?.setAttribute("aria-current", "page");
if (section === "maker") document.querySelector<HTMLAnchorElement>(".saves")!.href = "#collection";

function updateCount() {
  const count = document.getElementById("collection-count")!;
  count.textContent = String(collection().length);
  count.parentElement!.classList.toggle("has-items", count.textContent !== "0");
}
window.addEventListener("pageshow", updateCount);
window.addEventListener("storage", updateCount);
updateCount();

const menu = document.getElementById("nav-toggle")!;
function setOpen(open: boolean) {
  menu.setAttribute("aria-expanded", String(open));
  nav.classList.toggle("open", open);
}
menu.addEventListener("click", () => {
  setOpen(!nav.classList.contains("open"));
  if (nav.classList.contains("open")) nav.querySelector("a")?.focus();
});
document.addEventListener("click", e => { if (!menu.contains(e.target as Node)) setOpen(false); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && nav.classList.contains("open")) { setOpen(false); menu.focus(); }
});
document.addEventListener("focusin", e => {
  if (!menu.contains(e.target as Node) && !nav.contains(e.target as Node)) setOpen(false);
});

const full = document.getElementById("fullscreen")!;
full.hidden = !document.fullscreenEnabled;
full.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { full.hidden = true; }
});
document.addEventListener("fullscreenchange", () => {
  const active = Boolean(document.fullscreenElement);
  full.title = active ? "退出全屏" : "进入全屏";
  full.setAttribute("aria-label", full.title);
  full.querySelector("path")!.setAttribute("d", active
    ? "M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5" : "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5");
});

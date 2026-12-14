// 万物印: each object is a seal. The knob is the Lux3D object, the face underneath carries
// the braille name plus a flattened relief of the object, and a foil rubbing of the face is
// one page of the child's book. Units are centimetres.
//   seal.html?seal=elephant              triptych: knob / face / rubbing
//   seal.html?view=set                   the whole collection with its rubbings
//   seal.html?view=anim&seal=elephant    touch → flip → rub → page (add &capture to drive it with window.seek(t))
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { disposeBuilt, releaseModel, seal, page, rest, loadSeal, type SealDef, type Loaded } from "./seal-geo";
import { createSealAnimation } from "./seal-animation";
import { loadCatalog, mergeSeals } from "./maker-cache";
import { displayName, materialName, materialVariants } from "./seal-materials";
import { collection } from "./maker-store";

const q = new URLSearchParams(location.search);
const view = q.get("view") ?? "concept";
const capture = q.has("capture");
const ui = document.getElementById("ui")!;

const viewport = document.getElementById("viewport")!;
const loading = document.getElementById("loading")!;
const title = document.getElementById("title")!;
const description = document.getElementById("description")!;
const cap = document.getElementById("cap")!;
const alternate = document.getElementById("alternate") as HTMLAnchorElement;
const make = document.getElementById("make") as HTMLAnchorElement;
if (capture) document.documentElement.classList.add("capture");

function createRenderer() {
  try { return new THREE.WebGLRenderer({ antialias: true, alpha: !capture, preserveDrawingBuffer: capture }); }
  catch (error) {
    loading.textContent = "当前浏览器无法显示三维画面，请开启硬件加速，或返回展厅首页浏览印章。";
    throw error;
  }
}
const renderer = createRenderer();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.localClippingEnabled = true;
viewport.prepend(renderer.domElement);

const scene = new THREE.Scene();
if (capture) scene.background = new THREE.Color(0xefe9dd);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(30, viewport.clientWidth / viewport.clientHeight, 0.1, 400);
const target = new THREE.Vector3(0, 2.6, 0);
camera.position.set(0, 11, 27);

const sun = new THREE.DirectionalLight(0xfff2e0, 1.7);
sun.castShadow = true;
sun.shadow.radius = 6;
scene.add(sun, sun.target);
const sideLight = new THREE.DirectionalLight(0xffead5, 0.78);
sideLight.position.set(-9, 3, 2);
scene.add(sideLight);
function shadowArea(r: number, map: number) {
  sun.shadow.mapSize.set(map, map);
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, far: 4 * r + 40 });
  sun.position.set(-0.5 * r, r, 0.62 * r);
  sun.shadow.camera.updateProjectionMatrix();
}
shadowArea(16, 2048);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.22 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

function load(def: SealDef): Promise<Loaded> {
  return loadSeal(def, q.has("yaw") ? Number(q.get("yaw")) : undefined);
}

// ---- checks without eyes: where things land on screen (fractions of the viewport)
const tracked: [string, THREE.Object3D][] = [];
function screenBox(obj: THREE.Object3D) {
  const b = new THREE.Box3().setFromObject(obj);
  const out = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(camera);
    out.x0 = Math.min(out.x0, (p.x + 1) / 2); out.x1 = Math.max(out.x1, (p.x + 1) / 2);
    out.y0 = Math.min(out.y0, (1 - p.y) / 2); out.y1 = Math.max(out.y1, (1 - p.y) / 2);
  }
  return out;
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
(window as any).boxes = () => {
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const out: Record<string, number[]> = {};
  for (const [n, o] of tracked) { const b = screenBox(o); out[n] = [b.x0, b.y0, b.x1, b.y1].map(r3); }
  document.querySelectorAll<HTMLElement>(".tag").forEach((e, i) => {
    const r = e.getBoundingClientRect();
    out[`tag${i}`] = [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight].map(r3);
  });
  return out;
};

let pose: (t: number) => void = () => {};
let duration = 0;
// Name tags hang under their rubbings; they are re-projected every frame so they follow the view.
const anchors: { el: HTMLElement; at: THREE.Vector3 }[] = [];
function placeTags() {
  if (!anchors.length) return;
  camera.updateMatrixWorld();
  for (const { el, at } of anchors) {
    const p = at.clone().project(camera);
    el.style.left = `${((p.x + 1) / 2) * 100}%`;
    el.style.top = `${((1 - p.y) / 2) * 100}%`;
  }
}

const allDefs = mergeSeals(await loadCatalog(), collection());
const saved = collection();
const materialsView = view === "set" && q.has("materials");
const original = allDefs.find(def => def.name === "elephant");
const defs: SealDef[] = materialsView ? (original ? materialVariants(original) : [])
  : q.has("collection") && saved.length ? saved : allDefs;

let controls: OrbitControls | undefined;
let position = Math.max(0, defs.findIndex(s => s.name === q.get("seal")));
let resetView = () => {};
let release = () => {};
let ticket = 0, elapsed = 0, paused = false;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const pad = (i: number) => String(i).padStart(2, "0");

function fitSet() {
  // Leave room under the front row for its projected labels, including short
  // browser windows. Fit once per resize, independent of the display's DPI.
  const angle = .56, sin = Math.sin(angle), cos = Math.cos(angle);
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let distance = 1;
  const labels = Math.min(.4, Math.max(.16, 110 / viewport.clientHeight));
  function include(p: THREE.Vector3) {
    const { x, y, z } = p.sub(target);
    const vertical = y * cos - z * sin;
    const offset = y * sin + z * cos;
    const height = Math.abs(vertical) / (vertical > 0 ? .95 : 1 - labels);
    distance = Math.max(distance, offset + Math.max(height, Math.abs(x) / (.94 * camera.aspect)) / tan);
  }
  for (const [, object] of tracked) {
    const box = new THREE.Box3().setFromObject(object);
    for (let i = 0; i < 8; i++) include(new THREE.Vector3(i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
  }
  for (const anchor of anchors) include(anchor.at.clone());
  camera.position.set(0, distance * sin, distance * cos).add(target);
  camera.lookAt(target);
}

async function showOne(index: number) {
  const request = ++ticket;
  const def = defs[index];
  if (!def) { loading.textContent = "印章清单暂时无法加载，请联网刷新。"; return; }
  let s: Loaded;
  try { s = await load(def); }
  catch {
    if (request === ticket) {
      loading.hidden = false;
      loading.textContent = "这枚印暂时无法加载，请联网刷新或换一枚。";
    }
    return;
  }
  if (request !== ticket) { releaseModel(s.model); return; }
  release();
  tracked.length = 0;
  loading.hidden = true;
  position = index;
  elapsed = 0;
  title.textContent = displayName(def);
  document.getElementById("dots")!.textContent = def.cells;
  description.textContent = [def.why, def.real].filter(Boolean).join(" · ");
  document.getElementById("position")!.textContent = pad(index + 1) + " / " + pad(defs.length);
  make.href = "maker.html?offline=1&seal=" + def.name;
  alternate.hidden = false;
  alternate.href = "seal.html?" + (view === "anim" ? "" : "view=anim&") + "seal=" + def.name;
  alternate.textContent = view === "anim" ? "查看三联图" : "播放演示";
  if (view === "anim") {
    cap.hidden = false;
    const animation = createSealAnimation(s, scene, camera, target, (text) => {
      if (cap.textContent !== text) cap.textContent = text;
    }, q.has("plain"));
    pose = t => {
      animation.pose(t);
      if (!capture) {
        const fit = Math.max(.76, (t < 8 ? 1 : 1.55) / camera.aspect);
        camera.position.sub(target).multiplyScalar(fit).add(target);
      }
    };
    release = () => { animation.dispose(); releaseModel(s.model); };
    duration = animation.duration;
    tracked.push(["seal", animation.objects.seal], ["page", animation.objects.page]);
  } else {
    const upright = seal(s);
    upright.position.x = -8.2;
    upright.rotation.y = 0.45;
    const flipped = seal(s);
    flipped.rotation.x = -1.9; // tipped onto its back so the face looks at the camera
    flipped.position.set(0, 0, capture ? -1 : 1.05);
    rest(flipped);
    const pg = page(s);
    pg.position.set(8.4, 0, capture ? 1.5 : -0.55);
    pg.rotation.set(capture ? 0.46 : 0.71, -0.24, 0, "YXZ");
    rest(pg);
    const group = new THREE.Group();
    group.add(upright, flipped, pg);
    scene.add(group);
    release = () => {
      scene.remove(group);
      disposeBuilt(group, s.model);
      releaseModel(s.model);
    };
    tracked.push(["upright", upright], ["flipped", flipped], ["page", pg]);
    if (capture) ui.innerHTML = `<div class="caps">
      <div><b>印钮</b><span>Lux3D 生成的物件，用手认形状</span></div>
      <div><b>印面</b><span>翻过来才有答案：盲文名字 + 轮廓浮雕</span></div>
      <div><b>拓出来的一页</b><span>铺一张铜箔抹一遍，孩子自己拓出一本书</span></div></div>`;
    if (!capture) {
      resetView = () => {
        camera.fov = 16;
        camera.updateProjectionMatrix();
        const height = Math.max(8.9, upright.userData.height * 1.38, s.W * 1.7,
          Math.max(25, s.W * 4.9) / camera.aspect);
        const distance = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
        target.set(0, Math.max(2.42, upright.userData.height * .43), 0);
        camera.position.set(0, distance * Math.sin(.34), distance * Math.cos(.34)).add(target);
        camera.lookAt(target);
        const offset = height * camera.aspect * .31;
        upright.position.x = -offset;
        pg.position.x = offset;
        controls?.target.copy(target);
      };
      resetView();
    }
  }
}

if (view === "set") {
  // ---- the collection: every seal with its rubbing in front of it
  const got = await Promise.allSettled(defs.map(load));
  const all = got.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  // Tall knobs hide what is behind them, so the taller half stands in the back row.
  const built = all.map((s) => ({ s, sl: seal(s) })).sort((a, b) => b.sl.userData.height - a.sl.userData.height);
  // Wide screens keep the reviewed two-row lineup. A phone is too narrow for four
  // columns, so the same seals stack into two columns and the camera steps back.
  const portrait = !materialsView && camera.aspect < 0.9;
  const cols = materialsView ? 3 : portrait ? 2 : Math.ceil(built.length / 2);
  const dx = materialsView ? 9 : capture ? 12 : THREE.MathUtils.clamp(6 * camera.aspect, 12, 17);
  const dz = portrait ? 26 : 23;
  const rows = Math.max(1, Math.ceil(built.length / cols));
  const span = Math.max(1, cols / 4);
  shadowArea(portrait ? 48 : 44 * span, portrait ? 2048 : 4096);
  target.set(0, 1.5, 2.5);
  const distance = materialsView ? Math.max(38, 52 / Math.max(camera.aspect, 0.35))
    : portrait ? 54 * rows : 64 * span;
  camera.position.set(0, 1.5 + distance * Math.sin(0.56), 2.5 + distance * Math.cos(0.56));
  camera.lookAt(target);
  camera.updateMatrixWorld();
  if (capture) ui.innerHTML = `<div class="head"><b>万物印</b><span>摸不到的世界，一枚一枚握在手里</span></div>`;
  if (capture && materialsView) {
    ui.querySelector(".head b")!.textContent = all.length === 3 ? "同一枚大象印，三种印材" : "印材合影加载不完整，请联网刷新";
    ui.querySelector(".head span")!.remove();
  }
  built.forEach(({ s, sl }, i) => {
    const row = Math.floor(i / cols), n = Math.min(cols, built.length - row * cols);
    const x = ((i % cols) - (n - 1) / 2) * dx, z = materialsView ? 0 : (row - (rows - 1) / 2) * dz;
    sl.position.set(x, 0, z - 3.4);
    sl.rotation.y = 0.4;
    const pg = page(s);
    pg.position.set(x, 0, z + 2.6);
    scene.add(sl, pg);
    tracked.push([`${s.def.name}.seal`, sl], [`${s.def.name}.page`, pg]);
    const tag = document.createElement(capture ? "div" : "a");
    if (tag instanceof HTMLAnchorElement) {
      tag.href = materialsView ? "maker.html?offline=1&seal=" + s.def.name : "seal.html?seal=" + s.def.name;
    }
    tag.className = "tag";
    anchors.push({ el: tag, at: new THREE.Vector3(x, 0, z + 2.6 + pg.userData.side / 2 + 0.5) });
    const name = document.createElement("b"), story = document.createElement("span");
    name.textContent = materialsView ? materialName(s.def)! : displayName(s.def);
    story.textContent = materialsView ? s.def.label : `${s.def.why} · ${s.def.real}`;
    tag.append(name, story);
    ui.appendChild(tag);
  });
  if (!capture) {
    title.textContent = materialsView ? "一印三材" : q.has("collection") ? "我的印集" : "印章图鉴";
    description.textContent = all.length !== defs.length ? "部分印章未加载，请联网刷新" :
      materialsView ? "同一枚大象印，三种不同的质感" : "选择印章名称，查看印钮、印面与拓片";
    loading.hidden = all.length > 0;
    if (!all.length) loading.textContent = "未找到可展示的模型，请联网刷新。";
    document.getElementById("reset-view")!.hidden = false;
    resetView = fitSet;
    resetView();
  }
} else {
  document.getElementById("steps")!.hidden = capture || view === "anim";
  if (view === "anim") {
    const pause = document.getElementById("pause")!;
    pause.hidden = false;
    paused = !capture && reduced.matches;
    const label = () => { pause.textContent = paused ? "播放" : "暂停"; };
    label();
    pause.addEventListener("click", () => { paused = !paused; label(); });
  }
  if (!capture && defs.length) {
    const change = async (delta: number) => {
      const next = (position + delta + defs.length) % defs.length;
      await showOne(next);
      const url = new URL(location.href);
      url.searchParams.set("seal", defs[position].name);
      history.replaceState(null, "", url);
      frame(0);
    };
    const previous = document.getElementById("prev-seal")!, next = document.getElementById("next-seal")!;
    previous.hidden = next.hidden = false;
    previous.addEventListener("click", () => void change(-1));
    next.addEventListener("click", () => void change(1));
    addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "ArrowLeft") void change(-1);
      if (event.key === "ArrowRight") void change(1);
    });
  }
  await showOne(position);
}

// &capture&orbit=10: a slow camera swing for recordings of the still views (set, materials, triptych).
// &swing (radians, default 0.35) and &push (how much closer at the end, default 0.1) shape it.
if (capture && q.has("orbit") && view !== "anim") {
  const T = Number(q.get("orbit")) || 10, swing = Number(q.get("swing") ?? 0.35), push = Number(q.get("push") ?? 0.1);
  const start = camera.position.clone().sub(target);
  const up = new THREE.Vector3(0, 1, 0);
  pose = (t) => {
    const k = Math.min(1, Math.max(0, t / T)), e = k * k * (3 - 2 * k);
    camera.position.copy(target).add(start.clone().applyAxisAngle(up, swing * (e - 0.5)).multiplyScalar(1 - push * e));
  };
  duration = T;
}

function frame(t: number) {
  pose(t);
  camera.lookAt(target);
  placeTags();
  renderer.render(scene, camera);
}
if (capture) {
  // Frame-accurate capture: seek, then wait until the frame has been presented.
  (window as any).seek = (t: number) => new Promise<void>((done) => {
    frame(t);
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  });
  frame(0);
} else {
  if (view !== "anim") {
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.target.copy(target);
    controls.maxPolarAngle = Math.PI * .49;
    controls.addEventListener("change", () => frame(0));
  }
  const resize = () => {
    camera.aspect = viewport.clientWidth / viewport.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
    resetView();
    frame(elapsed);
  };
  new ResizeObserver(resize).observe(viewport);
  document.getElementById("reset-view")!.addEventListener("click", resize);
  resize();
  if (view === "anim") {
    let previous = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      if (!paused) {
        elapsed = (elapsed + (now - previous) / 1000) % (duration + 1);
        frame(elapsed);
      }
      previous = now;
    });
  }
}
(window as any).duration = duration;
document.title = "ready";

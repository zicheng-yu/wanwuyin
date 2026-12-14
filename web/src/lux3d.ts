// Browser-only generation for the exhibition's static site.
// https://labs.aholo.cn/api-docs/openapi.json — no key in a URL, storage or the site API.
import { md5 } from "js-md5";
import { nameCells } from "./braille";
import { saveModel, type Pending } from "./maker-store";
import type { SealDef } from "./seal-geo";

const gateway = "https://api.aholo.cn";
const MAX_GLB = 128 * 1024 * 1024;
export class LuxError extends Error {}
export class ModelDownloadError extends LuxError {
  constructor(readonly url: string) { super("印章已生成，但浏览器未能读取模型。可以重新下载，或下载 GLB 后导入。"); }
}
type Task = { status: number; outputs?: {content?: string}[] };
type Upload = { globalDomain: string; ousToken: string; blockSize: number };

function httpsUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new LuxError("服务返回的文件地址无效。");
  return url;
}

async function request<T>(url: string, headers: Record<string, string>, signal: AbortSignal, body?: BodyInit) {
  const response = await fetch(url, {
    headers, body, method: body ? "POST" : "GET", redirect: "error", credentials: "omit",
    cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
  });
  if (response.status === 401 || response.status === 403) throw new LuxError("鉴权失败，请检查国内站 API Key 和使用权限。");
  if (response.status === 429) throw new LuxError("任务过多，请稍后重试。");
  if (response.status >= 500) throw new Error("Service unavailable");
  if (!response.ok) throw new LuxError("Aholo 拒绝了请求，请检查输入与账号余额。");
  const data = await response.json();
  if (data.c != null && String(data.c) !== "0" && data.c !== "") {
    throw new LuxError("Aholo 未接受请求，请检查密钥、积分余额和输入内容。");
  }
  return (data.d ?? data) as T;
}

// Authorization is confined to the gateway. OUS receives its own short-lived token.
function api<T>(path: string, key: string, signal: AbortSignal, data?: object) {
  return request<T>(gateway + path, { Authorization: key, "Content-Type": "application/json" },
    signal, data ? JSON.stringify(data) : undefined);
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function upload(photo: Blob, key: string, signal: AbortSignal) {
  const token = await api<Upload>("/asset/v1/token", key, signal);
  const host = httpsUrl(token.globalDomain).origin;
  const block = Number(token.blockSize);
  if (!token.ousToken || !Number.isSafeInteger(block) || block < 1) throw new LuxError("未取得有效的照片上传凭证。");
  const ous = (path: string, body?: BodyInit) =>
    request<{ status?: number; url?: string; deduplicated?: boolean; lackBlocks?: string | number[] }>(
      host + "/ous/api/v2/" + path, { "ous-token-v2": token.ousToken.trim() }, signal, body);
  const hash = md5(await photo.arrayBuffer());
  const name = "photo." + (photo.type === "image/jpeg" ? "jpg" : photo.type === "image/webp" ? "webp" : "png");
  if (photo.size <= block) {
    const form = new FormData();
    form.set("md5", hash); form.set("file", photo, name);
    await ous("single/upload", form);
  } else {
    const count = Math.ceil(photo.size / block);
    const init = await ous("block/upload/init", new URLSearchParams({
      md5: hash, blocks: String(count), size: String(photo.size), name,
    }));
    if (!init.deduplicated) {
      const ranges = String(init.lackBlocks || "").split(",").map(r => r.split("-").map(Number));
      for (let i = 1; i <= count; i++) {
        if (String(init.lackBlocks ?? "") && !ranges.some(([a, b = a]) => i >= a && i <= b)) continue;
        const form = new FormData();
        form.set("block", String(i)); form.set("file", photo.slice((i - 1) * block, i * block), "part-" + i);
        await ous("block/upload/part", form);
      }
    }
  }
  for (let i = 0; i < 120; i++) {
    const result = await ous("upload/status");
    if (result.status === 5 && result.url) return httpsUrl(result.url).href;
    if (result.status === 6 || result.status === 8) break;
    await wait(1000);
  }
  throw new LuxError("图片上传未完成，请换一张照片或稍后重试。");
}

export async function storeGlb(draft: Pending, data: ArrayBuffer): Promise<SealDef> {
  const header = new DataView(data);
  if (data.byteLength < 20 || data.byteLength > MAX_GLB || header.getUint32(0, true) !== 0x46546c67
    || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== data.byteLength) {
    throw new LuxError("请使用完整的 GLB 模型文件（128 MB 以内）。");
  }
  // An imported GLB must be self-contained. Don't let it load external
  // resources from the exhibition page when opened later from the collection.
  const length = header.getUint32(12, true);
  if (header.getUint32(16, true) !== 0x4e4f534a || length > data.byteLength - 20)
    throw new LuxError("GLB 文件格式不正确。");
  const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, length)));
  for (const entry of [...(manifest.buffers || []), ...(manifest.images || [])]) {
    if (entry.uri && !/^data:/i.test(entry.uri)) throw new LuxError("需要包含全部贴图的独立 GLB 文件。");
  }
  const name = "browser_" + draft.key;
  const glb = "objects/" + name + "/model.glb";
  await saveModel(glb, data);
  return { name, glb, label: draft.label, cells: draft.direct!.cells, why: draft.why, real: draft.real };
}

export async function generate(draft: Pending, key: string, signal: AbortSignal,
  progress: (phase: "quoting" | "generating" | "downloading") => void, persist: () => Promise<void>) {
  const direct = draft.direct!;
  if (!direct.taskId) {
    if (direct.submitted) throw new LuxError("上次创建的结果未知，请先核对 Aholo 任务记录，避免重复扣费。");
    progress("quoting");
    const cells = await nameCells(draft.label);
    if (!cells || cells.length > 100) throw new LuxError("请把印上的名字改为常用汉字，方便生成盲文。尚未提交任务。");
    direct.cells = cells;
    const kind = draft.photo ? "img-to-3d" : "text-to-3d";
    const input = draft.photo ? { img: await upload(draft.photo, key, signal) }
      : { prompt: draft.prompt, style: "photorealistic" };
    signal.throwIfAborted();
    // This POST is billable and has no documented idempotency key. Even after
    // a lost response or reload, never issue a second create automatically.
    direct.submitted = true;
    await persist();
    signal.throwIfAborted();
    const id = await api<number | string>("/lux3d/v1/generate/" + kind + "/task/create", key, signal, {
      ...input, version: "G1-Turbo", faceCount: 10000, enablePbr: true, outputFormat: ["glb"],
    });
    if (!/^\d+$/.test(String(id)) || (typeof id === "number" && !Number.isSafeInteger(id))) throw new Error("Invalid task ID");
    direct.taskId = String(id);
    await persist();
  }
  progress("generating");
  while (true) {
    const task = await api<Task>("/lux3d/v1/generate/task/get?taskid=" + encodeURIComponent(direct.taskId), key, signal);
    if (task.status === 3) {
      const urls = (task.outputs ?? []).flatMap(o => o.content?.startsWith("https://") ? [httpsUrl(o.content)] : []);
      const file = urls.find(url => /\.glb$/i.test(url.pathname)) ?? (urls.length === 1 ? urls[0] : undefined);
      if (!file) throw new LuxError("任务已完成，但没有可下载的 GLB 文件，请在 Aholo 查看结果。");
      progress("downloading");
      let bytes: ArrayBuffer;
      try {
        const response = await fetch(file, { credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]), referrerPolicy: "no-referrer" });
        if (!response.ok || Number(response.headers.get("content-length")) > MAX_GLB) throw new Error();
        bytes = await response.arrayBuffer();
      } catch { throw new ModelDownloadError(file.href); }
      return storeGlb(draft, bytes);
    }
    if ([4, 5, 6].includes(task.status)) {
      direct.failed = true;
      throw new LuxError("Aholo 生成失败或任务已取消，请检查素材后再试。");
    }
    if (![0, 1, 2].includes(task.status)) throw new LuxError("无法识别任务状态，请稍后继续查询。");
    await wait(5000);
  }
}

// Model provenance and licenses are listed in FORMULA-OCR-NOTICES.md.
const modelHost = "https://www.modelscope.cn/models/greatv/oar-ocr/resolve/master/";
type Asset = { file: string; url: string; bytes: number; sha256: string };
export const ocrAssets = {
  model: {
    file: "pp-formulanet-plus-s.onnx", url: modelHost + "pp-formulanet_plus-s.onnx",
    bytes: 231878904, sha256: "449d205c8fb2fe0a9b134a5e4a0f2421c2e7812fd902ea67dfda4e9ef4588978",
  },
  tokenizer: {
    file: "pp-formulanet-tokenizer.json", url: modelHost + "pp-formulanet-tokenizer.json",
    bytes: 2140014, sha256: "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2",
  },
  wasm: {
    file: "ort-wasm-simd-threaded.wasm",
    url: "https://unpkg.com/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.wasm",
    bytes: 12361745,
    sha256: "be0e129949062ad50290ef94683fac8be5bb6156f709e030b7a5f1661a2f6c17",
  },
  loader: {
    file: "ort-wasm-simd-threaded.mjs",
    url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.mjs",
    bytes: 24274,
    sha256: "5687566b1bc1c8cf628d76c2ddb16b2a3b81a7997273d4666564880495088e57",
  },
} satisfies Record<string, Asset>;
export const ocrSize = Object.values(ocrAssets).reduce((sum, asset) => sum + asset.bytes, 0);
export const ocrAssetPath = "/assets/formula-ocr/";
const cacheName = "research-tools-formula-ocr-v1";

async function openCache() {
  try {
    return await caches.open(cacheName);
  } catch {
    // Recognition can still run if storage is unavailable or its quota has been reached.
  }
}

export async function formulaModelCached() {
  const cache = await openCache();
  if (!cache) return false;
  const assets = await Promise.all(Object.values(ocrAssets).map(asset => cache.match(asset.url)));
  return assets.every(Boolean);
}

export async function formulaModelBundled() {
  const checks = await Promise.all(Object.values(ocrAssets).map(async asset => {
    try {
      const response = await fetch(ocrAssetPath + asset.file, {
        method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(3000),
      });
      return response.ok && (response.headers.get("X-Formula-OCR-Asset") === "embedded"
        || Number(response.headers.get("Content-Length")) === asset.bytes);
    } catch {
      return false;
    }
  }));
  return checks.every(Boolean);
}

export async function verifyOcrAsset(asset: Asset, bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.byteLength !== asset.bytes) return false;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") === asset.sha256;
}

export async function downloadOcrAsset(asset: Asset, progress: (received: number) => void) {
  const response = await fetch(asset.url, {
    signal: AbortSignal.timeout(300_000),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok || !response.body) throw new Error("无法下载公式识别组件，请检查网络后重试。");
  const bytes = new Uint8Array(asset.bytes);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) throw new Error("识别组件大小校验失败。");
      bytes.set(value, offset);
      offset += value.length;
      progress(value.length);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (offset !== bytes.length) throw new Error("识别组件下载不完整，请检查网络后重试。");
  return bytes;
}

export class LocalFormulaModelError extends Error {}

export async function loadOcrAssets(report: (received: number) => void, useLocalAssets = false) {
  const bundled = useLocalAssets || (typeof location !== "undefined" && await formulaModelBundled());
  const cache = bundled ? undefined : await openCache();
  let received = 0;
  const progress = (size: number) => report(received += size);
  async function load(asset: Asset) {
    if (bundled) {
      const response = await fetch(ocrAssetPath + asset.file, { cache: "no-store" });
      const importedModel = useLocalAssets && asset === ocrAssets.model;
      if (!response.ok) {
        if (importedModel) throw new LocalFormulaModelError("找不到本机模型，请下载模型。");
        throw new Error("软件包中的识别组件有缺失，请重新安装软件。");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!await verifyOcrAsset(asset, bytes)) {
        if (importedModel) throw new LocalFormulaModelError("本机模型校验失败，请重新下载。");
        throw new Error("软件包中的识别组件校验失败，请重新安装软件。");
      }
      progress(bytes.byteLength);
      return bytes;
    }
    const cached = await cache?.match(asset.url);
    if (cached) {
      const bytes = new Uint8Array(await cached.arrayBuffer());
      if (await verifyOcrAsset(asset, bytes)) {
        progress(bytes.byteLength);
        return bytes;
      }
      await cache?.delete(asset.url);
    }
    const bytes = await downloadOcrAsset(asset, progress);
    if (!await verifyOcrAsset(asset, bytes)) throw new Error("识别组件校验失败，请重试。");
    try {
      await cache?.put(asset.url, new Response(bytes));
    } catch {
      // A quota error does not invalidate the verified bytes.
    }
    return bytes;
  }
  const [model, tokenizer, wasm, loader] = await Promise.all([
    load(ocrAssets.model), load(ocrAssets.tokenizer), load(ocrAssets.wasm), load(ocrAssets.loader),
  ]);
  return { model, tokenizer, wasm, loader };
}

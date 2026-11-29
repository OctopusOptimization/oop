// PP-FormulaNet preprocessing follows the OAR-OCR ONNX export. See FORMULA-OCR-NOTICES.md.
import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { loadOcrAssets, LocalFormulaModelError } from "./formula-ocr-assets";

export type FormulaOcrRequest = { image: Blob; useLocalAssets: boolean };
export type FormulaOcrMessage =
  | { type: "download"; received: number }
  | { type: "recognizing" }
  | { type: "done"; latex: string }
  | { type: "error"; message: string; modelUnavailable?: boolean };

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<FormulaOcrRequest>) => void) | null;
  postMessage: (message: FormulaOcrMessage) => void;
};
const imageSize = 384;
const endToken = 2;

function tokenizer(bytes: Uint8Array) {
  const data = JSON.parse(new TextDecoder().decode(bytes)) as {
    model: { vocab: Record<string, number> };
    added_tokens?: { id: number; special: boolean }[];
  };
  const vocabulary = new Map(Object.entries(data.model.vocab).map(([name, id]) => [id, name]));
  const special = new Set(data.added_tokens?.filter(token => token.special).map(token => token.id));
  const byteToCharacter = new Map<string, number>();
  let extra = 0;
  for (let byte = 0; byte < 256; byte++) {
    const printable = (byte >= 33 && byte <= 126) || (byte >= 161 && byte <= 172) || byte >= 174;
    byteToCharacter.set(String.fromCharCode(printable ? byte : 256 + extra++), byte);
  }
  return (ids: number[]) => {
    const tokens: string[] = [];
    for (const id of ids) {
      if (id === endToken || id >= vocabulary.size) break;
      if (!special.has(id) && id >= 0) tokens.push(vocabulary.get(id) ?? "");
    }
    const bytes = Uint8Array.from(Array.from(tokens.join(""), char => byteToCharacter.get(char) ?? 0));
    return new TextDecoder().decode(bytes).trim();
  };
}

function imageTensor(image: ImageBitmap) {
  const sourceWidth = image.width;
  const sourceHeight = image.height;
  const scale = Math.min(1, (imageSize * 2) / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const crop = new OffscreenCanvas(width, height);
  const context = crop.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("当前浏览环境无法处理截图。");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);

  const gray = new Uint8Array(width * height);
  const pixels = context.getImageData(0, 0, width, height);
  let darkest = 255;
  let lightest = 0;
  for (let index = 0; index < gray.length; index++) {
    const offset = index * 4;
    const value = Math.round(0.299 * pixels.data[offset] + 0.587 * pixels.data[offset + 1] + 0.114 * pixels.data[offset + 2]);
    gray[index] = value;
    darkest = Math.min(darkest, value);
    lightest = Math.max(lightest, value);
  }
  if (lightest - darkest < 16) throw new Error("图片接近空白，请选中含有公式的截图。");

  const background = (gray[0] + gray[width - 1] + gray[gray.length - width] + gray[gray.length - 1]) / 4;
  const invert = background < (darkest + lightest) / 2;
  const threshold = (invert ? 255 - lightest : darkest) + (lightest - darkest) * (200 / 255);
  let left = width, right = -1, top = height, bottom = -1;
  for (let index = 0; index < gray.length; index++) {
    const level = invert ? 255 - gray[index] : gray[index];
    if (level < threshold) {
      const x = index % width;
      const y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    pixels.data.fill(level, index * 4, index * 4 + 3);
  }
  if (right < left || bottom < top) throw new Error("图片接近空白，请选中含有公式的截图。");
  context.putImageData(pixels, 0, 0);

  const canvas = new OffscreenCanvas(imageSize, imageSize);
  const target = canvas.getContext("2d", { willReadFrequently: true });
  if (!target) throw new Error("当前浏览环境无法处理截图。");
  target.fillStyle = "#000";
  target.fillRect(0, 0, imageSize, imageSize);
  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  const ratio = imageSize / Math.max(cropWidth, cropHeight);
  const resizedWidth = Math.max(1, Math.floor(cropWidth * ratio));
  // Give very wide formulas a few more pixels vertically for small letters and scripts.
  const verticalScale = cropWidth >= 5 * cropHeight ? 1.12 : 1;
  const resizedHeight = Math.max(1, Math.floor(cropHeight * ratio * verticalScale));
  target.imageSmoothingQuality = "medium";
  target.drawImage(crop, left, top, cropWidth, cropHeight,
    Math.floor((imageSize - resizedWidth) / 2), Math.floor((imageSize - resizedHeight) / 2), resizedWidth, resizedHeight);
  const resized = target.getImageData(0, 0, imageSize, imageSize).data;
  const values = new Float32Array(imageSize * imageSize);
  for (let index = 0; index < values.length; index++) values[index] = (resized[index * 4] / 255 - 0.7931) / 0.1738;
  return new Tensor("float32", values, [1, 1, imageSize, imageSize]);
}

async function initialize(useLocalAssets: boolean) {
  const assets = await loadOcrAssets(received => scope.postMessage({ type: "download", received }), useLocalAssets);
  const wasm = URL.createObjectURL(new Blob([assets.wasm], { type: "application/wasm" }));
  const loader = URL.createObjectURL(new Blob([assets.loader], { type: "text/javascript" }));
  env.wasm.wasmPaths = { wasm, mjs: loader };
  env.wasm.numThreads = 1;
  env.wasm.initTimeout = 30_000;
  const decode = tokenizer(assets.tokenizer);
  try {
    const session = await InferenceSession.create(assets.model, {
      executionProviders: ["wasm"], enableMemPattern: false, logSeverityLevel: 3,
    });
    return { session, decode };
  } finally {
    URL.revokeObjectURL(loader);
    URL.revokeObjectURL(wasm);
  }
}

let runtime: ReturnType<typeof initialize> | undefined;

async function recognizeImage(image: ImageBitmap, session: Awaited<ReturnType<typeof initialize>>) {
  const input = imageTensor(image);
  try {
    const { session: model, decode } = session;
    const output = await model.run({ [model.inputNames[0]]: input });
    const tokens = output[model.outputNames[0]];
    try {
      const latex = decode(Array.from(tokens.data as BigInt64Array, Number));
      if (latex && !latex.includes("\uFFFD") && !latex.includes("\0")) return latex;
      throw new Error("无法可靠识别这张图片，请裁剪出公式后重试。");
    } finally {
      tokens.dispose();
    }
  } finally {
    input.dispose();
  }
}

async function recognize({ image: blob, useLocalAssets }: FormulaOcrRequest) {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(blob);
  } catch {
    throw new Error("无法打开此图片，请换一张 PNG、JPEG 或 WebP 截图。");
  }
  try {
    if (image.width * image.height > 32_000_000) throw new Error("图片尺寸过大，请先裁剪到公式区域。");
    runtime ??= initialize(useLocalAssets).catch(error => {
      runtime = undefined;
      throw error;
    });
    const session = await runtime;
    scope.postMessage({ type: "recognizing" });
    return await recognizeImage(image, session);
  } finally {
    image.close();
  }
}

scope.onmessage = event => {
  void recognize(event.data)
    .then(latex => scope.postMessage({ type: "done", latex }))
    .catch(error => scope.postMessage({
      type: "error",
      modelUnavailable: error instanceof LocalFormulaModelError,
      message: error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
        ? error.message : "公式识别组件无法运行，请重新打开公式页后重试。",
    }));
};

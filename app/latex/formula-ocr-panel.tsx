"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ClipboardPaste, Download, ImagePlus, ScanLine } from "lucide-react";
import { formulaModelBundled, formulaModelCached, ocrAssets, ocrSize } from "./formula-ocr-assets";
import type { FormulaOcrMessage, FormulaOcrRequest } from "./formula-ocr-worker";
import styles from "./equation-editor.module.css";

const allowedImages = ["image/png", "image/jpeg", "image/webp"];
type Status = { phase: "idle" | "loading" | "recognizing" | "done"; received: number };
type ModelTransfer =
  | { phase: "idle" | "verifying" | "ready" }
  | { phase: "downloading"; bytes: number }
  | { phase: "failed"; message: string };
const modelMegabytes = Math.round(ocrAssets.model.bytes / 1_000_000);
const idle: Status = { phase: "idle", received: 0 };

export function FormulaOcrPanel({ onRecognized }: { onRecognized: (latex: string) => boolean }) {
  const [image, setImage] = useState<{ data: Blob; url: string }>();
  const [status, setStatus] = useState<Status>(idle);
  const [cached, setCached] = useState(false);
  const [localReady, setLocalReady] = useState(false);
  const [transfer, setTransfer] = useState<ModelTransfer>({ phase: "idle" });
  const [startingDownload, setStartingDownload] = useState(false);
  const [modelMessage, setModelMessage] = useState("");
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const recognized = useRef(onRecognized);
  const busy = status.phase === "loading" || status.phase === "recognizing";
  const desktop = isTauri();
  const downloading = startingDownload || transfer.phase === "downloading" || transfer.phase === "verifying";
  const started = useRef(false);
  const currentImage = useRef<string | undefined>(undefined);

  const acceptImage = useCallback((data: Blob) => {
    if (started.current) return;
    if (!allowedImages.includes(data.type) || !data.size || data.size > 20_000_000) {
      setMessage("请选择 20 MB 以内的 PNG、JPEG 或 WebP 图片。");
      return;
    }
    if (currentImage.current) URL.revokeObjectURL(currentImage.current);
    const url = URL.createObjectURL(data);
    currentImage.current = url;
    setImage({ data, url });
    setMessage("");
    setStatus(idle);
  }, []);

  useEffect(() => {
    let active = true;
    if (!desktop) void formulaModelCached().then(ready => { if (active) setCached(ready); });
    void formulaModelBundled().then(ready => { if (active && ready) setLocalReady(true); });
    function paste(event: ClipboardEvent) {
      if (event.target instanceof HTMLElement && event.target.closest("textarea:not([readonly]), input, [contenteditable=true], math-field")) return;
      const file = Array.from(event.clipboardData?.files ?? []).find(entry => allowedImages.includes(entry.type));
      if (file && !started.current) {
        event.preventDefault();
        acceptImage(file);
      }
    }
    window.addEventListener("paste", paste);
    return () => {
      active = false;
      window.removeEventListener("paste", paste);
      worker.current?.terminate();
      worker.current = null;
      if (currentImage.current) URL.revokeObjectURL(currentImage.current);
    };
  }, [acceptImage, desktop]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let previousPhase: ModelTransfer["phase"] | undefined;
    async function readTransfer() {
      let delay = 1000;
      try {
        const next = await invoke<ModelTransfer>("formula_model_download_status");
        if (!active) return;
        if (next.phase !== previousPhase || next.phase === "downloading") setTransfer(next);
        if (next.phase === "ready" && previousPhase !== "ready") setLocalReady(true);
        previousPhase = next.phase;
        if (next.phase === "downloading" || next.phase === "verifying") delay = 400;
      } finally {
        if (active) timer = setTimeout(() => void readTransfer().catch(() => {}), delay);
      }
    }
    void readTransfer().catch(() => {});
    return () => { active = false; clearTimeout(timer); };
  }, [desktop]);

  async function startDownload() {
    if (downloading || started.current) return;
    setStartingDownload(true);
    setModelMessage("");
    try {
      await invoke("start_formula_model_download");
      setTransfer(await invoke<ModelTransfer>("formula_model_download_status"));
    } catch (error) {
      setModelMessage(typeof error === "string" ? error : "无法开始下载，请重试。");
    } finally {
      setStartingDownload(false);
    }
  }

  async function readClipboard() {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find(value => allowedImages.includes(value));
        if (type) {
          acceptImage(await item.getType(type));
          return;
        }
      }
      setMessage("剪贴板中没有图片。请先截取公式。");
    } catch {
      setMessage("无法直接读取剪贴板。请在截图区按 Ctrl+V，或选择图片文件。");
    }
  }

  function abort() {
    started.current = false;
    worker.current?.terminate();
    worker.current = null;
    setStatus(idle);
    setMessage("识别已取消。");
  }

  function recognize() {
    if (!image || started.current || (desktop && !localReady)) return;
    const request: FormulaOcrRequest = { image: image.data, useLocalAssets: desktop };
    started.current = true;
    recognized.current = onRecognized;
    setStatus({ phase: "loading", received: 0 });
    setMessage("");
    try {
      if (worker.current) {
        worker.current.postMessage(request);
        return;
      }
      const task = new Worker(new URL("./formula-ocr-worker.ts", import.meta.url), { type: "module" });
      worker.current = task;
      task.addEventListener("message", ({ data }: MessageEvent<FormulaOcrMessage>) => {
        if (worker.current !== task) return;
        if (data.type === "download") {
          setStatus({ phase: "loading", received: data.received });
          return;
        }
        if (data.type === "recognizing") {
          setStatus({ phase: "recognizing", received: ocrSize });
          return;
        }
        started.current = false;
        if (data.type === "error") {
          setStatus(idle);
          if (data.modelUnavailable) {
            setLocalReady(false);
            setModelMessage(data.message);
          } else {
            setMessage(data.message);
          }
          return;
        }
        setStatus({ phase: "done", received: ocrSize });
        setMessage(recognized.current(data.latex) ? "识别结果已填入公式编辑器。" : "识别结果已填入，请校对源码中无法渲染的部分。");
        if (!desktop) void formulaModelCached().then(setCached);
      });
      task.addEventListener("error", () => {
        if (worker.current !== task) return;
        task.terminate();
        worker.current = null;
        started.current = false;
        setStatus(idle);
        setMessage("无法启动识别组件，请重新打开公式页后重试。");
      });
      task.postMessage(request);
    } catch {
      started.current = false;
      setStatus(idle);
      setMessage("无法启动识别组件。请在新版桌面程序或支持 WebAssembly 的浏览器中使用。");
    }
  }

  const progress = Math.min(100, Math.floor(100 * status.received / ocrSize));
  return (
    <section className={styles.ocrPanel} aria-label="截图识别">
      <div className={styles.ocrInput}>
        <div className={styles.ocrDrop} data-dragging={dragging} tabIndex={0} aria-label="公式截图区域"
          onDragOver={event => {
            event.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) acceptImage(file);
          }}>
          {image ? <div className={styles.ocrImage}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.url} alt="待识别的公式截图" draggable={false} />
          </div> : <p>按 Ctrl+V 粘贴，或拖入公式截图。</p>}
        </div>
        <input ref={input} type="file" hidden accept={allowedImages.join(",")} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) acceptImage(file);
        }} />
        <div className={styles.ocrActions}>
          <button className="button secondary" type="button" disabled={busy} onClick={() => void readClipboard()}><ClipboardPaste size={16} aria-hidden="true" /> 粘贴截图</button>
          <button className="button secondary" type="button" disabled={busy} onClick={() => input.current?.click()}><ImagePlus size={16} aria-hidden="true" /> 选择图片</button>
          {busy ? <button className="quiet" type="button" onClick={abort}>取消识别</button>
            : desktop && !localReady ? <button className="button primary" type="button"
              disabled={downloading} onClick={() => void startDownload()}>
              <Download size={16} aria-hidden="true" /> {downloading ? "正在准备模型…" : transfer.phase === "failed"
                ? "重试下载" : "下载并启用模型（约 " + modelMegabytes + " MB）"}
            </button> : <button className="button primary" type="button" disabled={!image} onClick={recognize}>
              <ScanLine size={16} aria-hidden="true" /> {desktop || localReady || cached || status.phase === "done" ? "识别公式" : "下载模型并识别"}
            </button>}
        </div>
        {desktop ? <>
          {transfer.phase === "downloading" && <div className={styles.ocrProgress}>
            <progress value={transfer.bytes} max={ocrAssets.model.bytes} aria-label="模型下载进度" />
            <span>{(transfer.bytes / 1_000_000).toFixed(1)} / {modelMegabytes} MB</span>
          </div>}
          <p className={styles.ocrHint} role="status">{transfer.phase === "verifying" ? "下载完成，正在校验并启用…"
            : downloading ? "正在后台下载模型，可以切到其他工具。"
              : localReady ? "模型已就绪，可离线识别。" : "首次使用需要下载公式识别模型。"}</p>
          {(modelMessage || transfer.phase === "failed") && <p className={styles.ocrHint} role="alert">
            {modelMessage || (transfer.phase === "failed" && transfer.message)}
          </p>}
        </> : <p className={styles.ocrHint}>{localReady || cached
          ? "识别组件已就绪，可离线识别。"
          : "首次识别需下载约 " + Math.round(ocrSize / 1_000_000) + " MB，截图在本机处理。"}</p>}
        {!desktop && status.phase === "loading" && (
          <div className={styles.ocrProgress}>
            <progress value={progress} max={100} aria-label="准备识别组件" />
            <span>{progress < 100 ? "准备识别组件 " + progress + "%" : "正在加载模型…"}</span>
          </div>
        )}
        {busy && <p className={styles.ocrHint} role="status">识别中…</p>}
        {message && <p className={styles.ocrHint} role="status">{message}</p>}
      </div>
    </section>
  );
}

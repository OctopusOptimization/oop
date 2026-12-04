import { invoke, isTauri } from "@tauri-apps/api/core";
import { identify, type LookupResult } from "./references";

export async function lookupReferenceRequest(raw: string): Promise<LookupResult> {
  const { kind, value } = identify(raw);
  if (isTauri()) {
    try {
      return await invoke<LookupResult>("reference_lookup", { raw, kind, value });
    } catch (error) {
      return { kind, message: typeof error === "string" ? error : "检索失败，可以重试。" };
    }
  }
  const signal = AbortSignal.timeout(25000);
  try {
    const response = await fetch("/api/lookup", {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: raw,
      signal,
    });
    if (response.status === 404) return { kind, message: "当前预览未接入文献检索服务。" };
    const retryable = response.status === 429 || response.status >= 500;
    if (!response.headers.get("content-type")?.includes("application/json")) {
      return { kind, retryable, message: "文献检索服务暂时不可用，可以重试。" };
    }
    const data = await response.json() as LookupResult;
    return response.ok ? data : { kind, retryable, message: data.message || "检索失败，可以重试。" };
  } catch {
    return { kind, retryable: true, message: signal.aborted ? "检索请求超时，可以重试。" : "无法连接文献检索服务，可以重试。" };
  }
}

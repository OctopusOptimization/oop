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
  const response = await fetch("/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
    body: raw,
    signal: AbortSignal.timeout(25000),
  });
  const data = await response.json() as LookupResult;
  return response.ok ? data : { kind, message: data.message || "检索失败，可以重试。" };
}

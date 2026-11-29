import { invoke, isTauri } from "@tauri-apps/api/core";

const scholarEndpoint = "/api/journals/easyscholar";
type ScholarAction =
  | { action: "lookup"; title: string }
  | { action: "save"; key: string }
  | { action: "disable" | "reset" };

async function journalRequest(
  path: string,
  command: string,
  args: Record<string, unknown>,
  options: RequestInit,
  toResponse: (data: unknown) => unknown = data => data,
): Promise<Response> {
  if (!isTauri()) return fetch(path, options);

  try {
    options.signal?.throwIfAborted();
    const data = await invoke(command, args);
    options.signal?.throwIfAborted();
    return Response.json(toResponse(data));
  } catch (error) {
    options.signal?.throwIfAborted();
    if (typeof error === "string") return Response.json({ message: error }, { status: 400 });
    throw error;
  }
}

export function searchJournalsRequest(query: string, signal: AbortSignal) {
  return journalRequest(
    `/api/journals?${new URLSearchParams({ q: query })}`,
    "journal_search",
    { query },
    { signal },
    journals => ({ journals }),
  );
}

export function jcrRequest(query: string, signal: AbortSignal) {
  return journalRequest(
    `/api/journals/jcr?${query}`,
    "journal_jcr",
    { issns: new URLSearchParams(query).getAll("issn") },
    { signal },
  );
}

export function readScholarSettings(signal: AbortSignal) {
  return journalRequest(scholarEndpoint, "easy_scholar_settings", {}, { signal });
}

export function scholarRequest(request: ScholarAction, signal: AbortSignal) {
  return journalRequest(scholarEndpoint, "easy_scholar_action", { request }, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
}

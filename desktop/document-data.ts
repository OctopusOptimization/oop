import { invoke } from "@tauri-apps/api/core";

export type Draft = { title: string; body: string };
export type ProjectDocument = Draft & { id: string; archived: boolean; projectName: string };
export type DocumentSummary = Pick<ProjectDocument, "id" | "title">;
type SaveState = "saved" | "pending" | "saving" | "error";

type DocumentListData = { value?: DocumentSummary[]; reading?: Promise<void>; revision: number };
const lists = new Map<string, DocumentListData>();
const listEvents = new EventTarget();
const recentDocuments = new Map<string, ProjectDocument>();
const documentReads = new Map<string, Promise<ProjectDocument>>();
const documentKey = (projectId: string, documentId: string) => projectId + "/" + documentId;
let captureActiveDocument: (() => void) | undefined;

export const getDocumentList = (projectId: string) => lists.get(projectId)?.value;
export function subscribeDocumentList(projectId: string, listener: () => void) {
  listEvents.addEventListener(projectId, listener);
  return () => listEvents.removeEventListener(projectId, listener);
}

export function listDocuments(projectId: string) {
  let list = lists.get(projectId);
  if (!list) {
    list = { revision: 0 };
    lists.set(projectId, list);
  }
  if (list.value) return Promise.resolve();
  const entry = list;
  async function load() {
    for (;;) {
      const revision = entry.revision;
      const docs = await invoke<DocumentSummary[]>("list_project_documents", { projectId });
      if (revision !== entry.revision) continue;
      entry.value = docs;
      listEvents.dispatchEvent(new Event(projectId));
      return;
    }
  }
  entry.reading ??= load().finally(() => { entry.reading = undefined; });
  return entry.reading;
}

function updateDocumentList(projectId: string, summary: DocumentSummary) {
  const list = lists.get(projectId);
  if (!list) return;
  list.revision++;
  if (!list.value) return;
  const first = list.value[0];
  if (first?.id === summary.id && first.title === summary.title) return;
  list.value = [summary, ...list.value.filter(doc => doc.id !== summary.id)];
  listEvents.dispatchEvent(new Event(projectId));
}

function rememberDocument(key: string, document: ProjectDocument) {
  recentDocuments.delete(key);
  recentDocuments.set(key, document);
  if (recentDocuments.size > 16) recentDocuments.delete(recentDocuments.keys().next().value!);
  return document;
}

export const getDocument = (projectId: string, documentId: string) => recentDocuments.get(documentKey(projectId, documentId));

export function readDocument(projectId: string, documentId: string) {
  const key = documentKey(projectId, documentId);
  const cached = recentDocuments.get(key);
  if (cached) return Promise.resolve(rememberDocument(key, cached));
  const inProgress = documentReads.get(key);
  if (inProgress) return inProgress;
  const reading = invoke<ProjectDocument>("read_project_document", { projectId, documentId })
    .then(document => rememberDocument(key, document)).finally(() => { documentReads.delete(key); });
  documentReads.set(key, reading);
  return reading;
}

export async function createDocument(projectId: string, draft: Draft) {
  const id = await invoke<string>("create_project_document", { projectId, ...draft });
  updateDocumentList(projectId, { id, title: draft.title.trim() });
  return id;
}

export function registerDocumentInput(capture: () => void) {
  captureActiveDocument = capture;
  return () => { if (captureActiveDocument === capture) captureActiveDocument = undefined; };
}
export const exportDocument = (projectId: string, documentId: string, withImages: boolean) =>
  invoke<string>("export_project_document", { projectId, documentId, withImages });
export const attachImage = async (projectId: string, documentId: string, file: File) =>
  invoke<string>("attach_project_image", await file.arrayBuffer(),
    { headers: { "x-oop-project": projectId, "x-oop-document": documentId } });

export function documentLink(projectId: string, documentId?: string) {
  return "/projects/" + projectId + "/documents" + (documentId ? "/" + documentId : "");
}

type Pending = { projectId: string; draft: Draft; recovery: boolean };
const pending = new Map<string, Pending>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Map<string, Promise<void>>();
const states = new Map<string, SaveState>();
const events = new EventTarget();
const key = (id: string) => "oop.document-draft." + id;

function setState(id: string, state: SaveState) {
  states.set(id, state);
  events.dispatchEvent(new Event(id));
}
export const saveState = (id: string) => states.get(id) ?? "saved";
export function subscribeToSave(id: string, update: () => void) {
  events.addEventListener(id, update);
  return () => events.removeEventListener(id, update);
}

export function recoveredDraft(projectId: string, id: string): Draft | undefined {
  const current = pending.get(id);
  if (current?.projectId === projectId) return current.draft;
  try {
    const draft = JSON.parse(localStorage.getItem(key(id)) ?? "null") as Draft | null;
    if (draft && typeof draft.title === "string" && typeof draft.body === "string") return draft;
  } catch {}
}

export function queueDocumentSave(projectId: string, id: string, draft: Draft) {
  let recovery = false;
  try {
    localStorage.setItem(key(id), JSON.stringify(draft));
    recovery = true;
  } catch {}
  pending.set(id, { projectId, draft, recovery });
  setState(id, "pending");
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => void flushDocument(id).catch(() => {}), 450));
}

export function flushDocument(id: string): Promise<void> {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const running = inFlight.get(id);
  if (running) return running;
  const save = async () => {
    for (;;) {
      const current = pending.get(id);
      if (!current) return;
      setState(id, "saving");
      try {
        await invoke("save_project_document", { projectId: current.projectId, documentId: id, ...current.draft });
      } catch (error) {
        if (pending.get(id) !== current) continue;
        setState(id, "error");
        throw error;
      }
      const title = current.draft.title.trim();
      const document = getDocument(current.projectId, id);
      if (document) rememberDocument(documentKey(current.projectId, id), { ...document, ...current.draft, title });
      updateDocumentList(current.projectId, { id, title });
      if (pending.get(id) !== current) continue;
      pending.delete(id);
      try { localStorage.removeItem(key(id)); } catch {}
      setState(id, "saved");
    }
  };
  const operation = save().finally(() => inFlight.delete(id));
  inFlight.set(id, operation);
  return operation;
}

// The WebView profile is inside OOP's data directory. A failed SQLite write can be retried from its recovery copy.
export async function canCloseDocuments() {
  captureActiveDocument?.();
  await Promise.allSettled([...pending.keys()].map(flushDocument));
  return [...pending.values()].every(item => item.recovery);
}

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Download, FileText, ImagePlus, ListPlus, Plus } from "lucide-react";
import type Vditor from "vditor";
import {
  attachImage, createDocument, documentLink, exportDocument, flushDocument, listDocuments, queueDocumentSave,
  getDocument, getDocumentList, readDocument, recoveredDraft, registerDocumentInput, saveState, subscribeDocumentList,
  subscribeToSave, type Draft, type ProjectDocument,
} from "./document-data";
import { getProjects, subscribeProjects } from "./project-data";
import { navigateToTool } from "./navigation";
import "./documents.css";

const templates = [
  { name: "空白文档", body: "" },
  { name: "实验记录", body: "## 实验目的\n\n## 数据与参数\n\n## 实验结果\n\n## 异常与分析\n\n## 下一步\n" },
  { name: "论文提纲", body: "## 研究问题\n\n## 主要贡献\n\n## 方法\n\n## 实验\n\n## 结论\n" },
  { name: "审稿回复", body: "## 审稿人 1\n\n### 原始意见\n\n### 回复\n\n### 修改位置\n" },
] as const;
const statusText = { saved: "已保存", pending: "等待保存", saving: "保存中…", error: "保存失败" };

function message(error: unknown) {
  return typeof error === "string" ? error : "无法完成文档操作，请重试。";
}

async function loadMarkdownEditor() {
  const editor = await import("./markdown-editor");
  await editor.prepareMarkdownEditor();
  return editor;
}

export function DocumentList({ projectId, archived, recent = false }: {
  projectId: string; archived: boolean; recent?: boolean;
}) {
  const documents = useSyncExternalStore(
    listener => subscribeDocumentList(projectId, listener), () => getDocumentList(projectId),
  );
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [template, setTemplate] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    void listDocuments(projectId).catch(error => { if (current) setError(message(error)); });
    return () => { current = false; };
  }, [projectId, refresh]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const selected = templates[template];
      const id = await createDocument(projectId, { title: selected.name, body: selected.body });
      navigateToTool(new URL(documentLink(projectId, id), location.href));
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  const visible = recent ? documents?.slice(0, 5) : documents?.filter(document =>
    document.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <section className="research-panel" aria-label={recent ? "最近编辑文档" : "项目文档"}>
    <h2>{recent ? "最近编辑文档" : "项目文档"}</h2>
    {!recent && <div className="document-list-actions">
      <input type="search" aria-label="搜索文档标题" placeholder="搜索文档标题" value={query}
        onChange={event => setQuery(event.target.value)} />
      {!archived && <form onSubmit={event => void create(event)}>
        <select aria-label="文档模板" value={template} onChange={event => setTemplate(Number(event.target.value))}>
          {templates.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}
        </select>
        <button type="submit" className="button primary" disabled={busy}><Plus size={16} /> {busy ? "创建中…" : "新建文档"}</button>
      </form>}
    </div>}
    {error && <p className="research-error" role="alert">{error} {!documents && <button type="button" className="quiet"
      onClick={() => { setError(""); setRefresh(value => value + 1); }}>重试</button>}</p>}
    {!documents && !error && <p className="research-empty">正在读取文档…</p>}
    {visible && <ul className="research-list">{visible.map(document => <li key={document.id}>
      <Link className="document-list-link" href={documentLink(projectId, document.id)}
        onPointerDown={() => {
          void readDocument(projectId, document.id).catch(() => {});
          void loadMarkdownEditor().catch(() => {});
        }}>
        <FileText size={17} aria-hidden="true" /><span>{document.title}</span>
      </Link>
    </li>)}</ul>}
    {visible?.length === 0 && <p className="research-empty">{query.trim() ? "没有匹配的文档。" : "这个项目还没有文档。"}</p>}
  </section>;
}

function DocumentEditor({ projectId, document, onSelection }: {
  projectId: string; document: ProjectDocument; onSelection: (excerpt: string) => void;
}) {
  const { id, archived } = document;
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Vditor | null>(null);
  const capture = useRef<(() => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [initialDraft] = useState(() => archived ? document : recoveredDraft(projectId, id) ?? document);
  const draft = useRef<Draft>(initialDraft);
  const [title, setTitle] = useState(initialDraft.title);
  const [selection, setSelection] = useState("");
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const busyImage = useRef(false);
  const [addingImage, setAddingImage] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const status = useSyncExternalStore(listener => subscribeToSave(id, listener), () => saveState(id));

  const edit = useCallback((next: Draft) => {
    draft.current = next;
    queueDocumentSave(projectId, id, next);
  }, [projectId, id]);

  useEffect(() => {
    if (archived) return;
    const recovered = recoveredDraft(projectId, id);
    if (recovered) queueDocumentSave(projectId, id, recovered);
  }, [projectId, id, archived]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    let baseline = "";
    let destroy: (() => void) | undefined;
    const input = (body: string) => {
      if (disposed || archived || body === baseline) return;
      baseline = body;
      edit({ ...draft.current, body });
    };
    const sync = () => { if (editor.current) input(editor.current.getValue()); };
    const unregister = archived ? undefined : registerDocumentInput(sync);
    void loadMarkdownEditor().then(module => {
      if (disposed) return;
      destroy = module.mountMarkdownEditor(element, draft.current.body, archived, {
        ready: instance => {
          editor.current = instance;
          capture.current = sync;
          baseline = instance.getValue();
          setReady(true);
        },
        input,
        select: setSelection,
      });
    }).catch(() => { if (!disposed) setLoadError(true); });
    return () => {
      sync();
      disposed = true;
      unregister?.();
      capture.current = null;
      editor.current = null;
      destroy?.();
    };
  }, [archived, retry, edit]);

  async function save() {
    setFeedback("");
    capture.current?.();
    try { await flushDocument(id); } catch (error) { setFeedback(message(error)); }
  }

  async function addImage(file: File) {
    const instance = editor.current;
    if (!instance || busyImage.current || archived) return;
    if (file.size > 8 * 1024 * 1024) { setFeedback("请选择 8 MB 以内的图片。"); return; }
    busyImage.current = true;
    setFeedback("");
    setAddingImage(true);
    try {
      const path = await attachImage(projectId, id, file);
      if (editor.current !== instance) return;
      instance.insertMD("\n![](" + path + ")\n");
      capture.current?.();
    } catch (error) { setFeedback(message(error)); }
    finally {
      busyImage.current = false;
      setAddingImage(false);
    }
  }

  async function download(withImages: boolean) {
    if (exporting) return;
    setExporting(true);
    setFeedback("");
    try {
      if (!archived) {
        capture.current?.();
        await flushDocument(id);
      }
      const filename = await exportDocument(projectId, id, withImages);
      setFeedback("已保存到 data\\downloads\\" + filename);
    } catch (error) { setFeedback(message(error)); }
    finally { setExporting(false); }
  }

  return <>
    <nav className="document-breadcrumb" aria-label="项目文档导航">
      <Link className="research-back" href={documentLink(projectId)}><ArrowLeft size={16} /> {document.projectName}的文档</Link>
    </nav>
    <div className="document-titlebar">
      <input className="document-title" aria-label="文档标题" value={title} maxLength={160}
        readOnly={archived} onChange={event => {
          const title = event.target.value;
          setTitle(title);
          edit({ ...draft.current, title });
        }} />
      <span className="document-save-state" role="status">{archived ? "归档项目" : statusText[status]}</span>
      {!archived && <button type="button" className="button secondary" disabled={addingImage || status === "saved" || status === "saving"}
        onClick={() => void save()}>{status === "error" ? "重试保存" : "保存"}</button>}
    </div>
    <div className="document-toolbar">
      <div className="research-actions">
        {!archived && <>
          <input ref={fileInput} hidden type="file" aria-label="选择图片附件" accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void addImage(file); }} />
          <button type="button" className="button secondary" disabled={!ready || addingImage}
            onMouseDown={event => event.preventDefault()} onClick={() => fileInput.current?.click()}>
            <ImagePlus size={16} /> {addingImage ? "添加中…" : "插入图片"}
          </button>
          <button type="button" className="button secondary" disabled={!selection || addingImage}
            onMouseDown={event => event.preventDefault()} onClick={() => onSelection(selection)}><ListPlus size={16} /> 从选中文字创建任务</button>
        </>}
        <button type="button" className="button secondary" disabled={addingImage || exporting} onClick={() => void download(false)}>
          <Download size={16} /> 导出 .md
        </button>
        <button type="button" className="button secondary" disabled={addingImage || exporting} onClick={() => void download(true)}>导出含附件 ZIP</button>
      </div>
    </div>
    {feedback && <p className="document-feedback" role="status">{feedback}</p>}
    <div className="document-workspace" onPasteCapture={event => {
      if (archived) return;
      const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith("image/"));
      if (file) { event.preventDefault(); event.stopPropagation(); void addImage(file); }
    }}>
      {!ready && (loadError
        ? <p className="research-error" role="alert">无法加载 Markdown 编辑器。 <button type="button" className="quiet"
          onClick={() => { setLoadError(false); setRetry(value => value + 1); }}>重试</button></p>
        : <p className="document-editor-loading" role="status">正在打开 Markdown 编辑器…</p>)}
      <div className="document-editor-host" ref={host} aria-hidden={!ready} />
    </div>
  </>;
}

export function ProjectDocumentEditor({ projectId, documentId, onSelection }: {
  projectId: string; documentId: string; onSelection: (excerpt: string) => void;
}) {
  const [document, setDocument] = useState(() => getDocument(projectId, documentId));
  const project = useSyncExternalStore(subscribeProjects, () => getProjects()?.projects.find(item => item.id === projectId));
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void loadMarkdownEditor().catch(() => {});
    void readDocument(projectId, documentId).then(value => { if (current) setDocument(value); })
      .catch(error => { if (current) setError(message(error)); });
    return () => { current = false; };
  }, [projectId, documentId]);
  if (error) return <p className="research-error" role="alert">{error} <Link href={documentLink(projectId)}>返回项目文档</Link></p>;
  if (!document) return <p className="research-empty" role="status">正在读取文档…</p>;
  return <DocumentEditor projectId={projectId}
    document={project ? { ...document, archived: project.archived, projectName: project.name } : document}
    onSelection={onSelection} />;
}

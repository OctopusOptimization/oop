"use client";

import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Check, ChevronDown, CircleHelp, Copy, Download, LoaderCircle, Search, Trash2, X,
} from "lucide-react";
import { StudioHeader } from "../components/studio-header";
import { defaultFormat, formats, formatReferences, type Format, type Output } from "../lib/formats";
import { downloadText } from "../lib/download-text";
import { lookupReferenceRequest } from "../lib/reference-api";
import {
  authorLabel, batchLimit, exampleLines, exampleList, identify, labels,
  nameFromString, splitInput, textDate, yearOf,
  type InputMode, type LookupResult, type Reference,
} from "../lib/references";

type Entry = {
  id: string;
  raw: string;
  state: "draft" | "queued" | "done";
  result?: LookupResult;
};

const typeLabels: Record<string, string> = {
  "article-journal": "期刊论文", "paper-conference": "会议论文", article: "预印本",
  book: "图书", chapter: "书籍章节", thesis: "学位论文", report: "报告",
  webpage: "网页", "article-newspaper": "报纸文章", dataset: "数据集", document: "其他",
};

function ButtonIcon({ children }: { children: ReactNode }) {
  return <span className="button-icon" aria-hidden="true">{children}</span>;
}

function describe(item?: Reference) {
  return item ? [authorLabel(item), yearOf(item), item["container-title"], item.DOI ? "DOI " + item.DOI : null].filter(Boolean).join(" · ") : "";
}

function titleFor(entry: Entry) {
  if (entry.result?.item) return entry.result.item.title;
  return entry.raw;
}

function makeEntries(raws: string[], state: Entry["state"]): Entry[] {
  return raws.map(raw => ({ id: crypto.randomUUID(), raw, state }));
}

export default function CitationStudio() {
  const [mode, setMode] = useState<InputMode>("lines");
  const [input, setInput] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [preparedInput, setPreparedInput] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{ input: string; mode: InputMode } | null>(null);
  const [format, setFormat] = useState<Format>(defaultFormat);
  const [formatted, setFormatted] = useState<Output & { items: Reference[]; format: Format }>();
  const [formatError, setFormatError] = useState(false);
  const [formatRetry, setFormatRetry] = useState(0);
  const [note, setNote] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reviewRef = useRef<HTMLElement>(null);

  const raws = useMemo(() => splitInput(input, mode), [input, mode]);
  const items = useMemo(() => entries.flatMap(entry => entry.result?.item ? [entry.result.item] : []), [entries]);
  const draft = mode === "list" && preparedInput === input && entries.some(entry => entry.state === "draft");
  const sourceChanged = !draft && entries.length > 0 && (
    !submitted || submitted.input !== input || submitted.mode !== mode
  );
  const overLimit = !draft && raws.length > batchLimit;
  const unresolved = entries.filter(entry => entry.state === "done" && !entry.result?.item).length;
  const finished = entries.filter(entry => entry.state === "done").length;
  const ready = formatted?.items === items && formatted.format === format;
  const output = ready && !sourceChanged ? formatted : undefined;
  const canSearch = !busy && !overLimit && (draft ? entries.some(entry => entry.raw.trim()) : raws.length > 0);
  const needsReview = entries.length > 0 && !draft;
  let previewMessage = "等待文献导入";
  if (sourceChanged) previewMessage = "输入已修改，请重新检索";
  else if (items.length) previewMessage = formatError ? "引文样式加载失败" : "正在格式化";
  else if (busy) previewMessage = "正在检索文献";
  else if (needsReview) previewMessage = "暂无可导出的文献";

  useEffect(() => {
    if (!items.length || sourceChanged) return;
    let current = true;
    formatReferences(items, format).then(value => {
      if (current) {
        setFormatted({ ...value, items, format });
        setFormatError(false);
      }
    }).catch(() => { if (current) setFormatError(true); });
    return () => { current = false; };
  }, [items, format, formatRetry, sourceChanged]);

  function reset() {
    setInput("");
    setEntries([]);
    setPreparedInput(null);
    setSubmitted(null);
    setExpanded(null);
    setNote("");
    setFormatError(false);
    inputRef.current?.focus();
  }

  function changeSource(value: string, nextMode: InputMode) {
    if (value === input && nextMode === mode) return;
    if (draft) setEntries([]);
    setInput(value);
    setMode(nextMode);
    setPreparedInput(null);
    setNote("");
  }

  async function fetchEntry(entry: Entry) {
    let result: LookupResult;
    try {
      result = await lookupReferenceRequest(entry.raw);
    } catch {
      result = { kind: identify(entry.raw).kind, message: "连接失败或请求超时，可以重试。" };
    }
    setEntries(current => current.map(row => row.id === entry.id ? { ...row, state: "done", result } : row));
  }

  async function run(queued: Entry[]) {
    if (!queued.length) return;
    setSubmitted({ input, mode });
    setEntries(queued);
    setExpanded(null);
    setFormatError(false);
    setNote("");
    setBusy(true);
    let next = 0;
    const runners = Array.from({ length: Math.min(3, queued.length) }, async () => {
      while (next < queued.length) await fetchEntry(queued[next++]);
    });
    await Promise.all(runners);
    setBusy(false);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSearch) return;
    if (draft) {
      const queued = entries.filter(entry => entry.raw.trim()).map(entry => ({ ...entry, raw: entry.raw.trim(), state: "queued" as const }));
      if (queued.length) void run(queued);
      return;
    }
    if (mode === "list") {
      setEntries(makeEntries(raws, "draft"));
      setPreparedInput(input);
      setSubmitted(null);
      setExpanded(null);
      setNote("");
      requestAnimationFrame(() => {
        reviewRef.current?.focus({ preventScroll: true });
        reviewRef.current?.scrollIntoView({ block: "start" });
      });
    } else void run(makeEntries(raws, "queued"));
  }

  async function retry(entry: Entry) {
    setEntries(current => current.map(row => row.id === entry.id ? { ...row, state: "queued" } : row));
    await fetchEntry(entry);
  }

  function select(entry: Entry, item: Reference) {
    setFormatError(false);
    setEntries(current => current.map(row => row.id === entry.id ? {
      ...row, state: "done", result: { kind: identify(row.raw).kind, ...row.result, item, message: undefined },
    } : row));
    setExpanded(null);
  }

  async function copyOutput() {
    if (!output?.text) return;
    try {
      if (output.html && typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({
            "text/plain": new Blob([output.text], { type: "text/plain" }),
            "text/html": new Blob([output.html], { type: "text/html" }),
          })]);
        } catch {
          await navigator.clipboard.writeText(output.text);
        }
      } else await navigator.clipboard.writeText(output.text);
      setNote("已复制到剪贴板。");
    } catch {
      setNote("无法访问剪贴板，可选中文字复制或下载。");
    }
  }

  function changeFormat(value: string) {
    const next = formats.find(style => style.id === value);
    if (next) { setFormat(next); setFormatError(false); setNote(""); }
  }

  return (
    <>
      <StudioHeader active="citations" />

      <main className="frame main">
        <section className="tool-intro citation-intro" aria-labelledby="citation-title">
          <div>
            <h1 id="citation-title">引文生成</h1>
            <p>按 DOI 或文献标题检索，也可导入整份参考文献。</p>
          </div>
          <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setShowHelp(true)}>
            <ButtonIcon><CircleHelp size={17} /></ButtonIcon>使用说明
          </button>
        </section>

        <div className="workspace">
          <section className="panel import-panel" id="citation-import" aria-labelledby="input-title" tabIndex={-1}>
            <div className="panel-head">
              <h2 id="input-title">原始文献</h2>
              <button type="button" className="quiet accent" disabled={busy} onClick={() => {
                changeSource(mode === "lines" ? exampleLines : exampleList, mode);
                inputRef.current?.focus();
              }}>
                载入示例
              </button>
            </div>

            <form onSubmit={submit} className="input-form" id="citation-input-form">
              <div className="segments" role="group" aria-label="输入模式">
                <button type="button" aria-pressed={mode === "lines"} disabled={busy} onClick={() => changeSource(input, "lines")}>
                  每行一条
                </button>
                <button type="button" aria-pressed={mode === "list"} disabled={busy} onClick={() => changeSource(input, "list")}>
                  整份列表
                </button>
              </div>
              <textarea
                ref={inputRef}
                aria-label={mode === "lines" ? "每行粘贴一条文献" : "粘贴整份参考文献列表"}
                aria-describedby="input-hint"
                className="source-input"
                spellCheck={false}
                disabled={busy}
                value={input}
                maxLength={150000}
                placeholder={mode === "lines" ? "粘贴 DOI、网址或文献标题\n\n例如 10.1038/nature14539" : "粘贴整份参考文献列表\n\n[1] LeCun Y, Bengio Y, Hinton G. Deep learning.\n    Nature, 2015, 521: 436–444.\n[2] …"}
                onChange={event => changeSource(event.target.value, mode)}
              />
              <div className="input-meta" id="input-hint">
                <span>{overLimit ? "请减少条目后再检索。" : mode === "lines" ? "支持混合粘贴标识符、网址和标题。" : "支持编号、空行分段和跨行条目。"}</span>
                <span className={raws.length > batchLimit && !draft ? "too-many" : ""}>{draft ? entries.length : raws.length} / {batchLimit} 条</span>
              </div>

              <div className="input-actions">
                <button className="quiet" type="button" disabled={busy || (!input && !entries.length)} onClick={reset}>
                  清空
                </button>
                <button className="button primary" type="submit" disabled={!canSearch}>
                  <ButtonIcon>{busy ? <LoaderCircle className="spin" size={16} /> : <Search size={16} />}</ButtonIcon>
                  {busy ? "正在检索" : draft ? "检索分段" : mode === "list" ? "预览拆分" : "检索文献"}
                </button>
              </div>
            </form>
          </section>

          <section className="panel review" id="citation-review" aria-labelledby="review-title" ref={reviewRef} tabIndex={-1}>
            <div className="panel-head">
              <h2 id="review-title">{draft ? "拆分预览" : "文献核对"}</h2>
              {draft ? <span className="subtle count-label">可修改或删除条目</span> :
                entries.length > 0 && <span className="subtle count-label">{sourceChanged ? "上次结果" : busy ? "已处理 " + finished + " / " + entries.length + " 条" : items.length + " 条已匹配" + (unresolved ? " · " + unresolved + " 条待核对" : "")}</span>}
            </div>
            {!entries.length && <p className="empty-review">检索后可查看题录、选择候选文献或手动补录。</p>}
            {entries.length > 0 && <ol className="entries">
              {entries.map((entry, index) => {
                const item = entry.result?.item;
                const candidates = entry.result?.candidates ?? [];
                const processing = entry.state === "queued";
                const kind = entry.result?.kind ?? identify(entry.raw).kind;
                return <li key={entry.id} className="entry">
                  <div className="entry-body">
                    <span className="entry-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    {entry.state === "draft"
                      ? <textarea aria-label={"第 " + (index + 1) + " 条原文"} value={entry.raw} onChange={event =>
                        setEntries(current => current.map(row => row.id === entry.id ? { ...row, raw: event.target.value } : row))
                      } />
                      : <div className="entry-content">
                        <div className="entry-status">
                          <span className="kind">{labels[kind]}</span>
                          <span className={"status " + (item ? "success" : processing ? "pending" : "review-needed")}>
                            {item ? <Check size={13} aria-hidden="true" /> : processing ? <LoaderCircle className="spin" size={12} aria-hidden="true" /> : null}
                            {item ? "可导出" : processing ? "检索中" : candidates.length ? "待选择" : "待补录"}
                          </span>
                          {entry.result?.source && <span className="source-label">{entry.result.source}</span>}
                        </div>
                        <h3>{titleFor(entry)}</h3>
                        {describe(item) && <p className="entry-meta">{describe(item)}</p>}
                        {entry.result?.message && <p className="entry-meta">{entry.result.message}</p>}
                        {item && item.title !== entry.raw && <details className="original"><summary>原始输入</summary><p>{entry.raw}</p></details>}
                      </div>}
                    <div className="entry-actions">
                      {entry.state === "done" && <>
                        {candidates.length > 0
                          ? <button className="quiet accent" type="button" aria-expanded={expanded === entry.id} onClick={() => setExpanded(expanded === entry.id ? null : entry.id)}>候选 {candidates.length}</button>
                          : !item && <button className="quiet accent" type="button" onClick={() => void retry(entry)}>重试</button>}
                        <button className="quiet" type="button" onClick={() => setEditing(entry)}>
                          {item ? "编辑" : "补录"}
                        </button>
                      </>}
                      {!processing && <button className="icon-only quiet" type="button" aria-label={"删除第 " + (index + 1) + " 条"} onClick={() => {
                        setEntries(current => current.filter(row => row.id !== entry.id));
                        setExpanded(null);
                      }}><Trash2 size={16} /></button>}
                    </div>
                  </div>
                  {expanded === entry.id && <ul className="candidates">
                    {candidates.map(candidate => <li key={candidate.id}>
                      <div><strong>{candidate.title}</strong><p>{describe(candidate)}</p></div>
                      <button className="button secondary" type="button" onClick={() => select(entry, candidate)}>选用</button>
                    </li>)}
                  </ul>}
                </li>;
              })}
            </ol>}
            {draft && <div className="review-actions">
              <button className="button primary" type="submit" form="citation-input-form" disabled={!canSearch}>
                检索分段
              </button>
            </div>}
          </section>

          <section className="panel export-panel" id="citation-export" aria-labelledby="output-title" tabIndex={-1}>
            <div className="panel-head">
              <h2 id="output-title">引文预览</h2>
              {(output?.text || busy) && <span className="subtle count-label">
                {busy ? "已处理 " + finished + " / " + entries.length + " 条" : items.length + " 条可导出"}
              </span>}
            </div>
            <div className="output-form">
              <label className="select-field">
                <span>引文格式</span>
                <span className="select-wrap">
                  <select value={format.id} onChange={event => changeFormat(event.target.value)}>
                    {formats.map(style => <option key={style.id} value={style.id}>{style.label}</option>)}
                  </select>
                  <ChevronDown size={16} aria-hidden="true" />
                </span>
              </label>
              <div className={"output-preview" + (output ? " has-output" : "")} aria-live="polite">
                {output?.text ? (format.id === "bibtex"
                  ? <pre className="bib-output">{output.text}</pre>
                  : <div className="bibliography" dangerouslySetInnerHTML={{ __html: output.html ?? "" }} />)
                  : <div className="empty-preview">
                    <strong>{previewMessage}</strong>
                    {!sourceChanged && items.length > 0 && formatError
                      ? <button className="quiet accent" type="button" onClick={() => { setFormatError(false); setFormatRetry(value => value + 1); }}>重试加载</button>
                      : !sourceChanged && !items.length && !busy && needsReview && <span>在文献核对中选择候选文献或补录题录。</span>}
                  </div>}
              </div>
              {output?.text && (busy || unresolved > 0) && <p className="export-status" role="status">
                当前可导出 {items.length} 条{entries.length > finished ? " · " + (entries.length - finished) + " 条检索中" : ""}{unresolved ? " · " + unresolved + " 条待核对" : ""}
              </p>}
              <div className="output-actions">
                <button className="button secondary" type="button" disabled={!output?.text} onClick={() => void copyOutput()}>
                  <ButtonIcon><Copy size={16} /></ButtonIcon>复制
                </button>
                <button className="button secondary" type="button" disabled={!output?.text}
                  onClick={async () => {
                    if (!output?.text) return;
                    const name = format.id === "bibtex" ? "references.bib" : "references-" + format.id + ".txt";
                    setNote(await downloadText(output.text, name));
                  }}>
                  <ButtonIcon><Download size={16} /></ButtonIcon>下载{format.id === "bibtex" ? " .bib" : " .txt"}
                </button>
              </div>
              <p className="notice" role="status">{note}</p>
            </div>
          </section>
        </div>
      </main>

      {editing && <EditDialog key={editing.id} entry={editing} onClose={() => setEditing(null)} onSave={item => { select(editing, item); setEditing(null); }} />}
      {showHelp && <Dialog title="使用说明" onClose={() => setShowHelp(false)}>
        <div className="help-copy">
          <p><strong>每行一条</strong>适合混合粘贴标识符、网址和标题。ISBN 和 PMID 可以带前缀。</p>
          <p><strong>整份列表</strong>会先生成可编辑的拆分预览。确认每条文献的边界后，点击「检索分段」。</p>
          <p>标题或原始引文可能对应多个版本。请核对作者、年份和来源，或补录缺失字段。</p>
          <p>检索会向相应的外部文献数据源提交查询。选择 BibTeX 可下载用于 LaTeX 的 <code>.bib</code> 文件。</p>
        </div>
      </Dialog>}
    </>
  );
}

function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-label={title} className="dialog" onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-content">
      <div className="dialog-head"><h2>{title}</h2><button className="quiet icon-only" type="button" aria-label="关闭" onClick={onClose}><X size={20} /></button></div>
      {children}
    </div>
  </dialog>;
}

function EditDialog({ entry, onSave, onClose }: { entry: Entry; onSave: (item: Reference) => void; onClose: () => void }) {
  const original = entry.result?.item;
  const kind = identify(entry.raw);
  const initialType = original?.type ?? (kind.kind === "url" ? "webpage" : kind.kind === "isbn" ? "book" : kind.kind === "arxiv" ? "article" : "article-journal");
  const authorText = original?.author?.map(person => person.literal ?? (person.given ? [person.family, person.given].filter(Boolean).join(", ") : person.family ?? "")).join("\n");
  const date = original?.issued?.["date-parts"]?.[0]?.join("-");
  const [error, setError] = useState("");
  return <Dialog title={original ? "编辑题录" : "手动补录"} onClose={onClose}>
    <p className="dialog-original">{entry.raw}</p>
    <form className="edit-form" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const read = (key: string) => String(values.get(key) ?? "").trim() || undefined;
      const title = read("title");
      if (!title) { setError("请输入文献标题。"); return; }
      const enteredDate = read("date");
      const issued = textDate(enteredDate);
      if (enteredDate && (!/^\d{4}(?:-\d{1,2}(?:-\d{1,2})?)?$/.test(enteredDate) || !issued ||
        issued["date-parts"][0].length !== enteredDate.split("-").length)) {
        setError("日期请使用 YYYY 或 YYYY-MM-DD。"); return;
      }
      const url = read("url");
      if (url && !/^https?:\/\//i.test(url)) { setError("网址须以 http:// 或 https:// 开头。"); return; }
      const doi = read("doi");
      if (doi && identify(doi).kind !== "doi" && !/^10\.48550\/arxiv\./i.test(doi)) { setError("请输入有效的 DOI。"); return; }
      const author = read("author")?.split(/\r?\n/).map(value => value.trim()).filter(Boolean).map(nameFromString);
      onSave({
        ...original, id: original?.id ?? entry.id, title, type: read("type") ?? initialType,
        author, issued, DOI: doi ? doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi\s*[:：]\s*/i, "") : undefined,
        URL: url, ISBN: read("isbn"), PMID: original?.PMID ?? (kind.kind === "pmid" ? kind.value : undefined),
        archive: original?.archive ?? (kind.kind === "arxiv" ? "arXiv" : undefined),
        archive_location: original?.archive_location ?? (kind.kind === "arxiv" ? kind.value : undefined),
        "container-title": read("container"), volume: read("volume"), issue: read("issue"), page: read("page"),
        publisher: read("publisher"), "publisher-place": read("place"), edition: read("edition"),
        language: read("language") ?? (/\p{Script=Han}/u.test(title) ? "zh-CN" : undefined),
      });
    }}>
      <label className="wide">标题<input name="title" defaultValue={original?.title ?? (kind.kind === "title" ? entry.raw : "")} required /></label>
      <label className="wide">作者 <span>每行一位，英文可写为 Family, Given</span>
        <textarea name="author" rows={3} defaultValue={authorText} />
      </label>
      <label>文献类型<select name="type" defaultValue={initialType}>
        {!typeLabels[initialType] && <option value={initialType}>{initialType}</option>}
        {Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>出版日期<input name="date" placeholder="YYYY 或 YYYY-MM-DD" defaultValue={date} /></label>
      <label className="wide">期刊、会议录或网站名称<input name="container" defaultValue={original?.["container-title"]} /></label>
      <label>卷<input name="volume" defaultValue={original?.volume} /></label>
      <label>期<input name="issue" defaultValue={original?.issue} /></label>
      <label>页码<input name="page" defaultValue={original?.page} /></label>
      <label>版次<input name="edition" defaultValue={original?.edition} /></label>
      <label>出版者<input name="publisher" defaultValue={original?.publisher} /></label>
      <label>出版地<input name="place" defaultValue={original?.["publisher-place"]} /></label>
      <label>DOI<input name="doi" defaultValue={original?.DOI ?? (kind.kind === "doi" ? kind.value : "")} /></label>
      <label>ISBN<input name="isbn" defaultValue={original?.ISBN ?? (kind.kind === "isbn" ? kind.value : "")} /></label>
      <label className="wide">网址<input name="url" type="url" defaultValue={original?.URL ?? (kind.kind === "url" ? kind.value : kind.kind === "arxiv" ? "https://arxiv.org/abs/" + kind.value : "")} /></label>
      <label>语言<input name="language" placeholder="zh-CN 或 en-US" defaultValue={original?.language} /></label>
      {error && <p className="form-error wide" role="alert">{error}</p>}
      <div className="edit-actions wide"><button className="button secondary" type="button" onClick={onClose}>取消</button><button className="button primary" type="submit">保存题录</button></div>
    </form>
  </Dialog>;
}



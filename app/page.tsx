"use client";

import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowUp, Bookmark, Check, ChevronDown, CircleHelp, Copy, Download, Library, LoaderCircle, Plus, Search, SlidersHorizontal, Trash2, X,
} from "lucide-react";
import { StudioHeader } from "../components/studio-header";
import { BibtexFieldOptions, useBibtexFields } from "../components/bibtex-field-options";
import { defaultFormat, formats, formatReferences, type Format, type Output } from "../lib/formats";
import { downloadText } from "../lib/download-text";
import { isLiteratureChange, readLiteratureLibrary, referenceKey, setLiteratureFavorite, type SavedReference } from "../lib/literature-library";
import { lookupReferenceRequest } from "../lib/reference-api";
import {
  authorLabel, batchLimit, exampleReferences, identify, labels,
  nameFromString, normalizeReferenceInput, referenceInputLimit, splitReferenceList, textDate, yearOf,
  type LookupResult, type Reference,
} from "../lib/references";

type SourceRow = { id: string; raw: string };
type InputMode = "single" | "bulk";
type Entry = {
  id: string;
  raw: string;
  state: "queued" | "retrying" | "done";
  result?: LookupResult;
};

const emptySource: SourceRow = { id: "initial", raw: "" };
const allCitationFields: readonly string[] = [];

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

function ReferenceDetails({ item }: { item: Reference }) {
  const authors = authorLabel(item);
  const venue = item["container-title"] ?? item.publisher ?? item.archive;
  const year = yearOf(item);
  const publication = [year, item.volume && `${item.volume} 卷`, item.issue && `${item.issue} 期`, item.page && `页码 ${item.page}`]
    .filter(Boolean).join(" · ");
  return <dl className="result-details">
    {authors && <div><dt>作者</dt><dd>{authors}</dd></div>}
    {venue && <div><dt>{item.type === "article-journal" && item["container-title"] ? "期刊" : "发表来源"}</dt><dd>{venue}</dd></div>}
    {publication && <div><dt>出版</dt><dd>{publication}</dd></div>}
    {item.DOI && <div><dt>DOI</dt>
      <dd><a href={`https://doi.org/${item.DOI.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer">{item.DOI}</a></dd>
    </div>}
    {item.PMID && <div><dt>PMID</dt><dd>{item.PMID}</dd></div>}
    {item.ISBN && <div><dt>ISBN</dt><dd>{item.ISBN}</dd></div>}
    {item.archive_location && <div><dt>{item.archive === "arXiv" ? "arXiv" : "存档编号"}</dt><dd>{item.archive_location}</dd></div>}
  </dl>;
}

export default function CitationStudio() {
  const [view, setView] = useState<"lookup" | "library">("lookup");
  const [saved, setSaved] = useState<SavedReference[]>([]);
  const [inputMode, setInputMode] = useState<InputMode>("single");
  const [singleRows, setSingleRows] = useState<SourceRow[]>([emptySource]);
  const [bulkSourceRows, setBulkSourceRows] = useState<SourceRow[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<{ mode: InputMode; raws: string[] }>();
  const [format, setFormat] = useState<Format>(defaultFormat);
  const [abbreviateJournals, setAbbreviateJournals] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [citation, setCitation] = useState<{ items: Reference[]; batch: boolean }>();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [eachLine, setEachLine] = useState(false);
  const [bulkNotice, setBulkNotice] = useState("");
  const [showBackToTop, setShowBackToTop] = useState(false);
  const inputId = useId();
  const bulkInput = useRef<HTMLTextAreaElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const scrollTarget = useRef<HTMLElement | Window>(null);
  const isBulk = inputMode === "bulk";
  const hasBulkDraft = isBulk && !!bulkText.trim();
  const sourceRows = isBulk ? bulkSourceRows : singleRows;
  const setSourceRows = isBulk ? setBulkSourceRows : setSingleRows;
  const raws = sourceRows.map(row => normalizeReferenceInput(row.raw)).filter(Boolean);
  const matched = entries.flatMap(entry => entry.result?.item ? [{ id: entry.id, item: entry.result.item }] : []);
  const selectedItems = matched.filter(entry => selected.has(entry.id)).map(entry => entry.item);
  const savedKeys = useMemo(() => new Set(saved.map(record => referenceKey(record.item))), [saved]);
  const sourceChanged = entries.length > 0 && submitted && (
    submitted.mode !== inputMode || hasBulkDraft || submitted.raws.length !== raws.length ||
    raws.some((raw, index) => raw !== submitted.raws[index])
  );
  const unresolved = entries.filter(entry => entry.state === "done" && !entry.result?.item).length;
  const finished = entries.filter(entry => entry.state === "done").length;
  const canSearch = !busy && raws.length > 0 && !hasBulkDraft;
  const bulkRows = useMemo(() => splitReferenceList(bulkText, eachLine), [bulkText, eachLine]);
  const bulkError = bulkRows.some(raw => raw.length > referenceInputLimit)
    ? `拆分后有条目超过 ${referenceInputLimit} 个字符，请检查条目边界。`
    : bulkSourceRows.length + bulkRows.length > batchLimit ? `添加后将超过 ${batchLimit} 条上限，请减少本次添加的条数。` : "";

  useEffect(() => {
    function refresh() {
      try {
        setSaved(readLiteratureLibrary(localStorage));
      } catch {
        toast.error("无法读取本机文献库。", { duration: 5000 });
      }
    }
    function onStorage(event: StorageEvent) {
      if (isLiteratureChange(event)) refresh();
    }
    refresh();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const desktop = pageRef.current?.closest<HTMLElement>("html[data-desktop] .studio-shell");
    const target = desktop ?? window;
    scrollTarget.current = target;
    function update() {
      setShowBackToTop(desktop ? desktop.scrollTop > desktop.clientHeight : window.scrollY > window.innerHeight);
    }
    target.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      target.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  function backToTop() {
    headingRef.current?.focus({ preventScroll: true });
    scrollTarget.current?.scrollTo({
      top: 0,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  function saveFavorite(item: Reference, favorite: boolean) {
    try {
      setLiteratureFavorite(localStorage, item, favorite);
      setSaved(readLiteratureLibrary(localStorage));
      toast.success(favorite ? "已添加到文献库。" : "已从文献库移除。");
    } catch {
      toast.error("无法保存本机文献库。", { description: "请检查存储权限或可用空间。", duration: 5000 });
    }
  }

  function reset() {
    if (isBulk) {
      setBulkSourceRows([]);
      setBulkText("");
      setBulkNotice("");
      requestAnimationFrame(() => bulkInput.current?.focus());
    } else {
      setSingleRows([emptySource]);
      focusSource(emptySource.id);
    }
    if (submitted?.mode === inputMode) {
      setEntries([]);
      setSubmitted(undefined);
      setExpanded(null);
      setSelected(new Set());
    }
  }

  function focusSource(id: string) {
    requestAnimationFrame(() => document.getElementById(`${inputId}-${id}`)?.focus());
  }

  function loadExamples() {
    if (isBulk) {
      setBulkText(exampleReferences.map((raw, index) => `[${index + 1}] ${raw}`).join("\n"));
      setBulkNotice("");
      bulkInput.current?.focus();
      return;
    }
    const examples = exampleReferences.map(raw => ({ id: crypto.randomUUID(), raw }));
    setSingleRows(examples);
    focusSource(examples[0].id);
  }

  function addSource() {
    if (sourceRows.length >= batchLimit) return;
    const row = { id: crypto.randomUUID(), raw: "" };
    setSourceRows(current => [...current, row]);
    focusSource(row.id);
  }

  function addBulk() {
    if (busy || bulkError || !bulkRows.length) return;
    const added = bulkRows.map(raw => ({ id: crypto.randomUUID(), raw }));
    setBulkSourceRows(current => [...current, ...added]);
    setBulkText("");
    setBulkNotice(`已添加 ${added.length} 条文献，可逐条核对后检索。`);
    focusSource(added[0].id);
  }

  function removeSource(index: number) {
    const remaining = sourceRows.filter((_, position) => position !== index);
    setSourceRows(remaining);
    const next = remaining[Math.min(index, remaining.length - 1)];
    if (next) focusSource(next.id);
    else requestAnimationFrame(() => bulkInput.current?.focus());
  }

  async function fetchEntry(entry: Entry, deferRetry = false) {
    let result: LookupResult;
    try {
      result = await lookupReferenceRequest(entry.raw);
    } catch {
      result = { kind: identify(entry.raw).kind, message: "检索失败，可以重试。", retryable: true };
    }
    const needsRetry = deferRetry && !!result.retryable;
    setEntries(current => current.map(row => row.id === entry.id ? { ...row, state: needsRetry ? "retrying" : "done", result } : row));
    return needsRetry;
  }

  async function run(raws: string[]) {
    const queued: Entry[] = raws.map(raw => ({ id: crypto.randomUUID(), raw, state: "queued" }));
    setSubmitted({ mode: inputMode, raws });
    setEntries(queued);
    setExpanded(null);
    setSelected(new Set());
    setBusy(true);
    let next = 0;
    const retryable: Entry[] = [];
    const runners = Array.from({ length: Math.min(2, queued.length) }, async () => {
      while (next < queued.length) {
        const entry = queued[next++];
        if (await fetchEntry(entry, queued.length > 1)) retryable.push(entry);
      }
    });
    await Promise.all(runners);
    if (retryable.length) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      for (const entry of retryable) await fetchEntry(entry);
    }
    setBusy(false);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSearch) void run(raws);
  }

  async function retry(entry: Entry) {
    setEntries(current => current.map(row => row.id === entry.id ? { ...row, state: "queued" } : row));
    await fetchEntry(entry);
  }

  function select(entry: Entry, item: Reference) {
    setEntries(current => current.map(row => row.id === entry.id ? {
      ...row, state: "done", result: { kind: identify(row.raw).kind, ...row.result, item, message: undefined },
    } : row));
    setExpanded(current => current === entry.id ? null : current);
  }

  async function selectCandidate(entry: Entry, item: Reference) {
    if (item.type !== "article-journal" || !item.DOI || item.publisherVerified) {
      select(entry, item);
      return;
    }
    setExpanded(null);
    setEntries(current => current.map(row => row.id === entry.id ? {
      ...row, state: "retrying", result: { ...row.result, kind: identify(row.raw).kind, item: undefined, message: "正在核对出版社题录…" },
    } : row));
    const checked = await lookupReferenceRequest(item.DOI);
    select(entry, checked.item?.publisherVerified ? checked.item : item);
  }

  function toggleSelection(id: string, checked: boolean) {
    setSelected(current => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <>
      <StudioHeader active="citations" />

      <main ref={pageRef} className="frame main">
        <section className="tool-intro citation-intro" aria-labelledby="citation-title">
          <div>
            <h1 id="citation-title" ref={headingRef} tabIndex={-1}>文献检索</h1>
            <p>按 DOI、标题或完整参考文献检索。</p>
          </div>
          <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setShowHelp(true)}>
            <ButtonIcon><CircleHelp size={17} /></ButtonIcon>使用说明
          </button>
        </section>

        <div className="literature-nav">
          <div className="segments literature-tabs" role="group" aria-label="文献视图">
            <button type="button" aria-pressed={view === "lookup"} onClick={() => setView("lookup")}>
              <Search size={16} aria-hidden="true" /> 检索
            </button>
            <button type="button" aria-pressed={view === "library"} onClick={() => setView("library")}>
              <Library size={16} aria-hidden="true" /> 文献库
              {saved.length > 0 && <span className="literature-count" aria-hidden="true">{saved.length}</span>}
            </button>
          </div>
        </div>

        {view === "library" ? <LiteratureLibrary saved={saved} onRemove={item => saveFavorite(item, false)}
          onGenerate={(items, batch) => setCitation({ items, batch })} /> : <div className="workspace">
          <section className="panel import-panel" id="citation-import" aria-labelledby="input-title" tabIndex={-1}>
            <div className="panel-head">
              <h2 id="input-title">原始文献</h2>
              <button type="button" className="quiet accent" disabled={busy} onClick={loadExamples}>
                载入示例
              </button>
            </div>

            <form onSubmit={submit} className="input-form">
              <div className="segments source-modes" role="group" aria-label="文献输入方式">
                <button type="button" aria-pressed={!isBulk} disabled={busy} onClick={() => setInputMode("single")}>逐条输入</button>
                <button type="button" aria-pressed={isBulk} disabled={busy} onClick={() => setInputMode("bulk")}>批量粘贴文献列表</button>
              </div>
              {isBulk && <section className="source-bulk" aria-label="批量粘贴文献列表">
                <label className="source-row-label" htmlFor={`${inputId}-bulk-input`}>整份参考文献列表</label>
                <textarea ref={bulkInput} id={`${inputId}-bulk-input`} className="source-input" spellCheck={false} rows={6}
                  maxLength={batchLimit * (referenceInputLimit + 10)} disabled={busy} value={bulkText}
                  aria-describedby={`${inputId}-bulk-tip`} onChange={event => {
                    setBulkText(event.target.value);
                    setBulkNotice("");
                  }}
                  placeholder={"[1] 第一条参考文献\n    期刊、年份和 DOI 可在后续行\n[2] 第二条参考文献"} />
                <p id={`${inputId}-bulk-tip`} className="subtle">支持编号列表和空行分隔。先拆分，再核对各条文献并检索。</p>
                <div className="source-bulk-actions">
                  <label><input type="checkbox" checked={eachLine} disabled={busy} onChange={event => setEachLine(event.target.checked)} /> 每行一条</label>
                  <span className="subtle" role="status">{bulkRows.length > 0 && `拆分出 ${bulkRows.length} 条`}</span>
                  <button type="button" className="button secondary" disabled={busy || !bulkRows.length || !!bulkError} onClick={addBulk}>拆分并添加</button>
                </div>
                {bulkError && <p className="form-error" role="alert">{bulkError}</p>}
              </section>}
              {isBulk && bulkNotice && <p className="source-bulk-notice subtle" role="status">{bulkNotice}</p>}
              <div className="source-rows">
                {sourceRows.map((row, index) => {
                  const rowId = `${inputId}-${row.id}`;
                  return <div className="source-row" key={row.id}>
                    <label className="source-row-label" htmlFor={rowId}>第 {index + 1} 条文献</label>
                    <textarea
                      id={rowId}
                      className="source-input"
                      spellCheck={false}
                      disabled={busy}
                      value={row.raw}
                      rows={2}
                      maxLength={referenceInputLimit}
                      placeholder={index === 0 ? "例如 10.1038/nature14539" : "粘贴 DOI、标题或完整参考文献"}
                      onChange={event => {
                        const raw = event.target.value;
                        setSourceRows(current => current.map(source => source.id === row.id ? { ...source, raw } : source));
                      }}
                    />
                    {(isBulk || sourceRows.length > 1) && <button className="icon-only quiet source-remove" type="button"
                      aria-label={`删除第 ${index + 1} 条原始文献`} title="删除此输入框" disabled={busy}
                      onClick={() => removeSource(index)}>
                      <Trash2 size={16} aria-hidden="true" />
                    </button>}
                  </div>;
                })}
              </div>
              {(!isBulk || sourceRows.length > 0) && <div className="input-meta">
                {!isBulk && <button type="button" className="quiet accent" disabled={busy || sourceRows.length >= batchLimit} onClick={addSource}>
                  <ButtonIcon><Plus size={16} /></ButtonIcon>新增一条
                </button>}
                <span>{sourceRows.length >= batchLimit ? `已达 ${batchLimit} 条上限` : isBulk ? `待检索 ${raws.length} 条` : `已填写 ${raws.length} 条`}</span>
              </div>}

              <div className="input-actions">
                <button className="quiet" type="button" disabled={busy || !(submitted?.mode === inputMode ||
                  (isBulk ? bulkText || bulkSourceRows.length : singleRows.length > 1 || singleRows[0].raw))} onClick={reset}>
                  清空
                </button>
                <button className="button primary" type="submit" disabled={!canSearch}>
                  <ButtonIcon>{busy ? <LoaderCircle className="spin" size={16} /> : <Search size={16} />}</ButtonIcon>
                  {busy ? "正在检索" : "检索文献"}
                </button>
              </div>
            </form>
          </section>

          <section className="panel review" id="citation-review" aria-labelledby="review-title" tabIndex={-1}>
            <div className="panel-head">
              <h2 id="review-title">检索结果</h2>
              {entries.length > 0 && <span className="subtle count-label" role="status">
                {sourceChanged ? "上次结果 · 输入已修改" : busy ? "已处理 " + finished + " / " + entries.length + " 条"
                  : matched.length + " 条已匹配" + (unresolved ? " · " + unresolved + " 条待核对" : "")}
              </span>}
            </div>
            {!entries.length && <p className="empty-review">检索后可查看题录、收藏文献或生成引文。</p>}
            {sourceChanged && <p className="empty-review result-notice">请重新检索，再从当前输入生成引文。</p>}
            {!sourceChanged && matched.length > 0 && <ReferenceSelection total={matched.length} count={selectedItems.length}
              label="全选已匹配文献" onSelectAll={checked => setSelected(checked ? new Set(matched.map(entry => entry.id)) : new Set())}
              onGenerate={() => setCitation({ items: selectedItems, batch: true })} />}
            {entries.length > 0 && <ol className="entries">
              {entries.map((entry, index) => {
                const item = entry.result?.item;
                const favorite = !!item && savedKeys.has(referenceKey(item));
                const candidates = entry.result?.candidates ?? [];
                const processing = entry.state === "queued" || entry.state === "retrying";
                const kind = entry.result?.kind ?? identify(entry.raw).kind;
                return <li key={entry.id} className="entry" data-selected={!!item && !sourceChanged && selected.has(entry.id)}>
                  <div className="entry-body">
                    {item && !sourceChanged
                      ? <input className="entry-select" type="checkbox" checked={selected.has(entry.id)}
                          aria-label={`选择第 ${index + 1} 条文献：${item.title}`}
                          onChange={event => toggleSelection(entry.id, event.target.checked)} />
                      : <span className="entry-number" aria-hidden="true">{index + 1}</span>}
                    <div className="entry-content">
                      <div className="entry-status">
                        <span className="kind">{item ? typeLabels[item.type] ?? labels[kind] : labels[kind]}</span>
                        <span className={"status " + (item ? "success" : processing ? "pending" : "review-needed")}>
                          {item ? <Check size={13} aria-hidden="true" /> : processing ? <LoaderCircle className="spin" size={12} aria-hidden="true" /> : null}
                          {item ? "已匹配" : entry.state === "retrying" ? "重试中" : processing ? "检索中" : candidates.length ? "待选择" : "待补录"}
                        </span>
                        {entry.result?.source && <span className="source-label">
                          {item?.publisherVerified ? "已核对出版社题录" : entry.result.source}
                        </span>}
                      </div>
                      <h3>{titleFor(entry)}</h3>
                      {item && <ReferenceDetails item={item} />}
                      {item?.type === "article-journal" && item.DOI && !item.volume && !item.issue && (
                        <p className="entry-meta">尚无卷期信息，可通过 DOI 查看出版社题录。</p>
                      )}
                      {entry.result?.message && <p className="entry-meta">{entry.result.message}</p>}
                      {item && item.title !== entry.raw && <details className="original"><summary>原始输入</summary><p>{entry.raw}</p></details>}
                    </div>
                    <div className="entry-actions">
                      {entry.state === "done" && !sourceChanged && <>
                        {candidates.length > 0
                          ? <button className="quiet accent" type="button" aria-expanded={expanded === entry.id} onClick={() => setExpanded(expanded === entry.id ? null : entry.id)}>候选 {candidates.length} 条</button>
                          : !item && <button className="quiet accent" type="button" onClick={() => void retry(entry)}>重试</button>}
                        <button className="quiet" type="button" onClick={() => setEditing(entry)}>
                          {item ? "编辑" : "补录"}
                        </button>
                        {item && <>
                          <button className="quiet literature-bookmark" type="button" aria-pressed={favorite}
                            aria-label={`收藏文献：${item.title}`} title={favorite ? "取消收藏" : "添加到文献库"}
                            onClick={() => saveFavorite(item, !favorite)}>
                            <Bookmark size={16} fill={favorite ? "currentColor" : "none"} aria-hidden="true" />
                            {favorite ? "已收藏" : "收藏"}
                          </button>
                          <button className="button secondary" type="button" aria-label={`生成引文：${item.title}`}
                            onClick={() => setCitation({ items: [item], batch: false })}>生成引文</button>
                        </>}
                      </>}
                      {!processing && <button className="icon-only quiet" type="button" aria-label={"删除第 " + (index + 1) + " 条"} onClick={() => {
                        setEntries(current => current.filter(row => row.id !== entry.id));
                        toggleSelection(entry.id, false);
                        setExpanded(null);
                      }}><Trash2 size={16} /></button>}
                    </div>
                  </div>
                  {!sourceChanged && expanded === entry.id && <ul className="candidates">
                    {candidates.map(candidate => <li key={candidate.id}>
                      <div><strong>{candidate.title}</strong><p>{describe(candidate)}</p></div>
                      <button className="button secondary" type="button" onClick={() => void selectCandidate(entry, candidate)}>选用</button>
                    </li>)}
                  </ul>}
                </li>;
              })}
            </ol>}
          </section>

        </div>}
        {showBackToTop && <button className="button secondary citation-back-top" type="button" onClick={backToTop}>
          <ArrowUp size={17} aria-hidden="true" /> 返回顶部
        </button>}
      </main>

      {editing && <EditDialog key={editing.id} entry={editing} onClose={() => setEditing(null)} onSave={item => { select(editing, item); setEditing(null); }} />}
      {citation && <CitationDialog items={citation.items} batch={citation.batch} format={format}
        onFormatChange={setFormat} abbreviateJournals={abbreviateJournals} onAbbreviationChange={setAbbreviateJournals}
        onClose={() => setCitation(undefined)} />}
      {showHelp && <Dialog title="使用说明" onClose={() => setShowHelp(false)}>
        <div className="help-copy">
          <p>每个输入框填写一篇文献。同一篇参考文献可以跨行粘贴。ISBN 和 PMID 可以带前缀。</p>
          <p>点击「新增一条」可继续添加，最多 {batchLimit} 条。检索会跳过空白输入框。</p>
          <p>有整份参考文献时，切换到「批量粘贴文献列表」。拆分后可在该模式下逐条核对并检索。</p>
          <p>标题或原始引文可能对应多个版本。请核对作者、年份和来源，或补录缺失字段。</p>
          <p>在检索结果中点击「收藏」可将题录保存到本机文献库。从结果或文献库中可生成单篇引文，也可勾选多篇后批量生成。</p>
          <p>选择 BibTeX 可下载用于 LaTeX 的 <code>.bib</code> 文件。</p>
          <p>检索会向相应的外部文献数据源提交查询。</p>
        </div>
      </Dialog>}
    </>
  );
}

function ReferenceSelection({ total, count, label, onSelectAll, onGenerate }: {
  total: number; count: number; label: string; onSelectAll: (checked: boolean) => void; onGenerate: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current) input.current.indeterminate = count > 0 && count < total;
  }, [count, total]);
  return <div className="results-toolbar">
    <label className="result-select-all">
      <input ref={input} type="checkbox" checked={count === total} onChange={event => onSelectAll(event.target.checked)} />
      {label}
    </label>
    <div className="result-batch">
      <span className="subtle count-label">已选 {count} 条</span>
      <button type="button" className="button primary" disabled={!count} onClick={onGenerate}>批量生成引文</button>
    </div>
  </div>;
}

function LiteratureLibrary({ saved, onRemove, onGenerate }: {
  saved: SavedReference[]; onRemove: (item: Reference) => void; onGenerate: (items: Reference[], batch: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const visible = saved.filter(({ item }) => {
    const searchable = [item.title, authorLabel(item), item["container-title"], item.publisher, item.DOI, item.PMID, item.ISBN, item.archive_location]
      .filter(Boolean).join(" ").toLocaleLowerCase();
    return terms.every(term => searchable.includes(term));
  });
  const selectedItems = visible.filter(({ item }) => selected.has(referenceKey(item))).map(({ item }) => item);

  function setSelectedItem(key: string, checked: boolean) {
    setSelected(current => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  return <section className="panel review literature-library" aria-labelledby="literature-library-title">
    <div className="panel-head">
      <h2 id="literature-library-title">已收藏文献</h2>
      <span className="subtle count-label" role="status">
        {terms.length ? `找到 ${visible.length} / ${saved.length} 条` : `共 ${saved.length} 条`}
      </span>
    </div>
    {saved.length > 0 && <div className="literature-search-row">
      <label className="literature-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label="搜索文献库" placeholder="搜索标题、作者、期刊或 DOI" value={query}
          onChange={event => { setQuery(event.target.value); setSelected(new Set()); }} />
      </label>
    </div>}
    {!visible.length && <p className="empty-review">
      {saved.length ? "没有匹配的收藏文献。" : "在检索结果中点击「收藏」，即可将文献添加到这里。"}
    </p>}
    {visible.length > 0 && <>
      <ReferenceSelection total={visible.length} count={selectedItems.length} label="全选当前文献"
        onSelectAll={checked => setSelected(checked ? new Set(visible.map(({ item }) => referenceKey(item))) : new Set())}
        onGenerate={() => onGenerate(selectedItems, true)} />
      <ul className="entries">
        {visible.map(({ item }) => {
          const key = referenceKey(item);
          return <li key={key} className="entry" data-selected={selected.has(key)}>
            <div className="entry-body">
              <input className="entry-select" type="checkbox" checked={selected.has(key)} aria-label={`选择文献：${item.title}`}
                onChange={event => setSelectedItem(key, event.target.checked)} />
              <div className="entry-content">
                <span className="source-label">{typeLabels[item.type] ?? "文献"}</span>
                <h3>{item.title}</h3>
                <ReferenceDetails item={item} />
              </div>
              <div className="entry-actions">
                <button className="button secondary" type="button" aria-label={`生成引文：${item.title}`}
                  onClick={() => onGenerate([item], false)}>生成引文</button>
                <button className="quiet icon-only" type="button" aria-label={`移出文献库：${item.title}`} title="移出文献库"
                  onClick={() => { onRemove(item); setSelectedItem(key, false); }}><Trash2 size={16} aria-hidden="true" /></button>
              </div>
            </div>
          </li>;
        })}
      </ul>
    </>}
  </section>;
}

function Dialog({ title, children, onClose, className }: {
  title: string; children: ReactNode; onClose: () => void; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-label={title} className={className ? `dialog ${className}` : "dialog"}
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-content">
      <div className="dialog-head"><h2>{title}</h2><button className="quiet icon-only" type="button" aria-label="关闭" onClick={onClose}><X size={20} /></button></div>
      {children}
    </div>
  </dialog>;
}

function CitationDialog({ items, batch, format, abbreviateJournals, onAbbreviationChange, onFormatChange, onClose }: {
  items: Reference[]; batch: boolean; format: Format;
  abbreviateJournals: boolean; onAbbreviationChange: (enabled: boolean) => void;
  onFormatChange: (format: Format) => void; onClose: () => void;
}) {
  const [result, setResult] = useState<{ format: Format; attempt: number; abbreviated: boolean; fields: readonly string[]; output?: Output }>();
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [showFields, setShowFields] = useState(false);
  const fieldPanelId = useId();
  const fieldSettings = useBibtexFields("citation");
  const fields = format.id === "bibtex" ? fieldSettings.excluded : allCitationFields;
  const useAbbreviations = format.id === "bibtex" && abbreviateJournals;
  const current = result?.format === format && result.attempt === attempt && result.abbreviated === useAbbreviations &&
    result.fields === fields ? result : undefined;
  const output = current?.output;

  useEffect(() => {
    let active = true;
    formatReferences(items, format, { abbreviateJournals: useAbbreviations, excludedFields: fields }).then(value => {
      if (active) setResult({ format, attempt, abbreviated: useAbbreviations, fields, output: value });
    }).catch(() => {
      if (active) setResult({ format, attempt, abbreviated: useAbbreviations, fields });
    });
    return () => { active = false; };
  }, [items, format, attempt, useAbbreviations, fields]);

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
      setNotice("已复制到剪贴板。");
    } catch {
      setNotice("无法访问剪贴板，可选中文字复制或下载。");
    }
  }

  return <Dialog title={batch ? "批量生成引文" : "生成引文"} onClose={onClose} className="citation-dialog">
    <p className="citation-scope">{batch ? `已选 ${items.length} 条文献` : items[0].title}</p>
    <div className="citation-format-options">
      <label className="select-field">
        <span>引文格式</span>
        <span className="select-wrap">
          <select value={format.id} onChange={event => {
            const next = formats.find(style => style.id === event.target.value);
            if (!next || next === format) return;
            onFormatChange(next);
            setAttempt(value => value + 1);
            setNotice("");
          }}>
            {formats.map(style => <option key={style.id} value={style.id}>{style.label}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </label>
      {format.id === "bibtex" && <><button type="button" className="button secondary citation-abbreviation"
        aria-pressed={useAbbreviations} title="使用 ISO 4 期刊缩写"
        onClick={() => { onAbbreviationChange(!useAbbreviations); setNotice(""); }}>
        期刊缩写
      </button>
      <button type="button" className="button secondary citation-abbreviation" aria-expanded={showFields}
        aria-controls={fieldPanelId} onClick={() => setShowFields(value => !value)}>
        <SlidersHorizontal size={16} aria-hidden="true" /> 字段设置
      </button></>}
    </div>
    {useAbbreviations && <p className="citation-abbreviation-note">使用 ISO 4 缩写，未匹配时保留原刊名。</p>}
    {format.id === "bibtex" && showFields && <div className="citation-field-panel" id={fieldPanelId}>
      <BibtexFieldOptions {...fieldSettings} extraFields={result?.output?.bibtexFields}
        description="勾选要保留的字段。此处修改会保存为生成引文的默认设置。" />
    </div>}
    <div className={"output-preview" + (output?.text ? " has-output" : "")}>
      {output?.text ? (output.html
        ? <div className="bibliography" dangerouslySetInnerHTML={{ __html: output.html }} />
        : <pre className="bib-output">{output.text}</pre>)
        : <div className="empty-preview">
          <strong role="status">{current ? "引文生成失败" : "正在生成引文…"}</strong>
          {current && <button className="quiet accent" type="button" onClick={() => setAttempt(value => value + 1)}>重试</button>}
        </div>}
    </div>
    <div className="output-actions">
      <button className="button secondary" type="button" disabled={!output?.text} onClick={async () => {
        if (!output?.text) return;
        const name = format.id === "bibtex" ? "references.bib" : "references-" + format.id + ".txt";
        setNotice(await downloadText(output.text, name));
      }}>
        <ButtonIcon><Download size={16} /></ButtonIcon>下载 {format.id === "bibtex" ? ".bib" : ".txt"}
      </button>
      <button className="button primary" type="button" disabled={!output?.text} onClick={() => void copyOutput()}>
        <ButtonIcon><Copy size={16} /></ButtonIcon>复制引文
      </button>
    </div>
    <p className="notice" role="status">{notice}</p>
  </Dialog>;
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
        publisherVerified: undefined,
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



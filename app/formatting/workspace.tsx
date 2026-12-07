"use client";

import { ArrowUpRight, Copy, Download, FileUp, SlidersHorizontal, Trash2, WrapText } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { BibtexFieldOptions, useBibtexFields } from "../../components/bibtex-field-options";
import { organizeBibtex, type BibtexFinding } from "../../lib/bibtex-organizer";
import { downloadText } from "../../lib/download-text";
import { formatLatexFragment } from "../../lib/latex-format";
import styles from "./workspace.module.css";

const bibLimit = 2 * 1024 * 1024;
const latexLimit = 24000;
const findingsPerPage = 12;
const bibExample = `@article{smith2024,year={2024},doi={10.0000/example}, title={{Fast} Methods}, author={Jamie Smith}, journal={Example Journal}}
@article{smith2024copy,author={Jamie Smith}, year={2024}, title={{Fast} Methods}, doi={https://doi.org/10.0000/EXAMPLE}}
@book{smith2024,title={Numerical Methods},publisher={Example Press},year={2022}}`;
const latexExample = String.raw`\begin{aligned} f(x)&=x^2+3x \\ g(x)&=2x-1 \end{aligned}`;
const findingLabels = { key: "引文键冲突", doi: "DOI 相同", metadata: "标题、作者和年份一致" } as const;
type Mode = "bib" | "latex";
type Bibliography = Extract<ReturnType<typeof organizeBibtex>, { kind: "success" }>;
type BibtexMatch = BibtexFinding["matches"][number];
type BibtexReview = { source: string; excluded: readonly string[]; bibliography?: Bibliography; error?: string };

function checkBibtex(source: string, excluded: readonly string[], previous?: Bibliography): BibtexReview {
  const result = organizeBibtex(source, excluded);
  return result.kind === "success"
    ? { source, excluded, bibliography: result }
    : { source, excluded, error: result.error, bibliography: result.reason === "syntax" ? previous : undefined };
}

export function FormattingWorkspace() {
  const [mode, setMode] = useState<Mode>("bib");
  const [bib, setBib] = useState("");
  const [latex, setLatex] = useState("");
  const [bibReview, setBibReview] = useState<BibtexReview>();
  const [beforeDeletion, setBeforeDeletion] = useState<string>();
  const [latexResult, setLatexResult] = useState<string>();
  const [visibleFindings, setVisibleFindings] = useState(findingsPerPage);
  const [notice, setNotice] = useState("");
  const [importError, setImportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [showFields, setShowFields] = useState(false);
  const fieldSettings = useBibtexFields("organizer");
  const { excluded } = fieldSettings;
  const fieldPanelId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const importRevision = useRef(0);

  const bibliography = bibReview?.bibliography;
  const checking = bibReview !== undefined && (bibReview.source !== bib || bibReview.excluded !== excluded);
  const currentReport = bibliography !== undefined && !checking && !bibReview?.error;
  const source = mode === "bib" ? bib : latex;
  const output = mode === "bib" ? bibliography?.text : latexResult;
  const canExport = mode === "bib" ? currentReport : latexResult !== undefined;
  const error = mode === "bib" ? importError || (!checking && bibReview?.error) : "";

  useEffect(() => {
    if (!checking) return;
    const timer = window.setTimeout(() => {
      setBibReview(current => current && (current.source !== bib || current.excluded !== excluded)
        ? checkBibtex(bib, excluded, current.bibliography) : current);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [bib, checking, excluded]);

  function changeSource(value: string) {
    importRevision.current++;
    setNotice("");
    setImportError("");
    if (mode === "bib") { setBib(value); setBeforeDeletion(undefined); }
    else { setLatex(value); setLatexResult(undefined); }
  }

  async function importFile(file?: File) {
    if (!file) return;
    const revision = ++importRevision.current;
    if (!/\.bib$/i.test(file.name) || file.size > bibLimit) {
      setImportError("请选择 2 MB 以内的 .bib 文件。");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      if (revision !== importRevision.current) return;
      setBib(text);
      setBibReview(undefined);
      setBeforeDeletion(undefined);
      setImportError("");
      setNotice(`已载入 ${file.name}`);
    } catch {
      if (revision === importRevision.current) setImportError("无法读取文件，请检查文件是否为 UTF-8 编码。");
    }
  }

  function analyze() {
    setNotice("");
    setImportError("");
    if (mode === "latex") {
      const next = formatLatexFragment(latex);
      setLatexResult(next);
      setNotice(next === latex ? "没有可应用的排版调整。" : "已整理公式片段。");
      return;
    }
    setVisibleFindings(findingsPerPage);
    setBibReview(checkBibtex(bib, excluded, bibliography));
  }

  function locate(match: BibtexMatch) {
    const input = sourceInput.current;
    if (!currentReport || !input) return;
    input.focus();
    input.setSelectionRange(match.start, match.end);
    input.scrollTop = Math.max(0, match.line - 2) * parseFloat(getComputedStyle(input).lineHeight);
  }

  function removeMatch(match: BibtexMatch) {
    if (!currentReport) return;
    const next = bib.slice(0, match.start) + bib.slice(match.end);
    importRevision.current++;
    setBeforeDeletion(bib);
    setBib(next);
    setBibReview(checkBibtex(next, excluded));
    setImportError("");
    setNotice(`已删除 ${match.key}（第 ${match.line} 行）。`);
  }

  function undoDeletion() {
    if (beforeDeletion === undefined) return;
    importRevision.current++;
    setBib(beforeDeletion);
    setBibReview(checkBibtex(beforeDeletion, excluded));
    setBeforeDeletion(undefined);
    setImportError("");
    setNotice("已恢复删除的条目。");
  }

  async function copy() {
    if (!canExport || output === undefined) return;
    try { await navigator.clipboard.writeText(output); setNotice("已复制格式化结果。"); }
    catch { setNotice("无法访问剪贴板，可在结果框中手动复制。"); }
  }

  async function save() {
    if (!canExport || output === undefined) return;
    setExporting(true);
    try { setNotice(await downloadText(output, mode === "bib" ? "references-formatted.bib" : "latex-formatted.tex")); }
    finally { setExporting(false); }
  }

  return <div className={styles.workspace}>
    <div className={styles.modeBar}>
      <div className="segments" role="group" aria-label="整理类型">
        <button type="button" aria-pressed={mode === "bib"} onClick={() => { setMode("bib"); setNotice(""); }}>BibTeX 整理</button>
        <button type="button" aria-pressed={mode === "latex"} onClick={() => { importRevision.current++; setMode("latex"); setNotice(""); }}>LaTeX 公式片段</button>
      </div>
      <div className={styles.actions}>
        <button type="button" className="quiet" onClick={() => changeSource(mode === "bib" ? bibExample : latexExample)}>载入示例</button>
        {mode === "bib" && <>
          <button type="button" className="button secondary" aria-expanded={showFields} aria-controls={fieldPanelId}
            onClick={() => setShowFields(value => !value)}>
            <SlidersHorizontal size={16} aria-hidden="true" /> 字段设置
          </button>
          <input ref={fileInput} type="file" accept=".bib" hidden onChange={event => {
            void importFile(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }} />
          <button type="button" className="button secondary" onClick={() => fileInput.current?.click()}>
            <FileUp size={16} aria-hidden="true" /> 导入 .bib
          </button>
        </>}
        <button type="button" className="button primary" disabled={!source.trim()} onClick={analyze}>
          <WrapText size={16} aria-hidden="true" /> {mode === "bib" ? "格式化并查重" : "格式化"}
        </button>
      </div>
    </div>

    {mode === "bib" && showFields && <div id={fieldPanelId}>
      <BibtexFieldOptions {...fieldSettings} extraFields={bibliography?.fields}
        description="勾选要保留的字段。筛选应用于格式化结果，查重仍使用原文。" />
    </div>}

    <div className={styles.compare}>
      <section className={styles.pane} aria-labelledby="formatting-source">
        <div className={styles.paneHead}>
          <h2 id="formatting-source">原文</h2>
          {mode === "bib" && currentReport && <span>{bibliography.count} 条文献</span>}
        </div>
        <textarea key={`source-${mode}`} ref={sourceInput} wrap="off" spellCheck={false} value={source} onChange={event => changeSource(event.target.value)}
          aria-labelledby="formatting-source" maxLength={mode === "bib" ? bibLimit : latexLimit}
          placeholder={mode === "bib" ? "粘贴 BibTeX，或导入 .bib 文件" : "粘贴公式、对齐环境或矩阵源码"} />
      </section>
      <section className={styles.pane} aria-labelledby="formatting-result">
        <div className={styles.paneHead}>
          <h2 id="formatting-result">格式化结果</h2>
          <div className={styles.actions}>
            {mode === "bib" && bibliography && !currentReport && <span>上次结果</span>}
            <button type="button" className="quiet icon-only" aria-label="复制格式化结果" title="复制结果" disabled={!canExport} onClick={() => void copy()}>
              <Copy size={16} aria-hidden="true" />
            </button>
            <button type="button" className="quiet" disabled={!canExport || exporting} onClick={() => void save()}>
              <Download size={16} aria-hidden="true" /> 导出 {mode === "bib" ? ".bib" : ".tex"}
            </button>
          </div>
        </div>
        <textarea key={`result-${mode}`} readOnly wrap="off" spellCheck={false} value={output ?? ""} aria-labelledby="formatting-result" />
      </section>
    </div>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {(notice || (mode === "bib" && beforeDeletion !== undefined)) && <div className={styles.notice}>
      {notice && <p className={styles.status} role="status">{notice}</p>}
      {mode === "bib" && beforeDeletion !== undefined && <button type="button" className="quiet accent" onClick={undoDeletion}>撤销删除</button>}
    </div>}
    {mode === "bib" && bibliography && <section className={styles.report} aria-labelledby="bibtex-report">
      <header className={styles.paneHead}>
        <h2 id="bibtex-report">查重报告</h2>
        <span>调整了 {bibliography.changed} 条{bibliography.commented > 0 && ` · ${bibliography.commented} 条含注释，保留原有排版`}</span>
      </header>
      <p className={styles.status} role="status">
        {checking ? "正在重新检查…" : !currentReport ? "原文暂时无法检查，以下为上次的查重结果。"
          : bibliography.findings.length > 0 ? `发现 ${bibliography.findings.length} 组待核对条目。点击条目跳到原文。`
            : "未发现重复或引文键冲突。"}
      </p>
      {bibliography.findings.length > 0 && <>
        <ol className={styles.findings}>
          {bibliography.findings.slice(0, visibleFindings).map(({ kind, matches }, index) => <li key={`${kind}-${index}`}>
            <h3 data-kind={kind}>{findingLabels[kind]}{kind === "metadata" && "（疑似重复）"}</h3>
            <ul>{matches.map(match => <li key={match.start} className={styles.matchRow}>
              <button type="button" className={styles.match} disabled={!currentReport} onClick={() => locate(match)}>
                <code title={match.key}>{match.key}</code>
                <span className={styles.matchTitle} title={match.title}>{match.title ?? "—"}</span>
                {match.doi && <span className={styles.doi} title={match.doi}>{match.doi}</span>}
                <span className={styles.line}>第 {match.line} 行 <ArrowUpRight size={14} aria-hidden="true" /></span>
              </button>
              <button type="button" className={`quiet ${styles.remove}`} disabled={!currentReport}
                aria-label={`删除条目 ${match.key}（第 ${match.line} 行）`} onClick={() => removeMatch(match)}>
                <Trash2 size={14} aria-hidden="true" /> 删除
              </button>
            </li>)}</ul>
          </li>)}
        </ol>
        {visibleFindings < bibliography.findings.length && <button className={`quiet ${styles.more}`} type="button" onClick={() => setVisibleFindings(value => value + findingsPerPage)}>显示更多</button>}
      </>}
    </section>}
  </div>;
}

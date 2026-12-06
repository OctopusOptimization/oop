"use client";

import { ArrowUpRight, Copy, Download, FileUp, WrapText } from "lucide-react";
import { useRef, useState } from "react";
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
type BibtexResult = ReturnType<typeof organizeBibtex>;

export function FormattingWorkspace() {
  const [mode, setMode] = useState<Mode>("bib");
  const [bib, setBib] = useState("");
  const [latex, setLatex] = useState("");
  const [bibResult, setBibResult] = useState<BibtexResult>();
  const [latexResult, setLatexResult] = useState<string>();
  const [visibleFindings, setVisibleFindings] = useState(findingsPerPage);
  const [notice, setNotice] = useState("");
  const [importError, setImportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const importRevision = useRef(0);

  const bibliography = bibResult?.kind === "success" ? bibResult : undefined;
  const source = mode === "bib" ? bib : latex;
  const output = mode === "bib" ? bibliography?.text : latexResult;
  const error = mode === "bib" ? importError || (bibResult?.kind === "error" ? bibResult.error : "") : "";

  function changeSource(value: string) {
    importRevision.current++;
    setNotice("");
    setImportError("");
    if (mode === "bib") { setBib(value); setBibResult(undefined); }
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
      setBibResult(undefined);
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
    setBibResult(organizeBibtex(bib));
  }

  function locate(match: BibtexFinding["matches"][number]) {
    const input = sourceInput.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(match.start, match.end);
    input.scrollTop = Math.max(0, match.line - 2) * parseFloat(getComputedStyle(input).lineHeight);
  }

  async function copy() {
    if (output === undefined) return;
    try { await navigator.clipboard.writeText(output); setNotice("已复制格式化结果。"); }
    catch { setNotice("无法访问剪贴板，可在结果框中手动复制。"); }
  }

  async function save() {
    if (output === undefined) return;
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

    <div className={styles.compare}>
      <section className={styles.pane} aria-labelledby="formatting-source">
        <div className={styles.paneHead}>
          <h2 id="formatting-source">原文</h2>
          {mode === "bib" && bibliography && <span>{bibliography.count} 条文献</span>}
        </div>
        <textarea key={`source-${mode}`} ref={sourceInput} wrap="off" spellCheck={false} value={source} onChange={event => changeSource(event.target.value)}
          aria-labelledby="formatting-source" maxLength={mode === "bib" ? bibLimit : latexLimit}
          placeholder={mode === "bib" ? "粘贴 BibTeX，或导入 .bib 文件" : "粘贴公式、对齐环境或矩阵源码"} />
      </section>
      <section className={styles.pane} aria-labelledby="formatting-result">
        <div className={styles.paneHead}>
          <h2 id="formatting-result">格式化结果</h2>
          <div className={styles.actions}>
            <button type="button" className="quiet icon-only" aria-label="复制格式化结果" title="复制结果" disabled={output === undefined} onClick={() => void copy()}>
              <Copy size={16} aria-hidden="true" />
            </button>
            <button type="button" className="quiet" disabled={output === undefined || exporting} onClick={() => void save()}>
              <Download size={16} aria-hidden="true" /> 导出 {mode === "bib" ? ".bib" : ".tex"}
            </button>
          </div>
        </div>
        <textarea key={`result-${mode}`} readOnly wrap="off" spellCheck={false} value={output ?? ""} aria-labelledby="formatting-result" />
      </section>
    </div>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.status} role="status">{notice}</p>}
    {mode === "bib" && bibliography && <section className={styles.report} aria-labelledby="bibtex-report">
      <header className={styles.paneHead}>
        <h2 id="bibtex-report">查重报告</h2>
        <span>调整了 {bibliography.changed} 条{bibliography.commented > 0 && ` · ${bibliography.commented} 条含注释，保留原有排版`}</span>
      </header>
      {bibliography.findings.length === 0 ? <p className={styles.status}>未发现重复或引文键冲突。</p> : <>
        <p className={styles.status}>发现 {bibliography.findings.length} 组待核对条目。点击条目跳到原文。</p>
        <ol className={styles.findings}>
          {bibliography.findings.slice(0, visibleFindings).map(({ kind, matches }, index) => <li key={`${kind}-${index}`}>
            <h3 data-kind={kind}>{findingLabels[kind]}{kind === "metadata" && "（疑似重复）"}</h3>
            <ul>{matches.map(match => <li key={match.start}>
              <button type="button" className={styles.match} onClick={() => locate(match)}>
                <code title={match.key}>{match.key}</code>
                <span className={styles.matchTitle} title={match.title}>{match.title ?? "—"}</span>
                {match.doi && <span className={styles.doi} title={match.doi}>{match.doi}</span>}
                <span className={styles.line}>第 {match.line} 行 <ArrowUpRight size={14} aria-hidden="true" /></span>
              </button>
            </li>)}</ul>
          </li>)}
        </ol>
        {visibleFindings < bibliography.findings.length && <button className={`quiet ${styles.more}`} type="button" onClick={() => setVisibleFindings(value => value + findingsPerPage)}>显示更多</button>}
      </>}
    </section>}
  </div>;
}

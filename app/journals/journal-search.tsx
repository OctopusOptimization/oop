"use client";

import { searchJournalsRequest } from "../../lib/journal-api";

import { type FormEvent, useState } from "react";
import { ArrowUpRight, LoaderCircle, Search } from "lucide-react";
import type { CasIndex } from "../../lib/journal-cas";
import type { Journal } from "../../lib/journals";
import { CasRankingsImport, JournalRatings } from "./journal-ratings";
import { EasyScholarSettingsPanel } from "./easyscholar-settings";

const examples = ["Nature", "The Lancet", "Acta Physica Sinica"];
const numberFormat = new Intl.NumberFormat("zh-CN");

type Results =
  | { state: "idle" }
  | { state: "loading"; query: string }
  | { state: "done"; query: string; journals: Journal[] }
  | { state: "error"; query: string; message: string };

function JournalRecord({ journal, cas, first, providerRevision }: { journal: Journal; cas?: CasIndex; first: boolean; providerRevision: number }) {
  const recordIssn = journal.electronicIssn ?? journal.printIssn ?? journal.otherIssns[0];
  const iso = journal.iso;
  const nlm = journal.nlm;
  const [copyStatus, setCopyStatus] = useState("");

  async function copyIso(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus("已复制");
    } catch {
      setCopyStatus("复制失败，可选中文字复制。");
    }
  }

  return (
    <li className="journal-record">
      <div className="journal-identity">
        <h3>{journal.title}</h3>
        {journal.titleSource === "NLM"
          ? <p>刊名与 ISSN 依据 NLM 记录</p>
          : <p>出版社 <span>{journal.publisher ?? "未提供"}</span></p>}
        {recordIssn && !journal.titleSource && (
          <a href={`https://api.crossref.org/journals/${recordIssn}`} target="_blank" rel="noreferrer">
            Crossref 记录 <ArrowUpRight size={15} aria-hidden="true" />
            <span className="sr-only">（在新标签页打开）</span>
          </a>
        )}
      </div>
      <dl className="journal-facts">
        <div className="journal-iso">
          <dt>ISO 4 缩写</dt>
          <dd>
            {iso ? <>
              {iso.value}
              <button className="quiet iso-copy" type="button" aria-label={`复制 ${journal.title} 的 ISO 4 缩写`} onClick={() => void copyIso(iso.value)}>
                复制
              </button>
            </> : "未匹配到 ISO 4 缩写"}
          </dd>
          {iso && <a href={iso.url} target="_blank" rel="noreferrer">{iso.source}</a>}
          {copyStatus && <span className="iso-copy-status" role="status">{copyStatus}</span>}
        </div>
        {nlm && (!iso || journal.titleSource === "NLM") && (
          <div className="journal-iso">
            <dt>NLM 简称</dt>
            <dd>{nlm.value}</dd>
            <a href={`https://www.ncbi.nlm.nih.gov/nlmcatalog/${nlm.nlmId}`} target="_blank" rel="noreferrer">NLM · {nlm.snapshot}</a>
          </div>
        )}
        {journal.printIssn && <div><dt>纸本 ISSN</dt><dd>{journal.printIssn}</dd></div>}
        {journal.electronicIssn && <div><dt>电子 ISSN</dt><dd>{journal.electronicIssn}</dd></div>}
        {journal.otherIssns.length > 0 && (
          <div><dt>{journal.printIssn || journal.electronicIssn ? "其他 ISSN" : "ISSN"}</dt><dd>{journal.otherIssns.join("、")}</dd></div>
        )}
        {!recordIssn && <div><dt>ISSN</dt><dd>未提供</dd></div>}
        {journal.doiCount !== undefined && <div><dt>Crossref 登记 DOI</dt><dd>{numberFormat.format(journal.doiCount)}</dd></div>}
      </dl>
      <JournalRatings journal={journal} cas={cas} initiallyOpen={first} providerRevision={providerRevision} />
    </li>
  );
}

export function JournalSearch() {
  const [input, setInput] = useState("");
  const [results, setResults] = useState<Results>({ state: "idle" });
  const [cas, setCas] = useState<CasIndex>();
  const [providerRevision, setProviderRevision] = useState(0);
  const loading = results.state === "loading";

  async function search(raw: string) {
    const query = raw.trim();
    if (!query || loading) return;

    setInput(query);
    setResults({ state: "loading", query });
    try {
      const response = await searchJournalsRequest(query, AbortSignal.timeout(15000));
      const data = await response.json() as { journals?: Journal[]; message?: string };
      if (response.ok && data.journals) {
        setResults({ state: "done", query, journals: data.journals });
      } else {
        setResults({ state: "error", query, message: data.message ?? "检索失败，请稍后重试。" });
      }
    } catch {
      setResults({ state: "error", query, message: "请求失败，请检查网络后重试。" });
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search(input);
  }

  return (
    <main className="frame main journal-main">
      <section className="tool-intro" aria-labelledby="journals-title">
        <h1 id="journals-title">期刊检索</h1>
        <p>查询 ISO 4 缩写、ISSN 和投稿分区。</p>
        <form className="journal-search" onSubmit={submit}>
          <label htmlFor="journal-query">期刊名称或 ISSN</label>
          <div className="journal-search-row">
            <input id="journal-query" type="search" value={input} onChange={event => setInput(event.target.value)}
              placeholder="例如 The Lancet 或 0140-6736" maxLength={180} required />
            <button className="button primary" type="submit" disabled={loading || !input.trim()}>
              {loading ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
              {loading ? "检索中" : "检索期刊"}
            </button>
          </div>
          <div className="journal-examples">
            <span>示例</span>
            {examples.map(example => (
              <button key={example} type="button" disabled={loading} onClick={() => void search(example)}>{example}</button>
            ))}
          </div>
        </form>
      </section>

      <section className="journal-results" aria-labelledby="journal-results-title">
        <div className="journal-results-head">
          <h2 id="journal-results-title">检索结果</h2>
          <a className="journal-source" href="https://www.crossref.org/documentation/retrieve-metadata/rest-api/"
            target="_blank" rel="noreferrer">
            数据来源 Crossref <ArrowUpRight size={15} aria-hidden="true" />
            <span className="sr-only">（在新标签页打开）</span>
          </a>
        </div>
        <div className="journal-tools">
          <EasyScholarSettingsPanel onChange={() => setProviderRevision(value => value + 1)} />
          <CasRankingsImport onImport={setCas} />
        </div>
        <p className="journal-status" role="status">
          {results.state === "loading" && <>正在检索「{results.query}」…</>}
          {results.state === "error" && <>「{results.query}」检索失败。{results.message}</>}
          {results.state === "done" && (results.journals.length
            ? <>「{results.query}」的相关期刊 · 显示 {results.journals.length} 条</>
            : <>未找到与「{results.query}」匹配的期刊。请试试英文刊名或 ISSN。</>)}
        </p>
        {results.state === "done" && results.journals.length > 0 && (
          <ul className="journal-list" role="list">
            {results.journals.map((journal, index) => (
              <JournalRecord key={`${journal.title}-${index}`} journal={journal} cas={cas} first={index === 0} providerRevision={providerRevision} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

"use client";

import { type ChangeEvent, useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { jcrRequest, scholarRequest } from "../../lib/journal-api";
import { findCasRankings, readCasRankings, type CasIndex } from "../../lib/journal-cas";
import type { EasyScholarRanks, EasyScholarResult } from "../../lib/journal-easyscholar";
import type { JcrResult } from "../../lib/journal-jcr";
import type { Journal } from "../../lib/journals";

export function CasRankingsImport({ onImport }: { onImport: (index: CasIndex) => void }) {
  const [status, setStatus] = useState("");
  const [reading, setReading] = useState(false);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setReading(true);
    try {
      const rankings = readCasRankings(await file.text());
      onImport(rankings);
      setStatus(`已导入 ${rankings.size} 个 ISSN 的分区记录。`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "文件读取失败，请重试。");
    } finally {
      input.value = "";
      setReading(false);
    }
  }

  return (
    <details className="cas-import">
      <summary>导入中科院分区表</summary>
      <p>可导入机构提供的历史数据。请使用 UTF-8 CSV，列名为 ISSN、学科、分区、类别、年份。类别填写大类或小类。文件仅在当前页面读取。</p>
      <input type="file" aria-label="选择中科院分区 CSV" accept=".csv,text/csv" disabled={reading} onChange={event => void handleFile(event)} />
      <span role="status">{reading ? "正在读取文件…" : status}</span>
    </details>
  );
}

function JcrRankings({ query, hasEasyScholarQuartile }: { query: string; hasEasyScholarQuartile: boolean }) {
  const [result, setResult] = useState<JcrResult>();

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    jcrRequest(query, signal).then(async response => {
      if (!response.ok) throw new Error("JCR lookup failed");
      const rank = await response.json() as JcrResult;
      if (!controller.signal.aborted) setResult(rank);
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ state: "unavailable" });
    });
    return () => controller.abort();
  }, [query]);

  if (hasEasyScholarQuartile && (!result || result.state === "unconfigured" || result.state === "unmatched")) return null;
  if (!query) return <p>缺少 ISSN，无法匹配 Clarivate 记录。</p>;
  if (!result) return <p role="status">正在查询 Clarivate…</p>;
  if (result.state === "unconfigured") return <p>Clarivate 直连需要机构订阅。</p>;
  if (result.state === "unavailable") return <p>暂时无法读取{result.year ? ` ${result.year} 数据年的` : ""} JCR 数据。</p>;
  if (result.state === "unmatched") return <p>{result.year} 数据年未匹配到 JIF 分区。</p>;
  return (
    <>
      <p>Clarivate · {result.year} 数据年 · JIF 分区</p>
      <ul>
        {result.ranks.map((rank, index) => (
          <li key={index}><strong>{rank.quartile}</strong> {rank.category}{rank.edition ? `（${rank.edition}）` : ""}{rank.rank ? ` · ${rank.rank}` : ""}</li>
        ))}
      </ul>
    </>
  );
}

function RatingSource({ href, children }: { href: string; children: string }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}<ArrowUpRight size={14} aria-hidden="true" /></a>;
}

const jcrFields = { sci: "SCI · JCR 分区", ssci: "SSCI · JCR 分区", sciif: "影响因子", sciif5: "5 年影响因子", jci: "JCI" } as const;
const casFields = { sciUp: "升级版大类", sciUpSmall: "升级版小类", sciUpTop: "Top 期刊" } as const;
const xinruiFields = { xr: "大类", xrSmall: "小类", xrTop: "Top 期刊", xrWarn: "预警" } as const;

function RankMetrics({ ranks, fields }: { ranks?: EasyScholarRanks; fields: Partial<Record<keyof EasyScholarRanks, string>> }) {
  const entries = (Object.keys(fields) as (keyof EasyScholarRanks)[]).filter(field => ranks?.[field]);
  if (!entries.length) return null;
  return (
    <dl className="easy-rank-fields">
      {entries.map(field => <div key={field}><dt>{fields[field]}</dt><dd>{ranks?.[field]}</dd></div>)}
    </dl>
  );
}

function useEasyScholar(title: string, opened: boolean, revision: number) {
  const [request, setRequest] = useState<{ title: string; revision: number; result: EasyScholarResult }>();
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(11000)]);
    scholarRequest({ action: "lookup", title }, signal).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json() as EasyScholarResult;
      if (!controller.signal.aborted) setRequest({ title, revision, result });
    }).catch(() => {
      if (!controller.signal.aborted) setRequest({ title, revision, result: { state: "unavailable" } });
    });
    return () => controller.abort();
  }, [title, opened, revision]);

  return request?.title === title && request.revision === revision ? request.result : undefined;
}

function EasyScholarStatus({ state }: { state?: EasyScholarResult["state"] }) {
  switch (state) {
    case "matched": return <p>下列 easyScholar 指标按刊名匹配，接口未提供数据年份。</p>;
    case "unset": return <p>可在 <a href="#easyscholar-settings">easyScholar 设置</a> 中添加密钥，查看影响因子和更多分区。</p>;
    case "disabled": return <p>此处已停用 easyScholar。</p>;
    case "unmatched": return <p>easyScholar 未返回该刊的分区或指标。</p>;
    case "invalid": return <p>easyScholar 拒绝了密钥，请在 <a href="#easyscholar-settings">设置</a> 中更新。</p>;
    case "limited": return <p>easyScholar 查询过于频繁，请稍后重新检索。</p>;
    case "unavailable": return <p>暂时无法查询 easyScholar，请稍后重试。</p>;
    default: return <p>正在查询 easyScholar…</p>;
  }
}

export function JournalRatings({ journal, cas, initiallyOpen, providerRevision }: { journal: Journal; cas?: CasIndex; initiallyOpen: boolean; providerRevision: number }) {
  const [opened, setOpened] = useState(initiallyOpen);
  const easy = useEasyScholar(journal.title, opened, providerRevision);
  const ranks = easy?.state === "matched" ? easy.ranks : undefined;
  const primaryIssns = [journal.printIssn, journal.electronicIssn].filter(issn => issn !== undefined);
  const issns = [...primaryIssns, ...journal.otherIssns];
  const query = new URLSearchParams([...new Set(issns)].slice(0, 8).map(issn => ["issn", issn])).toString();
  const primaryCas = findCasRankings(cas, primaryIssns);
  const casRanks = primaryCas.length ? primaryCas : findCasRankings(cas, journal.otherIssns);

  return (
    <details className="journal-ratings" open={initiallyOpen} onToggle={event => {
      if (event.currentTarget.open) setOpened(true);
    }}>
      <summary>投稿分区</summary>
      {opened && <div className="easy-rank-status" role="status"><EasyScholarStatus state={easy?.state} /></div>}
      <div className="journal-rating-grid">
        <div>
          <h4>新锐分区</h4>
          {ranks && (ranks.xr || ranks.xrSmall || ranks.xrTop || ranks.xrWarn) && <>
            <p>easyScholar</p>
            <RankMetrics ranks={ranks} fields={xinruiFields} />
          </>}
          {journal.xinrui ? <>
            <p>{journal.xinrui.year} 年版 · 学科大类</p>
            <ul>{journal.xinrui.zones.map(({ category, zone }) => <li key={`${category}-${zone}`}><strong>{zone}</strong> {category}</li>)}</ul>
          </> : !ranks?.xr && <p>2026 年存档未同时匹配刊名和 ISSN。</p>}
          {journal.xinrui?.url
            ? <RatingSource href={journal.xinrui.url}>新锐官方记录</RatingSource>
            : <RatingSource href="https://kjc.cdmc.edu.cn/art/2026/4/1/art_299_101218.html">2026 年版存档</RatingSource>}
          <RatingSource href="https://www.xr-scholar.com/Guide">新锐学术查询</RatingSource>
        </div>
        <div>
          <h4>JCR 分区</h4>
          {ranks && Object.keys(jcrFields).some(field => ranks[field as keyof EasyScholarRanks]) && <>
            <p>easyScholar</p>
            <RankMetrics ranks={ranks} fields={jcrFields} />
          </>}
          {opened && (query || (!ranks?.sci && !ranks?.ssci)) && (
            <JcrRankings query={query} hasEasyScholarQuartile={Boolean(ranks?.sci || ranks?.ssci)} />
          )}
          <RatingSource href="https://jcr.clarivate.com/">Clarivate 查询</RatingSource>
        </div>
        <div>
          <h4>中科院分区</h4>
          {ranks && (ranks.sciUp || ranks.sciUpSmall || ranks.sciUpTop) && <>
            <p>easyScholar · 中科院历史分区</p>
            <RankMetrics ranks={ranks} fields={casFields} />
          </>}
          {casRanks.length ? <>
            <p>{casRanks[0].year} 年版 · 本地导入</p>
            <ul>{casRanks.map(({ category, zone, level }, index) => <li key={index}><strong>{zone}</strong> {level} · {category}</li>)}</ul>
          </> : <p>{cas ? "导入的分区表未匹配到 ISSN。" : ranks?.sciUp || ranks?.sciUpSmall ? "可导入机构分区表核对年份。" : "可导入机构提供的历史分区表。"}</p>}
          <RatingSource href="https://las.cas.cn/news/tzgg/202603/t20260327_8178738.html">停止更新公告</RatingSource>
        </div>
      </div>
    </details>
  );
}

import type { JournalZone } from "./journal-index";
import { parseIssn } from "./issn";

type CasRank = JournalZone & { level: "大类" | "小类"; year: number };
export type CasIndex = Map<string, CasRank[]>;

function readRow(line: string): string[] {
  return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(cell => cell.trim().replace(/^"(.*)"$/, "$1").replace(/""/g, '"'));
}

export function readCasRankings(text: string): CasIndex {
  const [header, ...lines] = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const fields = readRow(header);
  const columns = ["ISSN", "学科", "分区", "类别", "年份"].map(field => fields.indexOf(field));
  if (columns.includes(-1)) throw new Error("表头需要包含 ISSN、学科、分区、类别、年份。");

  const index: CasIndex = new Map();
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const row = readRow(line);
    const [rawIssn, category, rawZone, level, year] = columns.map(column => row[column] ?? "");
    const issn = parseIssn(rawIssn);
    const zone = /^[1-4](?=\s*区?$)/.exec(rawZone)?.[0];
    if (!issn || !category || !zone ||
        (level !== "大类" && level !== "小类") || !/^(?:200[4-9]|201\d|202[0-5])$/.test(year)) {
      throw new Error(`第 ${i + 2} 行的 ISSN、学科、分区、类别或年份无效。`);
    }
    const ranks = index.get(issn) ?? [];
    ranks.push({ category, zone: `${zone}区`, level, year: Number(year) });
    index.set(issn, ranks);
  }
  if (!index.size) throw new Error("文件中没有期刊分区记录。");
  return index;
}

export function findCasRankings(index: CasIndex | undefined, issns: string[]): CasRank[] {
  const ranks = issns.flatMap(issn => index?.get(issn) ?? []);
  const latestYear = Math.max(...ranks.map(rank => rank.year));
  const latest = ranks.filter(rank => rank.year === latestYear);
  return [...new Map(latest.map(rank => [JSON.stringify([rank.level, rank.category, rank.zone]), rank])).values()];
}

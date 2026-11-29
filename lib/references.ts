export type Name = { given?: string; family?: string; literal?: string };
export type DateParts = { "date-parts": number[][] };
export type Reference = {
  id: string;
  type: string;
  title: string;
  author?: Name[];
  issued?: DateParts;
  accessed?: DateParts;
  "container-title"?: string;
  DOI?: string;
  ISBN?: string;
  PMID?: string;
  URL?: string;
  volume?: string;
  issue?: string;
  page?: string;
  publisher?: string;
  "publisher-place"?: string;
  edition?: string;
  genre?: string;
  archive?: string;
  archive_location?: string;
  language?: string;
};
export type InputKind = "doi" | "arxiv" | "isbn" | "pmid" | "url" | "title";
export type LookupResult = {
  kind: InputKind;
  source?: string;
  item?: Reference;
  candidates?: Reference[];
  message?: string;
};
export type InputMode = "lines" | "list";
export const batchLimit = 50;
export const labels: Record<InputKind, string> = {
  doi: "DOI", arxiv: "arXiv", isbn: "ISBN", pmid: "PMID", url: "网址", title: "文本检索",
};

const numbered = /^\s*(?:\[\d{1,3}\]|【\d{1,3}】|[（(]\d{1,3}[)）]|\d{1,3}[、．]|\d{1,3}[.)](?=\s))\s*/;

export function splitInput(value: string, mode: InputMode): string[] {
  const lines = value.replace(/\r/g, "").split("\n");
  if (mode === "lines") return lines.map(line => line.trim()).filter(Boolean);
  const nonempty = lines.map(line => line.trim()).filter(
    line => line && !/^(?:参考文献|references|bibliography|works cited)\s*[:：]?$/i.test(line),
  );
  if (nonempty.some(line => numbered.test(line))) {
    const entries: string[] = [];
    for (const line of nonempty) {
      if (numbered.test(line) || !entries.length) entries.push(line.replace(numbered, ""));
      else entries[entries.length - 1] += " " + line;
    }
    return entries.filter(Boolean);
  }

  const groups = value.replace(/\r/g, "").trim().split(/\n\s*\n/).map(group =>
    group.split("\n").map(line => line.trim()).filter(line => nonempty.includes(line)),
  ).filter(group => group.length);
  if (groups.length > 1) return groups.map(group => group.join(" "));
  const entries: string[] = [];
  for (const line of nonempty) {
    const previous = entries.at(-1);
    if (previous && (/^(?:https?:\/\/|doi\s*[:：]|pp?\.?\s+\d)/i.test(line) || !/[.。!?！？)\]）】]$/.test(previous))) {
      entries[entries.length - 1] += " " + line;
    } else entries.push(line);
  }
  return entries;
}

function stripEnd(value: string): string {
  let text = value.replace(/[.,;:。；，、>\]】]+$/g, "");
  while (text.endsWith(")") && (text.match(/\)/g)?.length ?? 0) > (text.match(/\(/g)?.length ?? 0)) {
    text = text.slice(0, -1);
  }
  return text;
}

function validIsbn(value: string): boolean {
  if (/^\d{9}[\dX]$/.test(value)) {
    return [...value].reduce((sum, digit, i) => sum + (digit === "X" ? 10 : Number(digit)) * (10 - i), 0) % 11 === 0;
  }
  return /^97[89]\d{10}$/.test(value) &&
    [...value].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

export function identify(raw: string): { kind: InputKind; value: string } {
  const text = raw.trim().replace(/^[<「“]+|[>」”]+$/g, "");
  const arxiv = text.match(/(?:arxiv\s*[:：]\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|\b10\.48550\/arxiv\.)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z][a-z.-]+\/\d{7}(?:v\d+)?)/i)
    ?? text.match(/^(\d{4}\.\d{4,5}(?:v\d+)?|[a-z][a-z.-]+\/\d{7}(?:v\d+)?)$/i);
  if (arxiv) return { kind: "arxiv", value: arxiv[1] };
  const doiUrl = text.match(/\bhttps?:\/\/(?:dx\.)?doi\.org\/([^?#\s"'<>，。；]+)/i);
  if (doiUrl) {
    try {
      const doi = stripEnd(decodeURIComponent(doiUrl[1]));
      if (/^10\.\d{4,9}\/\S+$/i.test(doi)) return { kind: "doi", value: doi };
    } catch {}
  }
  const doi = text.match(/\b10\.\d{4,9}\/[^\s"'<>，。；]+/i);
  if (doi) return { kind: "doi", value: stripEnd(doi[0]) };
  const isbnMatch = text.match(/\bISBN(?:-1[03])?\s*[:：]?\s*((?:\d[\s-]?){9}(?:(?:\d[\s-]?){3}\d|[\dX]))/i);
  const isbn = (isbnMatch?.[1] ?? text).replace(/[\s-]/g, "").toUpperCase();
  if (validIsbn(isbn)) return { kind: "isbn", value: isbn };
  const pmid = text.match(/(?:\b(?:PMID|PubMed\s*ID)\s*[:：]?\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/|https?:\/\/(?:www\.)?ncbi\.nlm\.nih\.gov\/pubmed\/)(\d{1,9})/i)
    ?? text.match(/^(\d{1,9})$/);
  if (pmid) return { kind: "pmid", value: pmid[1] };
  if (/^(?:https?:\/\/|www\.)\S+$/i.test(text)) {
    try {
      const url = new URL(stripEnd(/^www\./i.test(text) ? "https://" + text : text));
      if (!url.username && !url.password) return { kind: "url", value: url.href };
    } catch {}
  }
  return { kind: "title", value: text };
}

export function normalizedTitle(value: string): string {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]/gu, "");
}

export function authorLabel(item: Reference): string {
  return item.author?.map(name => name.literal || [name.given, name.family].filter(Boolean).join(" ")).join("、") ?? "";
}

export function yearOf(item: Reference): number | undefined {
  return item.issued?.["date-parts"]?.[0]?.[0];
}

export function textDate(value?: string): DateParts | undefined {
  if (!value) return undefined;
  const match = value.match(/\b(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})(?:[-/](0?[1-9]|1[0-2])(?:[-/](0?[1-9]|[12]\d|3[01]))?)?\b/);
  return match ? { "date-parts": [match.slice(1).filter(Boolean).map(Number)] } : undefined;
}

export function nameFromString(value: string): Name {
  const name = value.trim();
  if (name.includes(",")) {
    const [family, ...given] = name.split(",");
    return { family: family.trim(), given: given.join(",").trim() };
  }
  if (/^[\p{Script=Han}·・]+$/u.test(name)) return { family: name };
  const parts = name.split(/\s+/);
  return parts.length > 1 ? { family: parts.at(-1), given: parts.slice(0, -1).join(" ") } : { literal: name };
}

export const exampleLines = [
  "10.1038/nature14539",
  "https://arxiv.org/abs/1706.03762v7",
  "ISBN 9780140328721",
  "PMID 29052630",
].join("\n");

export const exampleList = [
  "[1] LeCun Y, Bengio Y, Hinton G. Deep learning.",
  "Nature, 2015, 521: 436–444. DOI: 10.1038/nature14539",
  "[2] Vaswani A, Shazeer N, Parmar N, et al. Attention Is All You Need.",
  "Advances in Neural Information Processing Systems, 2017.",
].join("\n");



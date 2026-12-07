import citationCorrections from "./data/citation-corrections.json";

export type Name = { given?: string; family?: string; literal?: string };
const institution = /\b(?:school|college|department|faculty|division|university|institut(?:e|ion)|laborator(?:y|ies)|cent(?:er|re)|hospital)\b/i;

function isAffiliation(person: Name): boolean {
  const name = person.literal ?? [person.family, person.given].filter(Boolean).join(", ");
  const segments = name.split(/[,，]/);
  return /^(?:affiliation|institutional address)\s*[:：]/i.test(name) ||
    (institution.test(name) && (segments.length >= 3 || (segments.length === 2 && /\b\d{4,6}\b/.test(name))));
}

export function cleanCitationAuthors(authors?: Name[]): Name[] | undefined {
  // Some publishers deposit department addresses as corporate authors.
  if (!authors?.some(person => person.given && person.family && !isAffiliation(person))) return authors;
  return authors.filter(person => !isAffiliation(person));
}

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
  publisherVerified?: boolean;
};

export function publisherAuthors(names: string[], existing?: Name[]): Name[] | undefined {
  const authors = names.map(literal => ({ literal })).filter(person => !isAffiliation(person));
  if (!authors.length) return existing;
  const known = new Map<string, Name>();
  for (const name of existing ?? []) {
    const parts = [name.given, name.family].filter(Boolean);
    known.set(normalizedTitle(name.literal ?? parts.join(" ")), name);
    known.set(normalizedTitle(name.literal ?? parts.reverse().join(" ")), name);
  }
  if (authors.length < (existing?.length ?? 0)) {
    const confirmed = new Set(authors.map(name => known.get(normalizedTitle(name.literal))));
    if (existing?.some(name => !confirmed.has(name) && !(name.literal && institution.test(name.literal)))) return existing;
  }
  return authors.map(name => {
    if (/^[^,]+,\s*[^,]+$/.test(name.literal)) return nameFromString(name.literal);
    return known.get(normalizedTitle(name.literal)) ?? name;
  });
}
export type InputKind = "doi" | "arxiv" | "isbn" | "pmid" | "url" | "title";
export type LookupResult = {
  kind: InputKind;
  source?: string;
  item?: Reference;
  candidates?: Reference[];
  message?: string;
  retryable?: boolean;
};

type CitationCorrection = {
  volume?: string;
  issue?: string;
  page?: string;
  earlyPage?: string;
  journal?: string;
  previousJournal?: string;
  reversedAuthors?: Name[];
};
const corrections: Readonly<Record<string, CitationCorrection>> = citationCorrections;

export function normalizedDoi(value?: string): string | undefined {
  return value?.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi\s*[:：]\s*)/i, "").toLowerCase() || undefined;
}

export function correctCitationMetadata(item: Reference): Reference {
  const author = cleanCitationAuthors(item.author);
  const doi = normalizedDoi(item.DOI);
  const correction = item.type === "article-journal" && doi ? corrections[doi] : undefined;
  if (!correction) return { ...item, author };

  const journal = item["container-title"];
  const page = item.page?.replace(/\s+/g, "").replace(/[-–—]+/g, "-");
  return {
    ...item,
    author: author?.map(person => correction.reversedAuthors?.find(
      name => person.given === name.family && person.family === name.given && !person.literal,
    ) ?? person),
    "container-title": correction.journal && (!journal || journal === correction.previousJournal) ? correction.journal : journal,
    volume: item.volume ?? correction.volume,
    issue: item.issue ?? correction.issue,
    page: !item.page || page === correction.earlyPage ? correction.page ?? item.page : item.page,
  };
}

export const batchLimit = 50;
export const referenceInputLimit = 3000;
export const labels: Record<InputKind, string> = {
  doi: "DOI", arxiv: "arXiv", isbn: "ISBN", pmid: "PMID", url: "网址", title: "文本检索",
};

const numbered = /^(?:\[\d{1,3}\]|【\d{1,3}】|[（(]\d{1,3}[)）]|\d{1,3}[、．)）]|\d{1,3}\.(?=\s))\s*/;

export function normalizeReferenceInput(value: string): string {
  return value.trim().replace(numbered, "").trim();
}

export function splitReferenceList(value: string, eachLine = false): string[] {
  const lines = value.split(/\r\n|\r|\n/).map(line => line.trim().replace(/(?<!\\)\\$/, "").trimEnd()).filter(
    line => !/^(?:参考文献|references|bibliography|works cited)\s*[:：]?$/i.test(line),
  );
  if (eachLine) return lines.map(normalizeReferenceInput).filter(Boolean);

  if (lines.some(line => numbered.test(line))) {
    const entries: string[][] = [];
    for (const line of lines) {
      if (!line) continue;
      if (numbered.test(line) || entries.length === 0) entries.push([]);
      const body = normalizeReferenceInput(line);
      if (body) entries.at(-1)?.push(body);
    }
    return entries.flatMap(entry => entry.length ? [entry.join(" ")] : []);
  }

  const groups = lines.join("\n").trim().split(/\n{2,}/);
  if (groups.length > 1) return groups.map(group => group.replace(/\n/g, " "));
  return lines.filter(Boolean);
}

export function quotedCitation(value: string) {
  const match = /[“"「『]([\s\S]{8,}?)[”"」』]/.exec(value);
  if (!match) return undefined;
  const before = value.slice(0, match.index);
  const after = value.slice(match.index + match[0].length);
  if (!/\b(?:18|19|20)\d{2}\b/.test(before + " " + after)) return undefined;
  const title = match[1].replace(/[,.，。]+\s*$/, "").replace(/\s+/g, " ").trim();
  return { title, authors: before, publication: after };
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

export const exampleReferences = [
  "LeCun Y, Bengio Y, Hinton G. Deep learning.\nNature, 2015, 521: 436–444. DOI: 10.1038/nature14539",
  "https://arxiv.org/abs/1706.03762v7",
  "ISBN 9780140328721",
  "PMID 29052630",
];



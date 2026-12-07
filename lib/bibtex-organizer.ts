import { compareBibtexFields, keepBibtexField } from "./bibtex-fields";

type Field = { name: string; source: string; literal?: string; separator: number; start: number; end: number };
type Entry = {
  type: string; key: string; open: string; fields: Field[]; start: number; end: number; line: number; hasComments: boolean;
};
type Match = { key: string; title?: string; doi?: string; start: number; end: number; line: number };
export type BibtexFinding = { kind: "key" | "doi" | "metadata"; matches: Match[] };

const header = /@([a-z][a-z0-9_-]*)\s*([({])/iy;
const identifier = /[^\s@(){}",=#%]+/y;
const specialEntries = new Set(["string", "preamble", "comment"]);

function readMatch(pattern: RegExp, source: string, position: number) {
  pattern.lastIndex = position;
  return pattern.exec(source);
}

function lineBreaks(value: string) {
  return value.match(/\r\n|\r|\n/g)?.length ?? 0;
}

class BibtexSyntaxError extends Error {
  constructor(message: string, readonly offset: number) {
    super(message);
  }
}

class BibtexReader {
  private index = 0;
  private hasComments = false;

  constructor(private readonly source: string) {}

  private current() { return this.source[this.index]; }

  private fail(message: string): never { throw new BibtexSyntaxError(message, this.index); }

  private skipComment() {
    while (this.index < this.source.length && !/[\r\n]/.test(this.current())) this.index++;
  }

  private skipTrivia() {
    while (this.index < this.source.length) {
      if (/\s/.test(this.current())) this.index++;
      else if (this.current() === "%") {
        this.hasComments = true;
        this.skipComment();
      } else break;
    }
  }

  private readIdentifier(message: string) {
    const match = readMatch(identifier, this.source, this.index);
    if (!match) return this.fail(message);
    this.index += match[0].length;
    return match[0];
  }

  private readDelimited(open: string) {
    const start = ++this.index;
    let braces = open === "{" ? 1 : 0;
    let parentheses = open === "(" ? 1 : 0;
    while (this.index < this.source.length) {
      const char = this.source[this.index++];
      if (char === "\\" && /[{}"\\]/.test(this.current() ?? "")) this.index++;
      else if (char === "{") braces++;
      else if (char === "}" && braces > 0) {
        if (--braces === 0 && open === "{") return this.source.slice(start, this.index - 1);
      } else if (braces === 0) {
        if (open === "\"" && char === "\"") return this.source.slice(start, this.index - 1);
        if (open === "(" && char === "(") parentheses++;
        if (open === "(" && char === ")" && --parentheses === 0) return this.source.slice(start, this.index - 1);
        if (open === "(" && char === "\"") {
          this.index--;
          this.readDelimited("\"");
        }
      }
    }
    return this.fail("缺少闭合的括号或引号。");
  }

  private readTerm() {
    const open = this.current();
    if (open === "{" || open === "\"") return this.readDelimited(open);
    const value = this.readIdentifier("缺少 BibTeX 字段值。");
    return /^\d+$/.test(value) ? value : undefined;
  }

  private readField(separator: number): Field {
    const fieldStart = this.index;
    const name = this.readIdentifier("缺少 BibTeX 字段名。");
    this.skipTrivia();
    if (this.current() !== "=") this.fail(`字段 ${name} 缺少等号。`);
    this.index++;
    this.skipTrivia();
    const start = this.index;
    let literal = this.readTerm();
    let end = this.index;
    this.skipTrivia();
    while (this.current() === "#") {
      this.index++;
      this.skipTrivia();
      this.readTerm();
      literal = undefined;
      end = this.index;
      this.skipTrivia();
    }
    return { name, source: this.source.slice(start, end), literal, separator, start: fieldStart, end };
  }

  readEntries() {
    const entries: Entry[] = [];
    let previous = 0;
    let line = 1;
    while (this.index < this.source.length) {
      if (this.current() === "%") {
        this.skipComment();
        continue;
      }
      const start = this.index;
      const match = this.current() === "@" ? readMatch(header, this.source, start) : null;
      if (!match) { this.index++; continue; }
      const [, type, open] = match;
      this.index += match[0].length;
      if (specialEntries.has(type.toLowerCase())) {
        this.index--;
        this.readDelimited(open);
        continue;
      }
      line += lineBreaks(this.source.slice(previous, start));
      previous = start;
      this.hasComments = false;
      this.skipTrivia();
      const key = this.readIdentifier("缺少引文键。");
      this.skipTrivia();
      const close = open === "{" ? "}" : ")";
      const fields: Field[] = [];
      while (this.current() === ",") {
        const separator = this.index++;
        this.skipTrivia();
        if (this.current() === close) break;
        fields.push(this.readField(separator));
      }
      if (this.current() !== close) this.fail(`条目 ${key} 缺少逗号或结束括号。`);
      this.index++;
      entries.push({ type, key, open, fields, start, end: this.index, line, hasComments: this.hasComments });
    }
    return entries;
  }
}

function literal(entry: Entry, name: string) {
  const fields = entry.fields.filter(field => field.name.toLowerCase() === name);
  return fields.length === 1 ? fields[0].literal : undefined;
}

function normalizeDoi(value?: string) {
  if (!value) return undefined;
  const raw = value.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "");
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* Keep the DOI as entered. */ }
  return /^10\.\d{4,9}\/\S+$/i.test(decoded) ? decoded.toLowerCase() : undefined;
}

function comparable(value?: string) {
  if (!value || value.includes("\\")) return undefined;
  return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function duplicateFindings(entries: Entry[]) {
  const key = new Map<string, Match[]>();
  const doi = new Map<string, Match[]>();
  const metadata = new Map<string, Match[]>();
  function add(group: Map<string, Match[]>, fingerprint: string, match: Match) {
    const matches = group.get(fingerprint);
    if (matches) matches.push(match);
    else group.set(fingerprint, [match]);
  }

  for (const entry of entries) {
    const title = literal(entry, "title");
    const identifier = normalizeDoi(literal(entry, "doi")) ?? normalizeDoi(literal(entry, "url"));
    const match = { key: entry.key, title: title?.replace(/\s+/g, " ").trim(), doi: identifier, start: entry.start, end: entry.end, line: entry.line };
    add(key, entry.key, match);
    if (identifier) add(doi, identifier, match);
    const normalizedTitle = comparable(title);
    const author = comparable(literal(entry, "author"));
    const date = literal(entry, "year")?.trim() ?? literal(entry, "date")?.trim();
    const year = date?.match(/^\d{4}(?=$|-)/)?.[0];
    if (normalizedTitle && author && year) add(metadata, `${normalizedTitle}|${author}|${year}`, match);
  }

  const findings: BibtexFinding[] = [];
  for (const [kind, groups] of [["key", key], ["doi", doi], ["metadata", metadata]] as const) {
    for (const matches of groups.values()) {
      if (matches.length < 2) continue;
      if (kind === "metadata" && (matches.every(match => match.key === matches[0].key)
        || (matches[0].doi && matches.every(match => match.doi === matches[0].doi)))) continue;
      findings.push({ kind, matches });
    }
  }
  return findings;
}

function removeFieldsInPlace(source: string, entry: Entry, excluded: ReadonlySet<string>) {
  let cursor = entry.start;
  const parts: string[] = [];
  for (const field of entry.fields) {
    if (keepBibtexField(field.name, excluded)) continue;
    parts.push(source.slice(cursor, field.separator), source.slice(field.separator + 1, field.start));
    cursor = field.end;
  }
  parts.push(source.slice(cursor, entry.end));
  return parts.join("");
}

export function organizeBibtex(source: string, excludedFields: readonly string[] = []) {
  let entries: Entry[];
  try {
    entries = new BibtexReader(source).readEntries();
  } catch (error) {
    if (!(error instanceof BibtexSyntaxError)) throw error;
    return { kind: "error", reason: "syntax", error: `第 ${1 + lineBreaks(source.slice(0, error.offset))} 行，${error.message}` } as const;
  }
  if (!entries.length) return { kind: "error", reason: "empty", error: "没有找到可整理的 BibTeX 条目。" } as const;

  const newline = source.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const parts: string[] = [];
  const excluded = new Set(excludedFields);
  const present = new Set<string>();
  let cursor = 0;
  let changed = 0;
  for (const entry of entries) {
    for (const field of entry.fields) present.add(field.name.toLowerCase());
    const original = source.slice(entry.start, entry.end);
    let formatted = original;
    if (entry.hasComments && excluded.size) {
      formatted = removeFieldsInPlace(source, entry, excluded);
    } else if (!entry.hasComments && entry.fields.length) {
      const fields = entry.fields.filter(field => keepBibtexField(field.name, excluded))
        .sort((a, b) => compareBibtexFields(a.name, b.name));
      const close = entry.open === "{" ? "}" : ")";
      formatted = [`@${entry.type}${entry.open}${entry.key},`, ...fields.map(field => `\t${field.name} = ${field.source},`), close].join(newline);
    }
    if (formatted !== original) changed++;
    parts.push(source.slice(cursor, entry.start), formatted);
    cursor = entry.end;
  }
  parts.push(source.slice(cursor));
  return {
    kind: "success", text: parts.join(""), count: entries.length, changed,
    commented: entries.filter(entry => entry.hasComments).length,
    fields: [...present].sort(compareBibtexFields),
    findings: duplicateFindings(entries),
  } as const;
}

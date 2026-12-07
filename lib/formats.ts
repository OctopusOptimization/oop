import type { BibtexAnnotationConfig, BibtexEntry } from "@citation-js/core";
import { compareBibtexFields, keepBibtexField } from "./bibtex-fields";
import { correctCitationMetadata, normalizedTitle, yearOf, type Reference } from "./references";

export const defaultFormat = { id: "bibtex", label: "BibTeX · LaTeX", short: "BibTeX", locale: "en-US" } as const;

export const formats = [
  { id: "gb-2025-numeric", label: "GB/T 7714—2025 · 顺序编码", short: "GB/T 7714", locale: "zh-CN" },
  { id: "gb-2025-author-date", label: "GB/T 7714—2025 · 著者–出版年", short: "GB/T 7714", locale: "zh-CN" },
  { id: "gb-2015-numeric", label: "GB/T 7714—2015 · 顺序编码", short: "GB/T 7714", locale: "zh-CN" },
  { id: "gb-2015-author-date", label: "GB/T 7714—2015 · 著者–出版年", short: "GB/T 7714", locale: "zh-CN" },
  { id: "apa-7", label: "APA · 第 7 版", short: "APA", locale: "en-US" },
  { id: "mla-9", label: "MLA · 第 9 版", short: "MLA", locale: "en-US" },
  { id: "chicago-author-date", label: "Chicago · 著者–出版年", short: "Chicago", locale: "en-US" },
  { id: "harvard-cite-them-right", label: "Harvard · Cite Them Right", short: "Harvard", locale: "en-GB" },
  { id: "ieee", label: "IEEE", short: "IEEE", locale: "en-US" },
  defaultFormat,
] as const;
export type Format = typeof formats[number];
export type Output = { text: string; html?: string; bibtexFields?: string[] };
const libraries = () => Promise.all([
  import("@citation-js/core"), import("@citation-js/plugin-csl"), import("@citation-js/plugin-bibtex"),
]);
const styleFiles = new Map<string, Promise<string>>();

function readStyle(filename: string): Promise<string> {
  const saved = styleFiles.get(filename);
  if (saved) return saved;
  const next = fetch("/styles/" + filename).then(response => {
    if (!response.ok) throw new Error("无法加载引文样式");
    return response.text();
  }).catch(error => {
    styleFiles.delete(filename);
    throw error;
  });
  styleFiles.set(filename, next);
  return next;
}

function uniqueKeys(items: Reference[]): Reference[] {
  const occupied = new Set<string>();
  return items.map(item => {
    const first = item.author?.[0];
    const family = normalizedTitle(first?.family ?? first?.literal ?? "").replace(/[^a-z]/g, "");
    const word = item.title.normalize("NFKD").toLowerCase().match(/[a-z][a-z0-9]{2,}/g)?.find(value => !["the", "and", "for", "with"].includes(value));
    const base = (family || "ref") + (yearOf(item) ?? "") + (word?.slice(0, 20) ?? "");
    let id = base;
    for (let suffix = 2; occupied.has(id); suffix++) id = base + "x" + suffix;
    occupied.add(id);
    return { ...item, id, "citation-key": id };
  });
}

function formatBibtex(entries: BibtexEntry[], { annotationMarker, namedAnnotationMarker }: BibtexAnnotationConfig, excluded: ReadonlySet<string>): string {
  return entries.map(({ type, label, properties, annotations }) => {
    const fields = Object.entries(properties).sort(([first], [second]) => compareBibtexFields(first, second));
    const lines = [`@${type}{${label},`];
    for (const [field, value] of fields) {
      if (!keepBibtexField(field, excluded)) continue;
      // Citation.js protects every capitalized word. Keep protection for abbreviations, mixed case, and TeX.
      const formatted = field === "title" ? value.replace(/(?<!\\)\{([A-Z][a-z]+|A)\}/g, "$1") : value;
      lines.push(`\t${field} = {${formatted}},`);
      for (const [name, annotation] of Object.entries(annotations?.[field] ?? {})) {
        const suffix = name === "default" ? "" : namedAnnotationMarker + name;
        lines.push(`\t${field}${annotationMarker}${suffix} = {${annotation}},`);
      }
    }
    lines.push("}");
    return lines.join("\n");
  }).join("\n");
}

const safeElements = new Set(["a", "b", "br", "div", "em", "i", "p", "small", "span", "strong", "sub", "sup", "u"]);
const safeClasses = new Set(["csl-bib-body", "csl-entry", "csl-left-margin", "csl-right-inline", "csl-block", "csl-indent"]);

function cleanBibliography(html: string): string {
  const source = new DOMParser().parseFromString(html, "text/html");
  const target = document.createElement("div");
  function append(node: Node, parent: HTMLElement) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(node.textContent ?? ""));
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.tagName.toLowerCase();
    if (!safeElements.has(tag)) return;
    const next = document.createElement(tag);
    const className = Array.from(node.classList).filter(name => safeClasses.has(name)).join(" ");
    if (className) next.className = className;
    const style = (node as HTMLElement).style;
    if (style?.fontVariant === "small-caps") next.style.fontVariant = "small-caps";
    if (style?.fontStyle === "italic") next.style.fontStyle = "italic";
    if (style?.fontWeight === "bold") next.style.fontWeight = "bold";
    if (style?.textDecoration === "underline") next.style.textDecoration = "underline";
    if (tag === "a") {
      try {
        const href = new URL(node.getAttribute("href") ?? "");
        if (["https:", "http:"].includes(href.protocol) && !href.username && !href.password) {
          next.setAttribute("href", href.href);
          next.setAttribute("target", "_blank");
          next.setAttribute("rel", "noreferrer");
        }
      } catch {}
    }
    parent.appendChild(next);
    node.childNodes.forEach(child => append(child, next));
  }
  source.body.childNodes.forEach(node => append(node, target));
  return target.innerHTML;
}

export async function formatReferences(items: Reference[], format: Format, {
  abbreviateJournals = false, excludedFields = [],
}: { abbreviateJournals?: boolean; excludedFields?: readonly string[] } = {}): Promise<Output> {
  if (!items.length) return { text: "" };
  const [[{ Cite, plugins }], iso4] = await Promise.all([
    libraries(),
    format.id === "bibtex" && abbreviateJournals ? import("./journal-iso4") : undefined,
  ]);
  const corrected = items.map(correctCitationMetadata);
  const records = iso4 ? corrected.map(item => {
    const title = item["container-title"];
    if (item.type !== "article-journal" || !title) return item;
    const abbreviation = iso4.findJournalIso4(title);
    return abbreviation ? { ...item, "container-title": abbreviation.value } : item;
  }) : corrected;
  const cite = new Cite(uniqueKeys(records));
  if (format.id === "bibtex") {
    const entries = cite.format("bibtex", { format: "object" });
    return {
      text: formatBibtex(entries, plugins.config.get("@bibtex").biber, new Set(excludedFields)),
      bibtexFields: [...new Set(entries.flatMap(entry => Object.keys(entry.properties).map(field => field.toLowerCase())))],
    };
  }

  const config = plugins.config.get("@csl");
  const [style, locale] = await Promise.all([
    readStyle(format.id + ".csl"),
    format.locale === "zh-CN" ? readStyle("locales-zh-CN.xml") : format.locale === "en-GB" ? readStyle("locales-en-GB.xml") : undefined,
  ]);
  if (!config.styles.has(format.id)) config.styles.add(format.id, style);
  if (locale && !config.locales.has(format.locale)) config.locales.add(format.locale, locale);
  const options = { template: format.id, lang: format.locale };
  return {
    text: cite.format("bibliography", { ...options, format: "text" }).trim(),
    html: cleanBibliography(cite.format("bibliography", { ...options, format: "html", hyperlinks: true })),
  };
}

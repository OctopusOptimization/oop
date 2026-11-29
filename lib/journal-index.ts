import isoCatalog from "./data/journal-iso.json";
import xinruiCatalog from "./data/xinrui-2026.json";
import { normalizedTitle } from "./references";
import { findJournalIso4, type JournalIso } from "./journal-iso4";

export type NlmAbbreviation = { value: string; nlmId: string; snapshot: string };
export type JournalZone = { category: string; zone: string };
export type XinruiRanking = { year: number; zones: JournalZone[]; url?: string };

export type NlmJournal = { title: string; printIssn?: string; electronicIssn?: string; nlm: NlmAbbreviation };

function comparisonTitle(title: string): string {
  return normalizedTitle(title.replace(/^the\s+/i, ""));
}

const nlmIndex = new Map<string, NlmJournal | null>();
const nlmTitles = new Map<string, NlmJournal | null>();
for (const [value, nlmId, title, print, electronic] of isoCatalog.records) {
  const journal = { title, printIssn: print || undefined, electronicIssn: electronic || undefined, nlm: { value, nlmId, snapshot: isoCatalog.snapshot } };
  const name = comparisonTitle(title);
  const named = nlmTitles.get(name);
  if (named === undefined) nlmTitles.set(name, journal);
  else if (named && named.nlm.nlmId !== nlmId) nlmTitles.set(name, null);
  for (const issn of new Set([print, electronic])) {
    if (!issn) continue;
    const previous = nlmIndex.get(issn);
    if (previous === undefined) nlmIndex.set(issn, journal);
    else if (previous && previous.nlm.value !== value) nlmIndex.set(issn, null);
  }
}

export function findNlmJournal(issn: string): NlmJournal | undefined {
  return nlmIndex.get(issn) ?? undefined;
}

export function findNlmJournalByTitle(title: string): NlmJournal | undefined {
  return nlmTitles.get(comparisonTitle(title)) ?? undefined;
}

const xinruiIndex = new Map<string, { title: string; rank: JournalZone }[]>();
for (const [title, subject, zone, ...issns] of xinruiCatalog.records) {
  const entry = { title: comparisonTitle(String(title)), rank: { category: xinruiCatalog.subjects[Number(subject)], zone: `${zone}区` } };
  for (const value of issns) {
    const issn = String(value);
    const entries = xinruiIndex.get(issn) ?? [];
    entries.push(entry);
    xinruiIndex.set(issn, entries);
  }
}

// The public workbook has rows with shifted ISSNs. These two records were checked against XinRui's own publication.
const verifiedXinrui = [
  { title: "lancet", issns: ["0140-6736", "1474-547X"], category: "医学", zone: "1区", url: "https://www.xr-scholar.com/Journals/j-p289ynw4" },
  { title: "lancetoncology", issns: ["1470-2045", "1474-5488"], category: "医学", zone: "1区", url: "https://www.xr-scholar.com/Journals/j-g2oeo0yj" },
];

export function journalIndexMetadata(title: string, issns: string[]): { iso?: JournalIso; nlm?: NlmAbbreviation; xinrui?: XinruiRanking } {
  const name = comparisonTitle(title);
  const iso = findJournalIso4(title, issns);
  const nlm = issns.map(issn => findNlmJournal(issn)?.nlm).find(value => value);
  const verified = verifiedXinrui.find(item => item.title === name && item.issns.some(issn => issns.includes(issn)));
  if (verified) return { iso, nlm, xinrui: { year: 2026, zones: [{ category: verified.category, zone: verified.zone }], url: verified.url } };

  const ranks = issns.flatMap(issn => xinruiIndex.get(issn) ?? []).filter(item => item.title === name).map(item => item.rank);
  const zones = [...new Map(ranks.map(rank => [JSON.stringify([rank.category, rank.zone]), rank])).values()];
  return { iso, nlm, xinrui: zones.length ? { year: xinruiCatalog.year, zones } : undefined };
}

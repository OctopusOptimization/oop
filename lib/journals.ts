import { normalizedTitle } from "./references";
import { parseIssn } from "./issn";
import { findNlmJournal, findNlmJournalByTitle, journalIndexMetadata, type NlmAbbreviation, type NlmJournal, type XinruiRanking } from "./journal-index";
import type { JournalIso } from "./journal-iso4";

export type Journal = {
  title: string;
  publisher?: string;
  printIssn?: string;
  electronicIssn?: string;
  otherIssns: string[];
  doiCount?: number;
  iso?: JournalIso;
  nlm?: NlmAbbreviation;
  xinrui?: XinruiRanking;
  titleSource?: "NLM";
};

type CrossrefJournal = {
  title?: string;
  publisher?: string;
  ISSN?: string[];
  "issn-type"?: { type?: string | null; value?: string }[];
  counts?: { "total-dois"?: number };
};

type CrossrefJournals = { message?: CrossrefJournal & { items?: CrossrefJournal[] } };

function journalFrom(record: CrossrefJournal): Journal | undefined {
  const title = record.title?.trim();
  if (!title) return;

  const typedIssns = record["issn-type"] ?? [];
  const printIssn = parseIssn(typedIssns.find(entry => entry.type === "print")?.value);
  const electronicIssn = parseIssn(typedIssns.find(entry => entry.type === "electronic")?.value);
  const otherIssns = [...new Set([...(record.ISSN ?? []), ...typedIssns.map(entry => entry.value)].flatMap(value => {
    const issn = parseIssn(value);
    return issn && issn !== printIssn && issn !== electronicIssn ? [issn] : [];
  }))];
  const count = record.counts?.["total-dois"];
  const primaryIssns = [printIssn, electronicIssn].filter(issn => issn !== undefined);

  return {
    title,
    publisher: record.publisher?.trim() || undefined,
    printIssn,
    electronicIssn,
    otherIssns,
    doiCount: typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined,
    ...journalIndexMetadata(title, primaryIssns.length ? primaryIssns : otherIssns),
  };
}

function titleRank(title: string, query: string): number {
  const name = normalizedTitle(title);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  return name.includes(query) ? 2 : 3;
}

function fromNlm(journal: NlmJournal): Journal {
  const issns = [journal.printIssn, journal.electronicIssn].filter(value => value !== undefined);
  const { iso, xinrui } = journalIndexMetadata(journal.title, issns);
  return { ...journal, iso, xinrui, otherIssns: [], titleSource: "NLM" };
}

export async function searchJournals(query: string): Promise<Journal[]> {
  const issn = parseIssn(query);
  const endpoint = new URL("https://api.crossref.org/journals");
  if (issn) {
    endpoint.pathname += `/${issn}`;
  } else {
    endpoint.searchParams.set("query", query);
    endpoint.searchParams.set("rows", "60");
  }

  const response = await fetch(endpoint, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(11000),
  });
  if (issn && response.status === 404) {
    const nlm = findNlmJournal(issn);
    return nlm ? [fromNlm(nlm)] : [];
  }
  if (!response.ok) throw new Error(`Crossref returned ${response.status}`);

  const { message } = await response.json() as CrossrefJournals;
  if (!message || (!issn && !Array.isArray(message.items))) throw new Error("Unexpected Crossref response");
  const journals = (issn ? [message] : message.items ?? []).map(journalFrom).filter(journal => journal !== undefined);
  if (issn) {
    const journal = journals[0];
    if (journal && journal.printIssn !== issn && journal.electronicIssn !== issn) {
      const nlm = findNlmJournal(issn);
      if (nlm && normalizedTitle(nlm.title) !== normalizedTitle(journal.title)) {
        return [fromNlm(nlm)];
      }
    }
    return journals;
  }

  const name = normalizedTitle(query);
  journals.sort((a, b) => titleRank(a.title, name) - titleRank(b.title, name));
  const nlm = findNlmJournalByTitle(query);
  if (nlm && !journals.some(journal => journal.nlm?.nlmId === nlm.nlm.nlmId || normalizedTitle(journal.title) === name)) {
    journals.unshift(fromNlm(nlm));
  }
  return journals.slice(0, 12);
}

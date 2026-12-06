import { XMLParser } from "fast-xml-parser";
import { load } from "cheerio/slim";
import {
  cleanCitationAuthors, identify, nameFromString, normalizedTitle, textDate, yearOf,
  type DateParts, type LookupResult, type Name, type Reference,
} from "./references";

type Feed = Record<string, unknown>;
const requestLimitMs = 11000;
const timeout = () => AbortSignal.timeout(requestLimitMs);

function asObject(value: unknown): Feed {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Feed : {};
}
function asArray(value: unknown): unknown[] {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}
function string(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : undefined;
}
function cleanText(value: unknown): string | undefined {
  const text = string(value);
  if (!text) return undefined;
  return (/&(?:#|\w+;)|<\/?[a-z][^>]*>/i.test(text) ? load(text).root().text() : text).replace(/\s+/g, " ").trim() || undefined;
}
function dateParts(value: unknown): DateParts | undefined {
  const parts = asArray(asObject(value)["date-parts"])[0];
  if (!Array.isArray(parts)) return undefined;
  const year = Number(parts[0]);
  if (!Number.isInteger(year) || year < 1 || year > 9999) return undefined;
  const month = Number(parts[1]), day = Number(parts[2]);
  return { "date-parts": [[year, ...(month >= 1 && month <= 12 ? [month, ...(day >= 1 && day <= 31 ? [day] : [])] : [])]] };
}
function authors(value: unknown): Name[] | undefined {
  const items = asArray(value).map(asObject).map(author => ({
    given: cleanText(author.given), family: cleanText(author.family), literal: cleanText(author.literal ?? author.name),
  })).filter(author => author.family || author.literal || author.given);
  return items.length ? cleanCitationAuthors(items) : undefined;
}
function languageOf(title: string, language?: string): string | undefined {
  if (language && language !== "und") return /^(?:zho|chi|zh)$/i.test(language) ? "zh-CN" : language;
  return /\p{Script=Han}/u.test(title) ? "zh-CN" : undefined;
}
function safeHttp(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
}

async function request(url: string | URL, init?: RequestInit): Promise<Response | undefined> {
  const response = await fetch(url, { ...init, signal: timeout() });
  if (response.status === 404 || response.status === 410) return undefined;
  if (!response.ok) throw new Error("Provider error " + response.status);
  return response;
}
async function json(url: string | URL, init?: RequestInit): Promise<Feed> {
  const response = await request(url, init);
  return asObject(response && await response.json());
}
function doiLink(doi: string): string {
  return "https://doi.org/" + doi.split("/").map(encodeURIComponent).join("/");
}

const crossrefTypes: Record<string, string> = {
  "journal-article": "article-journal", "proceedings-article": "paper-conference",
  "book-chapter": "chapter", "book-section": "chapter", "reference-entry": "entry-encyclopedia",
  "monograph": "book", "edited-book": "book", "reference-book": "book", "posted-content": "article",
  "dissertation": "thesis", "journal": "periodical", "report-series": "report",
  "component": "document", "peer-review": "review", "other": "document",
};
function cslRecord(value: unknown): Reference | undefined {
  const data = asObject(value);
  const title = cleanText(asArray(data.title)[0]);
  if (!title) return undefined;
  const doi = string(data.DOI ?? data.doi);
  const type = string(data.type) ?? "document";
  const kind = crossrefTypes[type] ?? type;
  const volume = string(data.volume), issue = string(data.issue);
  const issueData = asObject(data["journal-issue"]);
  const issueDate = kind === "article-journal"
    ? dateParts(issueData["published-print"]) ?? dateParts(issueData["published-online"]) ??
      (volume || issue ? dateParts(data["published-print"]) : undefined)
    : undefined;
  return {
    id: doi ?? (string(data.id) || normalizedTitle(title)),
    type: kind, title,
    author: authors(data.author),
    issued: issueDate ?? dateParts(data.issued) ?? dateParts(data.published) ??
      dateParts(data["published-print"]) ?? dateParts(data["published-online"]),
    "container-title": cleanText(asArray(data["container-title"])[0]),
    publisher: cleanText(data.publisher), "publisher-place": cleanText(data["publisher-place"] ?? data["publisher-location"]),
    edition: string(data.edition), volume, issue,
    page: string(data.page ?? data["article-number"]), DOI: doi,
    ISBN: string(asArray(data.ISBN)[0]), PMID: string(data.PMID),
    URL: doi && /^https?:\/\/(?:dx\.)?doi\.org\//i.test(string(data.URL) ?? "") ? undefined : safeHttp(string(data.URL)),
    language: languageOf(title, string(data.language)), genre: cleanText(data.genre),
  };
}

async function lookupDoi(doi: string): Promise<Reference | undefined> {
  try {
    const data = await json(doiLink(doi), { headers: { Accept: "application/vnd.citationstyles.csl+json" } });
    const item = cslRecord(data);
    if (item) return { ...item, id: doi, DOI: item.DOI ?? doi };
  } catch {}
  const data = await json("https://api.crossref.org/works/" + encodeURIComponent(doi));
  return cslRecord(data.message);
}

async function firstRecord(...lookups: Promise<Reference | undefined>[]): Promise<Reference | undefined> {
  const missing = Symbol("no record");
  try {
    return await Promise.any(lookups.map(async lookup => (await lookup) ?? Promise.reject(missing)));
  } catch (error) {
    if (error instanceof AggregateError && error.errors.every(cause => cause === missing)) return undefined;
    throw error;
  }
}

function dataCiteRecord(value: unknown): Reference | undefined {
  const data = asObject(asObject(value).attributes);
  const title = cleanText(asObject(asArray(data.titles)[0]).title);
  const doi = string(data.doi);
  if (!title || !doi) return undefined;
  const arxiv = doi.match(/^10\.48550\/arxiv\.(.+)$/i)?.[1];
  const type = string(asObject(data.types).resourceTypeGeneral);
  return {
    id: doi, title, type: arxiv ? "article" : type === "Dataset" ? "dataset" : type === "Book" ? "book" : "document",
    genre: arxiv ? "preprint" : undefined, archive: arxiv ? "arXiv" : undefined, archive_location: arxiv,
    issued: textDate(string(data.publicationYear)),
    author: asArray(data.creators).map(asObject).flatMap(creator => {
      const family = cleanText(creator.familyName), given = cleanText(creator.givenName), literal = cleanText(creator.name);
      return family ? [{ family, given }] : literal ? [nameFromString(literal)] : [];
    }),
    DOI: doi, URL: arxiv ? "https://arxiv.org/abs/" + arxiv : safeHttp(string(data.url)), language: languageOf(title),
  };
}

async function lookupArxiv(id: string): Promise<Reference | undefined> {
  try {
    const url = new URL("https://export.arxiv.org/api/query");
    url.searchParams.set("id_list", id);
    const response = await request(url);
    const content = response && await response.text();
    const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false, processEntities: false });
    const entry = asObject(asArray(asObject(parser.parse(content ?? "<feed/>").feed).entry)[0]);
    const title = cleanText(entry.title);
    if (!title || !string(entry.id)?.includes("/abs/")) throw new Error("No arXiv Atom record");
    return {
      id: "arxiv-" + id, title, type: "article", genre: "preprint", archive: "arXiv", archive_location: id,
      issued: textDate(string(/v\d+$/i.test(id) ? entry.updated ?? entry.published : entry.published)),
      author: asArray(entry.author).map(asObject).map(author => cleanText(author.name)).filter((name): name is string => !!name).map(nameFromString),
      URL: "https://arxiv.org/abs/" + id,
      language: languageOf(title),
    };
  } catch (error) {
    if (/v\d+$/i.test(id)) {
      const url = "https://arxiv.org/abs/" + id;
      const response = await request(url, { redirect: "error" });
      if (!response) return undefined;
      const $ = load(await response.text());
      const title = cleanText($('meta[name="citation_title"]').attr("content"));
      if (!title) throw error;
      const dates = $('meta[name="citation_date"], meta[name="citation_publication_date"]');
      return {
        id: "arxiv-" + id, title, type: "article", genre: "preprint", archive: "arXiv", archive_location: id,
        issued: textDate(dates.first().attr("content")),
        author: $('meta[name="citation_author"]').toArray().flatMap(tag => {
          const author = cleanText($(tag).attr("content"));
          return author ? [nameFromString(author)] : [];
        }),
        URL: url, language: languageOf(title),
      };
    }
    const data = await json("https://api.datacite.org/dois/" + encodeURIComponent("10.48550/arxiv." + id));
    return dataCiteRecord(data.data);
  }
}

async function openLibraryBook(isbn: string): Promise<Reference | undefined> {
  const url = new URL("https://openlibrary.org/api/books");
  url.search = new URLSearchParams({ bibkeys: "ISBN:" + isbn, format: "json", jscmd: "data" }).toString();
  const data = asObject((await json(url))["ISBN:" + isbn]);
  const shortTitle = cleanText(data.title);
  if (!shortTitle) return undefined;
  const title = [shortTitle, cleanText(data.subtitle)].filter(Boolean).join(": ");
  return {
    id: "isbn-" + isbn, title, type: "book", ISBN: isbn,
    author: asArray(data.authors).map(asObject).flatMap(person => {
      const name = cleanText(person.name);
      return name ? [nameFromString(name)] : [];
    }),
    issued: textDate(string(data.publish_date)),
    publisher: cleanText(asObject(asArray(data.publishers)[0]).name),
    "publisher-place": cleanText(asObject(asArray(data.publish_places)[0]).name),
    URL: safeHttp(string(data.url)), language: languageOf(title),
  };
}

async function europePmcRecord(pmid: string): Promise<Reference | undefined> {
  const url = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
  url.search = new URLSearchParams({ query: "EXT_ID:" + pmid + " AND SRC:MED", format: "json", resultType: "core", pageSize: "1" }).toString();
  const data = asObject(asArray(asObject((await json(url)).resultList).result)[0]);
  const title = cleanText(data.title);
  if (!title || string(data.pmid) !== pmid) return undefined;
  const j = asObject(data.journalInfo);
  const doi = string(data.doi);
  const author = authors(asArray(asObject(data.authorList).author).map(asObject).map(person =>
    person.lastName ? { family: person.lastName, given: person.firstName } : { literal: person.collectiveName ?? person.fullName },
  ));
  return {
    id: "pmid-" + pmid, title, type: "article-journal", author, PMID: pmid, DOI: doi,
    issued: textDate(string(j.dateOfPublication ?? data.firstPublicationDate)) ?? textDate(string(data.pubYear)),
    "container-title": cleanText(asObject(j.journal).title ?? data.journalTitle),
    volume: string(j.volume), issue: string(j.issue), page: string(data.pageInfo),
    URL: "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/", language: languageOf(title, string(data.language)),
  };
}

async function googleBook(isbn: string): Promise<Reference | undefined> {
  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.search = new URLSearchParams({ q: "isbn:" + isbn, maxResults: "6" }).toString();
  const key = typeof process === "object" ? process.env.GOOGLE_BOOKS_API_KEY : undefined;
  if (key) url.searchParams.set("key", key);
  const data = await json(url, { redirect: "error" });
  const records = asArray(data.items).map(item => asObject(asObject(item).volumeInfo));
  const book = records.find(item => asArray(item.industryIdentifiers).map(asObject).some(identifier => identifier.identifier === isbn));
  if (!book) return undefined;
  const shortTitle = cleanText(book.title);
  if (!shortTitle) return undefined;
  const title = [shortTitle, cleanText(book.subtitle)].filter(Boolean).join(": ");
  return {
    id: "isbn-" + isbn, title, type: "book", ISBN: isbn,
    author: asArray(book.authors).flatMap(value => {
      const author = cleanText(value);
      return author ? [nameFromString(author)] : [];
    }),
    issued: textDate(string(book.publishedDate)), publisher: cleanText(book.publisher),
    URL: safeHttp(string(book.infoLink)), language: languageOf(title, string(book.language)),
  };
}

async function crossrefBook(isbn: string): Promise<Reference | undefined> {
  const endpoint = new URL("https://api.crossref.org/works");
  endpoint.search = new URLSearchParams({
    filter: "isbn:" + isbn, rows: "10",
    select: "DOI,ISBN,title,type,author,issued,publisher,publisher-location,URL",
  }).toString();
  const data = asObject((await json(endpoint)).message);
  const bookRecords = asArray(data.items).map(cslRecord).filter(
    (item): item is Reference => item?.type === "book",
  );
  const titles = new Set(bookRecords.map(item => normalizedTitle(item.title)));
  if (titles.size !== 1) return undefined;
  return { ...bookRecords[0], ISBN: isbn };
}

function lookupIsbn(isbn: string) {
  return firstRecord(openLibraryBook(isbn), googleBook(isbn), crossrefBook(isbn));
}

async function ncbiRecord(pmid: string): Promise<Reference | undefined> {
  const url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=" + pmid;
  const response = await request(url);
  if (!response) return undefined;
  const $ = load(await response.text(), { xml: true });
  const article = $("PubmedArticle").first();
  const title = cleanText(article.find("ArticleTitle").first().text());
  if (!title || article.find("MedlineCitation > PMID").first().text() !== pmid) return undefined;
  const pubdate = article.find("JournalIssue > PubDate").first();
  const monthName = pubdate.find("Month").text();
  const month = Number(monthName) ||
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(monthName.slice(0, 3).toLowerCase()) + 1;
  const date = [pubdate.find("Year").text(), month || "", pubdate.find("Day").text()].filter(Boolean).join("-");
  return {
    id: "pmid-" + pmid, title, type: "article-journal", PMID: pmid,
    DOI: string(article.find('ArticleId[IdType="doi"]').first().text()),
    author: article.find("AuthorList > Author").toArray().flatMap<Name>(tag => {
      const person = $(tag);
      const family = string(person.find("LastName").text());
      const given = string(person.find("ForeName").text());
      const literal = string(person.find("CollectiveName").text());
      return family ? [{ family, given }] : literal ? [{ literal }] : [];
    }),
    issued: textDate(date) ?? textDate(pubdate.find("MedlineDate").text()),
    "container-title": cleanText(article.find("Journal > Title").first().text()),
    volume: string(article.find("JournalIssue > Volume").first().text()),
    issue: string(article.find("JournalIssue > Issue").first().text()),
    page: string(article.find("MedlinePgn").first().text()),
    URL: "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/",
    language: languageOf(title, string(article.find("Article > Language").first().text())),
  };
}

function lookupPmid(pmid: string) {
  return firstRecord(ncbiRecord(pmid), europePmcRecord(pmid));
}

function publicWebUrl(value: string): URL | undefined {
  const safe = safeHttp(value);
  if (!safe) return undefined;
  const url = new URL(safe);
  const host = url.hostname.replace(/\.$/, "");
  if (url.port || !host.includes(".") || /^[\d.]+$/.test(host) || /(^|\.)(?:localhost|local|internal|invalid|example|test|onion)$/i.test(host)) return undefined;
  url.hash = "";
  return url;
}

const zoteroTypes: Record<string, string> = {
  journalArticle: "article-journal", magazineArticle: "article-magazine", newspaperArticle: "article-newspaper",
  bookSection: "chapter", conferencePaper: "paper-conference", preprint: "article", book: "book",
  thesis: "thesis", report: "report", blogPost: "post-weblog", webpage: "webpage", encyclopediaArticle: "entry-encyclopedia",
};

async function directWebPage(initialUrl: URL): Promise<Reference | undefined> {
  let url = initialUrl;
  const signal = AbortSignal.timeout(6500);
  for (let hops = 0; hops < 4; hops++) {
    const response = await fetch(url, {
      signal, redirect: "manual", headers: { Accept: "text/html,application/xhtml+xml" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      const next = location && publicWebUrl(new URL(location, url).href);
      if (!next) return undefined;
      url = next;
      continue;
    }
    if (!response.ok || !/text\/html|application\/xhtml\+xml/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      return undefined;
    }
    const reader = response.body?.getReader();
    if (!reader) return undefined;
    const decoder = new TextDecoder();
    let head = "";
    let bytes = 0;
    try {
      while (bytes < 400_000 && !/<\/head\s*>/i.test(head)) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = value.subarray(0, 400_000 - bytes);
        bytes += chunk.byteLength;
        head += decoder.decode(chunk, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
    const $ = load(head + decoder.decode());
    function meta(...keys: string[]) {
      return keys.map(key => cleanText($('meta[name="' + key + '"], meta[property="' + key + '"]').first().attr("content"))).find(Boolean);
    }
    const title = meta("citation_title", "og:title", "twitter:title") ?? cleanText($("title").first().text());
    if (!title) return undefined;
    const doi = meta("citation_doi");
    const journal = meta("citation_journal_title");
    const authors = $('meta[name="citation_author"], meta[name="author"]').toArray().flatMap(tag => {
      const author = cleanText($(tag).attr("content"));
      return author ? [nameFromString(author)] : [];
    });
    return {
      id: initialUrl.href, title, type: journal ? "article-journal" : "webpage",
      author: authors.length ? authors : undefined, DOI: doi,
      issued: textDate(meta("citation_publication_date", "citation_date", "article:published_time", "date")),
      accessed: textDate(new Date().toISOString()),
      "container-title": journal ?? meta("og:site_name") ?? url.hostname,
      volume: meta("citation_volume"), issue: meta("citation_issue"),
      page: [meta("citation_firstpage"), meta("citation_lastpage")].filter(Boolean).join("-") || undefined,
      URL: url.href, language: languageOf(title, $("html").attr("lang")),
    };
  }
}

async function lookupWeb(value: string): Promise<{ item?: Reference; source: string }> {
  const url = publicWebUrl(value);
  if (!url) return { source: "网页元数据" };
  const zotero = typeof process === "object" ? process.env.ZOTERO_TRANSLATION_URL : undefined;
  if (zotero) {
    try {
      const endpoint = new URL(zotero);
      endpoint.pathname = endpoint.pathname.replace(/\/$/, "") + "/web";
      const response = await request(endpoint, { method: "POST", headers: { "Content-Type": "text/plain" }, body: url.href, redirect: "error" });
      const rows = asArray(response && await response.json());
      const data = asObject(rows.length === 1 ? rows[0] : undefined);
      const title = cleanText(data.title);
      if (title) {
        const assignedType = string(data.itemType) ?? "";
        return {
          source: "Zotero",
          item: {
            id: url.href, title, type: zoteroTypes[assignedType] ?? "webpage", DOI: string(data.DOI), ISBN: string(data.ISBN),
            author: authors(asArray(data.creators).map(asObject).filter(person => person.creatorType === "author").map(person =>
              person.name ? { literal: person.name } : { family: person.lastName, given: person.firstName })),
            issued: textDate(string(data.date)), URL: safeHttp(string(data.url)) ?? url.href,
            "container-title": cleanText(data.publicationTitle ?? data.websiteTitle), publisher: cleanText(data.publisher),
            volume: string(data.volume), issue: string(data.issue), page: string(data.pages),
            language: languageOf(title, string(data.language)),
          },
        };
      }
    } catch {}
  }

  if (globalThis.navigator?.userAgent === "Cloudflare-Workers" && process.env.NODE_ENV === "production") {
    try {
      const item = await directWebPage(url);
      if (item) return { item, source: "网页元数据" };
    } catch {}
  }
  const endpoint = new URL("https://api.microlink.io/");
  endpoint.searchParams.set("url", url.href);
  const data = asObject((await json(endpoint, { redirect: "error" })).data);
  const title = cleanText(data.title);
  return {
    source: "Microlink",
    item: title ? {
      id: url.href, title, type: "webpage", author: cleanText(data.author) ? [nameFromString(cleanText(data.author)!)] : undefined,
      issued: textDate(string(data.date)), "container-title": cleanText(data.publisher),
      URL: safeHttp(string(data.url)) ?? url.href,
      accessed: textDate(new Date().toISOString()),
      language: languageOf(title, string(data.lang)),
    } : undefined,
  };
}

async function titleMatches(value: string): Promise<LookupResult> {
  const url = new URL("https://api.crossref.org/works");
  const years = new Set(value.match(/\b(?:18|19|20)\d{2}\b/g));
  const citation = years.size > 0 && /[.。;；,，()（）]/.test(value);
  url.search = new URLSearchParams({
    [citation ? "query.bibliographic" : "query.title"]: value, rows: "8",
    select: "DOI,title,author,issued,published,published-print,published-online,container-title,publisher,volume,issue,page,article-number,type,URL,ISBN",
  }).toString();
  const search = await Promise.allSettled([
    json(url),
    !citation && value.length <= 300 ? (async () => {
      const endpoint = new URL("https://api.datacite.org/dois");
      const phrase = value.replace(/["\\]/g, " ").trim();
      endpoint.search = new URLSearchParams({ query: 'titles.title:"' + phrase + '" AND prefix:10.48550', "page[size]": "6" }).toString();
      return await json(endpoint);
    })() : Promise.resolve({} as Feed),
  ]);
  const [crossref, dataCite] = search;
  const data = asObject(crossref.status === "fulfilled" && crossref.value.message);
  const supplemental = dataCite.status === "fulfilled" ? asArray(dataCite.value.data).flatMap(value => {
    const item = dataCiteRecord(value);
    return item ? [item] : [];
  }) : [];
  if (crossref.status === "rejected" && !supplemental.length) throw crossref.reason;
  const text = normalizedTitle(value);
  const seen = new Set<string>();
  const records = asArray(data.items).flatMap(value => {
    const item = cslRecord(value);
    const onlineYear = dateParts(asObject(value)["published-online"])?.["date-parts"][0][0];
    return item ? [{ item, onlineYear }] : [];
  });
  const candidates = [...records, ...supplemental.map(item => ({ item, onlineYear: undefined }))].flatMap(({ item, onlineYear }) => {
    const key = item.DOI?.toLowerCase() ?? item.id;
    if (seen.has(key)) return [];
    seen.add(key);
    const title = normalizedTitle(item.title);
    if (!title) return [];
    const position = text.indexOf(title);
    const metadata = position < 0 ? text : text.slice(0, position) + " " + text.slice(position + title.length);
    const matchingYear = [yearOf(item), onlineYear].some(year => {
      const value = String(year ?? "");
      return years.has(value) && metadata.includes(value);
    });
    const matchingAuthor = (item.author ?? []).slice(0, 2).some(person => {
      const family = normalizedTitle(person.family ?? person.literal ?? "");
      return family.length > 1 && metadata.includes(family);
    });
    const venue = normalizedTitle(item["container-title"] ?? "");
    const matchingVenue = venue.length >= 4 && metadata.includes(venue);
    const evidence = Number(matchingYear) + Number(matchingAuthor) + Number(matchingVenue);
    const exact = title === text;
    const strong = title.length >= 8 && position >= 0 && matchingYear &&
      (matchingAuthor || (!item.author?.length && matchingVenue));
    const partial = Math.min(title.length, text.length) >= 5 && (position >= 0 || title.includes(text));
    return [{ item, exact, strong, partial, evidence }];
  });
  const tier = (candidate: typeof candidates[number]) => candidate.exact ? 3 : candidate.strong ? 2 : candidate.partial ? 1 : 0;
  candidates.sort((a, b) => tier(b) - tier(a) || b.evidence - a.evidence);
  const matches = candidates.slice(0, 5).map(candidate => candidate.item);
  const [best, second] = candidates;
  const source = supplemental.length ? "Crossref / DataCite" : "Crossref";
  const uniqueExact = best?.exact && !second?.exact && text.length >= 5 && (text.length >= 12 || !second?.partial);
  const uniqueStrong = best?.strong && (!second?.strong || best.evidence > second.evidence);
  if (uniqueExact || uniqueStrong) return { kind: "title", source, item: best.item, candidates: matches };
  return {
    kind: "title", source, candidates: matches,
    message: matches.length ? "请选择与原文对应的记录，或手动补录。" : "没有查到记录，可以手动补录。",
  };
}

export async function lookupReference(raw: string): Promise<LookupResult> {
  const { kind, value } = identify(raw);
  try {
    if (kind === "title") return await titleMatches(value);
    if (kind === "url") {
      const result = await lookupWeb(value);
      return { kind, ...result, message: result.item ? undefined : "未获取到网页标题，可以手动补录。" };
    }
    const resolvers = {
      doi: { lookup: lookupDoi, source: "DOI / Crossref" },
      arxiv: { lookup: lookupArxiv, source: "arXiv / DataCite" },
      isbn: { lookup: lookupIsbn, source: "Open Library / Google Books / Crossref" },
      pmid: { lookup: lookupPmid, source: "PubMed / Europe PMC" },
    };
    const provider = resolvers[kind];
    const item = await provider.lookup(value);
    return { kind, item, source: provider.source, message: item ? undefined : "没有查到记录，请检查输入或手动补录。" };
  } catch {
    return { kind, retryable: true, message: "数据源暂时无法返回结果。可以重试或手动补录。" };
  }
}

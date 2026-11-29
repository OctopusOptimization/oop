export type JcrRank = { category: string; quartile: string; edition?: string; rank?: string };

export type JcrResult =
  | { state: "unconfigured" }
  | { state: "unavailable"; year?: number }
  | { state: "unmatched"; year: number }
  | { state: "matched"; year: number; ranks: JcrRank[] };

export async function lookupJcr(issns: string[]): Promise<JcrResult> {
  const apiKey = process.env.CLARIVATE_JOURNALS_API_KEY?.trim();
  if (!apiKey) return { state: "unconfigured" };

  const configuredYear = process.env.CLARIVATE_JCR_YEAR?.trim();
  const year = configuredYear && /^\d{4}$/.test(configuredYear) ? Number(configuredYear) : 2025;
  const search = new URLSearchParams({ q: issns.join(" OR "), jcrYear: String(year), jifQuartile: "Q1;Q2;Q3;Q4", limit: "10" });
  try {
    const response = await fetch(`https://api.clarivate.com/apis/wos-journals/v1/journals?${search}`, {
      headers: { "X-ApiKey": apiKey, Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8500),
    });
    if (!response.ok) return { state: "unavailable", year };

    const { hits } = await response.json() as {
      hits?: { matches?: { value?: string[] }[]; ranks?: { jif?: JcrRank[] } }[];
    };
    if (!Array.isArray(hits)) return { state: "unavailable", year };
    for (const issn of issns) {
      const hit = hits.find(item => item.matches?.some(match => match.value?.some(
        value => value.replace(/<\/?em>/gi, "").trim().toUpperCase() === issn,
      )));
      const ranks = hit?.ranks?.jif?.filter(rank => rank.category && /^Q[1-4]$/.test(rank.quartile));
      if (ranks?.length) return { state: "matched", year, ranks };
    }
    return { state: "unmatched", year };
  } catch {
    return { state: "unavailable", year };
  }
}

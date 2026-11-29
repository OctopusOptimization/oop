const fields = [
  "sci", "ssci", "sciif", "sciif5", "jci", "sciUp", "sciUpSmall", "sciUpTop",
  "xr", "xrSmall", "xrTop", "xrWarn",
] as const;

export type EasyScholarRanks = Partial<Record<(typeof fields)[number], string>>;
export type EasyScholarSettings = {
  source: "browser" | "device" | "server" | "disabled" | "unset";
  hasServerKey: boolean;
  storage?: "device";
};
export type EasyScholarResult =
  | { state: "matched"; ranks: EasyScholarRanks }
  | { state: "unset" | "disabled" | "unmatched" | "invalid" | "limited" | "unavailable" };

export function validEasyScholarKey(key: unknown): key is string {
  return typeof key === "string" && /^[a-z\d_-]{16,128}$/i.test(key);
}

export async function lookupEasyScholar(key: string, title: string): Promise<EasyScholarResult> {
  const query = new URLSearchParams({ secretKey: key, publicationName: title });
  try {
    const response = await fetch(`https://www.easyscholar.cc/open/getPublicationRank?${query}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) return { state: "limited" };
    if (response.status === 401 || response.status === 403) return { state: "invalid" };
    if (!response.ok) return { state: "unavailable" };

    const data = await response.json() as {
      code?: number;
      data?: { officialRank?: { all?: Record<string, unknown> } };
    };
    if (data.code === 40002) return { state: "invalid" };
    if (data.code === 429) return { state: "limited" };
    if (data.code !== 200) return { state: "unavailable" };

    const all = data.data?.officialRank?.all;
    const ranks: EasyScholarRanks = {};
    for (const field of fields) {
      const raw = all?.[field];
      const value = typeof raw === "string" ? raw.trim() : typeof raw === "number" && Number.isFinite(raw) ? String(raw) : "";
      if (value && !/^(?:-|—|n\/?a|null)$/i.test(value) && !value.includes(key)) ranks[field] = value.slice(0, 2000);
    }
    return Object.keys(ranks).length ? { state: "matched", ranks } : { state: "unmatched" };
  } catch {
    return { state: "unavailable" };
  }
}

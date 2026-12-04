import abbreviations from "./data/journal-iso4.json";

export type JournalIso = {
  value: string;
  source: string;
  url: string;
};

const jabref = "https://github.com/JabRef/abbrv.jabref.org/tree/17104778470d26f89e96dc308a439864c1a99f02/journals";

function titleKey(title: string): string {
  return title.normalize("NFKC").trim().toLowerCase().replace(/^the\s+/, "").replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const iso4ByTitle = new Map<string, string>();
for (const [title, value] of Object.entries(abbreviations)) {
  iso4ByTitle.set(titleKey(title), value);
}

export function findJournalIso4(title: string, issns: string[] = []): JournalIso | undefined {
  const key = titleKey(title);
  if (key === "acta physica sinica" && issns.includes("1000-3290")) {
    return { value: "Acta Phys. Sin.", source: "期刊官网", url: "https://wulixb.iphy.ac.cn/en/article/doi/10.7498/aps.72.20221759" };
  }
  const value = iso4ByTitle.get(key);
  if (value) return { value, source: "JabRef 缩写表", url: jabref };

  const word = title.trim().replace(/^(?:a|an|the)\s+/i, "");
  if (/^(?:[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{M}*)+$/u.test(word)) {
    return {
      value: word,
      source: "ISO 4 · 单词刊名",
      url: "https://www.issn.org/wp-content/uploads/2021/09/ISSNManual_ENG2015_23-01-2015.pdf",
    };
  }
}

const prioritizedFields = ["title", "author", "journal", "number", "volume", "pages", "publisher"] as const;
const bibtexFieldOrder = new Map<string, number>(prioritizedFields.map((field, index) => [field, index]));

export function compareBibtexFields(first: string, second: string) {
  const unknown = bibtexFieldOrder.size;
  return (bibtexFieldOrder.get(first.toLowerCase()) ?? unknown) - (bibtexFieldOrder.get(second.toLowerCase()) ?? unknown);
}

export const commonBibtexFields = [...prioritizedFields, "doi", "year"] as const;
export const additionalBibtexFields = [
  "month", "url", "urldate", "booktitle", "editor", "series", "edition", "address", "organization",
  "institution", "school", "isbn", "issn", "eprint", "archiveprefix", "primaryclass", "note",
  "abstract", "keywords", "language", "type", "howpublished",
] as const;

export function keepBibtexField(field: string, excluded: ReadonlySet<string>) {
  const name = field.toLowerCase();
  return !excluded.has(name) && !excluded.has(name.replace(/\+an(?::.*)?$/, ""));
}

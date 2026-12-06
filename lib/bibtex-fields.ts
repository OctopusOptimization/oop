const bibtexFieldOrder = new Map(
  ["title", "author", "journal", "number", "volume", "pages", "publisher"].map((field, index) => [field, index]),
);

export function compareBibtexFields(first: string, second: string) {
  const unknown = bibtexFieldOrder.size;
  return (bibtexFieldOrder.get(first.toLowerCase()) ?? unknown) - (bibtexFieldOrder.get(second.toLowerCase()) ?? unknown);
}

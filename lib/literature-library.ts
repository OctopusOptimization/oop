import { authorLabel, correctCitationMetadata, normalizedDoi, normalizedTitle, yearOf, type Reference } from "./references";

export type SavedReference = { item: Reference; savedAt: number };
const prefix = "oop.literature.v1:";

export function referenceKey(item: Reference) {
  const doi = normalizedDoi(item.DOI);
  if (doi) return `doi:${doi}`;
  if (item.PMID) return `pmid:${item.PMID.trim()}`;
  if (item.ISBN) return `isbn:${item.ISBN.replace(/[\s-]/g, "").toUpperCase()}`;
  if (item.archive_location && item.archive) return `archive:${item.archive.toLowerCase()}:${item.archive_location.toLowerCase()}`;
  if (item.type === "webpage" && item.URL) return `url:${item.URL}`;
  return JSON.stringify([
    normalizedTitle(item.title) || item.title.trim(), normalizedTitle(authorLabel(item)), yearOf(item),
    normalizedTitle(item["container-title"] ?? item.publisher ?? ""), item.type,
  ]);
}

export function readLiteratureLibrary(storage: Storage): SavedReference[] {
  const items: SavedReference[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const record = JSON.parse(storage.getItem(key) ?? "null") as SavedReference | null;
      if (record?.item && typeof record.item.title === "string" && Number.isFinite(record.savedAt)) {
        items.push({ ...record, item: correctCitationMetadata(record.item) });
      }
    } catch {
      // Keep other saved records available if a single local entry cannot be read.
    }
  }
  return items.sort((a, b) => b.savedAt - a.savedAt);
}

export function setLiteratureFavorite(storage: Storage, item: Reference, saved: boolean) {
  const key = prefix + referenceKey(item);
  if (!saved) storage.removeItem(key);
  else if (storage.getItem(key) === null) {
    storage.setItem(key, JSON.stringify({ item, savedAt: Date.now() } satisfies SavedReference));
  }
}

export function isLiteratureChange(event: StorageEvent) {
  return event.key === null || event.key.startsWith(prefix);
}

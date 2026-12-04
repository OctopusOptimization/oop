import { useEffect, useState } from "react";
import type { CasIndex } from "./journal-cas";

const openEvent = "oop:open-journal-settings";
const scholarEvent = "oop:scholar-settings-changed";
const casEvent = "oop:cas-rankings-changed";

function subscribe(event: string, listener: () => void) {
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
}

export function openJournalSettings() {
  window.dispatchEvent(new Event(openEvent));
}

export function subscribeToJournalSettingsRequests(listener: () => void) {
  return subscribe(openEvent, listener);
}

export function notifyScholarSettingsChanged() {
  window.dispatchEvent(new Event(scholarEvent));
}

export function useScholarSettingsRevision() {
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribe(scholarEvent, () => setRevision(value => value + 1)), []);
  return revision;
}

async function casStorage<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("oop.journal-rankings", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("tables");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("tables", mode);
      const operation = request(transaction.objectStore("tables"));
      transaction.oncomplete = () => resolve(operation.result);
      transaction.onabort = () => reject(transaction.error ?? operation.error);
    });
  } finally {
    db.close();
  }
}

export async function saveCasRankings(rankings: CasIndex) {
  await casStorage("readwrite", store => store.put(rankings, "cas"));
  window.dispatchEvent(new Event(casEvent));
}

export function useStoredCasRankings() {
  const [rankings, setRankings] = useState<CasIndex>();
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    let revision = 0;
    function refresh() {
      const current = ++revision;
      void casStorage("readonly", store => store.get("cas")).then(result => {
        if (current !== revision) return;
        setRankings(result instanceof Map ? result : undefined);
        setStorageError(false);
      }).catch(() => {
        if (current === revision) setStorageError(true);
      });
    }
    const unsubscribe = subscribe(casEvent, refresh);
    refresh();
    return () => {
      revision++;
      unsubscribe();
    };
  }, []);
  return { rankings, storageError };
}

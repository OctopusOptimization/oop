"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { additionalBibtexFields, commonBibtexFields } from "../lib/bibtex-fields";

type FieldScope = "citation" | "organizer";
const storagePrefix = "oop.bibtex.fields.";
const changeEvent = "oop:bibtex-fields";
const emptySnapshot = "[]";

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(changeEvent, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(changeEvent, update);
  };
}

export function useBibtexFields(scope: FieldScope) {
  const key = storagePrefix + scope;
  const snapshot = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) ?? emptySnapshot; } catch { return emptySnapshot; }
  }, () => emptySnapshot);
  const excluded = useMemo(() => {
    try {
      const fields: unknown = JSON.parse(snapshot);
      return Array.isArray(fields) ? fields.filter((field): field is string => typeof field === "string") : [];
    } catch {
      return [];
    }
  }, [snapshot]);

  function save(fields: string[]) {
    try {
      if (fields.length) localStorage.setItem(key, JSON.stringify(fields));
      else localStorage.removeItem(key);
      window.dispatchEvent(new Event(changeEvent));
      return true;
    } catch {
      return false;
    }
  }

  return { excluded, save };
}

export function BibtexFieldOptions({ excluded, save, extraFields = [], description }: {
  excluded: readonly string[];
  save: (fields: string[]) => boolean;
  extraFields?: readonly string[];
  description: string;
}) {
  const [failed, setFailed] = useState(false);
  const fields = new Set([...commonBibtexFields, ...extraFields]);
  const additional = [...new Set([...additionalBibtexFields, ...excluded])].filter(field => !fields.has(field));
  const hidden = new Set(excluded);
  function update(fields: string[]) {
    setFailed(!save(fields));
  }

  function fieldGrid(names: Iterable<string>) {
    return <div className="bibtex-field-grid">
      {Array.from(names, field => <label key={field}>
        <input type="checkbox" checked={!hidden.has(field)} onChange={event => {
          update(event.target.checked ? excluded.filter(hiddenField => hiddenField !== field) : [...excluded, field]);
        }} />
        <code>{field}</code>
      </label>)}
    </div>;
  }

  return <fieldset className="bibtex-field-options">
    <legend>BibTeX 字段</legend>
    <div className="bibtex-field-heading">
      <p className="subtle">{description}</p>
      <button className="quiet accent" type="button" disabled={!excluded.length} onClick={() => update([])}>
        保留全部
      </button>
    </div>
    {fieldGrid(fields)}
    {additional.length > 0 && <details className="bibtex-field-more">
      <summary>更多字段</summary>
      {fieldGrid(additional)}
    </details>}
    {failed && <p className="form-error" role="alert">无法保存字段设置，请检查本地存储权限。</p>}
  </fieldset>;
}

export function CitationFieldSettings() {
  const settings = useBibtexFields("citation");
  return <BibtexFieldOptions {...settings} description="为单篇和批量生成的 BibTeX 选择默认保留的字段。" />;
}

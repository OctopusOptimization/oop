"use client";

import { type ChangeEvent, type FormEvent, useEffect, useId, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Settings, Upload, X } from "lucide-react";
import { CitationFieldSettings } from "./bibtex-field-options";
import { readScholarSettings, scholarRequest } from "../lib/journal-api";
import { readCasRankings } from "../lib/journal-cas";
import type { EasyScholarSettings } from "../lib/journal-easyscholar";
import { notifyScholarSettingsChanged, saveCasRankings, subscribeToJournalSettingsRequests, useStoredCasRankings } from "../lib/journal-settings";

const statusLabels: Record<EasyScholarSettings["source"], string> = {
  browser: "此浏览器已配置",
  device: "本机已配置",
  server: "使用服务器密钥",
  disabled: "已停用",
  unset: "未配置",
};

function EasyScholarSettingsPanel() {
  const titleId = useId();
  const keyId = useId();
  const [settings, setSettings] = useState<EasyScholarSettings>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    readScholarSettings(AbortSignal.any([controller.signal, AbortSignal.timeout(6000)])).then(async response => {
      if (!response.ok) throw new Error();
      const current = await response.json() as EasyScholarSettings;
      if (!controller.signal.aborted) setSettings(current);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("暂时无法读取密钥设置。");
    });
    return () => controller.abort();
  }, []);

  async function update(action: "save" | "disable" | "reset") {
    setBusy(true);
    setMessage("");
    try {
      const request = action === "save" ? { action, key: key.trim() } : { action };
      const response = await scholarRequest(request, AbortSignal.timeout(12000));
      const data = await response.json() as EasyScholarSettings & { message?: string };
      if (!response.ok) {
        setMessage(data.message ?? "更新设置失败，请稍后再试。");
        return;
      }
      setKey("");
      setSettings(data);
      setMessage(action === "save" ? "密钥验证通过，已保存。" : "设置已更新。");
      notifyScholarSettingsChanged();
    } catch {
      setMessage("更新设置失败，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void update("save");
  }

  const desktop = isTauri();
  const hasSavedKey = settings?.source === "browser" || settings?.source === "device";

  return (
    <section className="journal-settings-panel" aria-labelledby={titleId}>
      <div className="journal-settings-panel-heading">
        <h3 id={titleId}>easyScholar 设置</h3>
        {settings && <span>{statusLabels[settings.source]}</span>}
      </div>
      <p>在 easyScholar 账号的「开放接口」中获取密钥。{desktop
        ? "密钥加密保存在安装目录。"
        : "密钥仅供当前浏览器使用，30 天后到期。"}</p>
      <form onSubmit={submit}>
        <label htmlFor={keyId}>easyScholar SecretKey</label>
        <div className="journal-settings-controls">
          <input id={keyId} type="password" autoComplete="off" required maxLength={128}
            disabled={busy} value={key} onChange={event => setKey(event.target.value)} />
          <button className="button primary" type="submit" disabled={busy || !key.trim()}>验证并保存</button>
        </div>
        <div className="journal-settings-controls journal-provider-actions">
          {(hasSavedKey || settings?.source === "server") && (
            <button className="quiet" type="button" disabled={busy} onClick={() => void update("disable")}>{desktop ? "在本机停用" : "在此浏览器停用"}</button>
          )}
          {settings && (settings.source === "disabled" || hasSavedKey) && (
            <button className="quiet" type="button" disabled={busy} onClick={() => void update("reset")}>
              {settings.hasServerKey ? "恢复服务器配置" : "清除设置"}
            </button>
          )}
          <a href="https://www.easyscholar.cc/" target="_blank" rel="noreferrer">easyScholar 官网</a>
        </div>
        <p className="journal-settings-feedback" role="status">{busy ? "正在处理…" : message}</p>
      </form>
    </section>
  );
}

function CasRankingsImport() {
  const titleId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const { rankings, storageError } = useStoredCasRankings();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setReading(true);
    setError("");
    try {
      const index = readCasRankings(await file.text());
      await saveCasRankings(index);
    } catch (error) {
      setError(error instanceof Error && !(error instanceof DOMException)
        ? error.message : "无法读取或保存分区表，请检查文件和本地存储后重试。");
    } finally {
      input.value = "";
      setReading(false);
    }
  }

  return <section className="journal-settings-panel" aria-labelledby={titleId}>
    <div className="journal-settings-panel-heading">
      <h3 id={titleId}>导入中科院分区表</h3>
    </div>
    <p>使用机构提供的 UTF-8 CSV，表头包含 ISSN、学科、分区、类别、年份。类别填写大类或小类。</p>
    <div className="journal-settings-controls">
      <input ref={fileInput} hidden type="file" aria-label="选择中科院分区 CSV" accept=".csv,text/csv"
        disabled={reading} onChange={event => void handleFile(event)} />
      <button className="button secondary" type="button" disabled={reading} onClick={() => fileInput.current?.click()}>
        <Upload size={16} aria-hidden="true" />{rankings ? "重新导入 CSV" : "选择 CSV"}
      </button>
      <span role="status">{reading ? "正在导入…" : rankings ? `已导入 ${rankings.size} 个 ISSN 的分区记录。` : "尚未导入"}</span>
    </div>
    {(error || storageError) && <p className="form-error" role="alert">{error || "无法读取已保存的分区表。"}</p>}
  </section>;
}

export function JournalSettingsPanels() {
  return <div className="journal-settings-panels">
    <EasyScholarSettingsPanel />
    <CasRankingsImport />
  </div>;
}

export function WebSettings() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<"citation" | "journals">("citation");
  const openSettings = () => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      setOpen(true);
    }
  };
  useEffect(() => subscribeToJournalSettingsRequests(() => {
    setSection("journals");
    openSettings();
  }), []);

  return <>
    <button className="site-settings-button" type="button" aria-haspopup="dialog" onClick={openSettings}>
      <Settings size={18} aria-hidden="true" /> 设置
    </button>
    <dialog ref={dialog} className="dialog web-settings-dialog" aria-labelledby="web-settings-title" onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className="dialog-content">
        <header className="dialog-head">
          <h2 id="web-settings-title">设置</h2>
          <button className="quiet icon-only" type="button" aria-label="关闭设置" onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {open && <>
          <div className="segments" role="group" aria-label="设置类别">
            <button type="button" aria-pressed={section === "citation"} onClick={() => setSection("citation")}>文献与引文</button>
            <button type="button" aria-pressed={section === "journals"} onClick={() => setSection("journals")}>期刊检索</button>
          </div>
          {section === "citation" ? <CitationFieldSettings /> : <JournalSettingsPanels />}
        </>}
      </div>
    </dialog>
  </>;
}

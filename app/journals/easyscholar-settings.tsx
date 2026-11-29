"use client";

import { type FormEvent, useEffect, useState } from "react";
import { readScholarSettings, scholarRequest } from "../../lib/journal-api";
import type { EasyScholarSettings } from "../../lib/journal-easyscholar";

const statusLabels: Record<EasyScholarSettings["source"], string> = {
  browser: "此浏览器已配置",
  device: "本机已配置",
  server: "使用服务器密钥",
  disabled: "已停用",
  unset: "未配置",
};

export function EasyScholarSettingsPanel({ onChange }: { onChange: () => void }) {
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
      onChange();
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

  const desktop = settings?.storage === "device";
  const hasSavedKey = settings?.source === "browser" || settings?.source === "device";

  return (
    <details className="journal-provider-settings" id="easyscholar-settings">
      <summary>easyScholar 设置 <span>{settings ? statusLabels[settings.source] : ""}</span></summary>
      <form onSubmit={submit}>
        <label htmlFor="easyscholar-key">easyScholar SecretKey</label>
        <div className="provider-key-row">
          <input id="easyscholar-key" type="password" autoComplete="off" required maxLength={128}
            value={key} onChange={event => setKey(event.target.value)} />
          <button className="button primary" type="submit" disabled={busy || !key.trim()}>验证并保存</button>
        </div>
        <p>在 easyScholar 账号的「开放接口」中获取。{desktop
          ? "桌面版将密钥保存到当前用户的 Windows 凭据管理器。"
          : "此处保存的密钥仅用于当前浏览器，30 天后到期。"}</p>
        <div className="provider-key-actions">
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
        <p role="status">{busy ? "正在处理…" : message}</p>
      </form>
    </details>
  );
}

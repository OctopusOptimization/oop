import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowUpCircle, ExternalLink, FolderOpen, RefreshCw } from "lucide-react";
import { StudioHeader } from "../components/studio-header";
import "./settings.css";

const storageKey = "oop.settings.v1";
const startupTools = [
  { path: "/tasks", label: "我的任务" },
  { path: "/", label: "引文生成" },
  { path: "/journals", label: "期刊检索" },
  { path: "/latex", label: "LaTeX 公式" },
  { path: "/tables", label: "LaTeX 表格" },
] as const;
const releases = "https://github.com/OctopusOptimization/oop/releases";

type Preferences = { startup: typeof startupTools[number]["path"]; autoCheck: boolean };
type DesktopInfo = { version: string; dataPath: string; canInstallUpdates: boolean };
type Available = { status: "available"; version: string; notes?: string | null };
type UpdateCheck = Available | { status: "current" | "noRelease" };
type UpdateProgress =
  | { phase: "downloading"; received: number; total?: number | null }
  | { phase: "verifying" | "installing" };

export function readPreferences(): Preferences {
  try {
    const saved: Partial<Preferences> = JSON.parse(localStorage.getItem(storageKey) ?? "{}") ?? {};
    return { startup: startupTools.find(tool => tool.path === saved.startup)?.path ?? "/tasks", autoCheck: saved.autoCheck === true };
  } catch {
    return { startup: "/tasks", autoCheck: false };
  }
}

export function useDesktopSettings() {
  const [preferences, setPreferences] = useState(readPreferences);
  const [preferencesError, setPreferencesError] = useState("");
  const [info, setInfo] = useState<DesktopInfo>();
  const [dataNotice, setDataNotice] = useState("");
  const [available, setAvailable] = useState<Available>();
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress>();
  const pending = useRef(false);
  const native = isTauri();

  const check = useCallback(async () => {
    if (!native || pending.current) return;
    pending.current = true;
    setNotice("");
    setAvailable(undefined);
    setChecking(true);
    try {
      const result = await invoke<UpdateCheck>("check_app_update");
      if (result.status === "available") setAvailable(result);
      else setNotice(result.status === "current" ? "当前已是最新版本。" : "更新源暂时没有可用的发布版本。");
    } catch (error) {
      setNotice(typeof error === "string" ? error : "暂时无法检查更新。");
    } finally {
      pending.current = false;
      setChecking(false);
    }
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void invoke<DesktopInfo>("desktop_info")
      .then(value => {
        setInfo(value);
        if (readPreferences().autoCheck) void check();
      })
      .catch(() => setDataNotice("无法读取安装信息。"));
  }, [native, check]);

  function save(next: Preferences) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setPreferences(next);
      setPreferencesError("");
    } catch {
      setPreferencesError("无法保存设置，请检查安装目录权限。");
    }
  }

  async function showData() {
    setDataNotice("");
    try {
      await invoke("open_data_folder");
    } catch (error) {
      setDataNotice(typeof error === "string" ? error : "无法打开数据目录。");
    }
  }

  async function install() {
    if (!info?.canInstallUpdates || !available || pending.current) return;
    pending.current = true;
    setNotice("");
    setProgress({ phase: "downloading", received: 0 });
    const channel = new Channel<UpdateProgress>();
    channel.onmessage = setProgress;
    try {
      await invoke("install_app_update", { progress: channel });
    } catch (error) {
      setProgress(undefined);
      setNotice(typeof error === "string" ? error : "无法安装更新，请重试。");
      pending.current = false;
    }
  }

  return { preferences, preferencesError, save, info, dataNotice, showData,
    available, notice, checking, progress, check, install, native };
}

export function DesktopSettings({ settings }: { settings: ReturnType<typeof useDesktopSettings> }) {
  const { preferences, preferencesError, save, info, dataNotice, showData, available, notice, checking, progress, check, install, native } = settings;
  return (
    <>
      <StudioHeader active="settings" />
      <main className="frame main oop-settings">
        <div className="tool-intro"><h1>设置</h1></div>
        <section className="oop-settings-group" aria-labelledby="oop-general-settings">
          <h2 id="oop-general-settings">常规</h2>
          <div className="oop-settings-row">
            <label htmlFor="oop-startup-page">默认启动页</label>
            <select id="oop-startup-page" value={preferences.startup} onChange={event =>
              save({ ...preferences, startup: startupTools.find(tool => tool.path === event.target.value)?.path ?? "/" })}>
              {startupTools.map(tool => <option key={tool.path} value={tool.path}>{tool.label}</option>)}
            </select>
          </div>
          <div className="oop-settings-row oop-settings-folder">
            <div><strong>数据目录</strong>{info && <p className="oop-settings-path">{info.dataPath}</p>}</div>
            <button className="button secondary" type="button" disabled={!info} onClick={() => void showData()}>
              <FolderOpen size={16} aria-hidden="true" /> 打开文件夹
            </button>
          </div>
          {(dataNotice || preferencesError) && <p className="oop-settings-feedback" role="status">{dataNotice || preferencesError}</p>}
        </section>

        <section className="oop-settings-group" aria-labelledby="oop-update-settings">
          <h2 id="oop-update-settings">软件更新</h2>
          <div className="oop-settings-row">
            <div className="oop-version"><strong>OOP</strong>{info && <span>{info.version}</span>}</div>
            <button className="button secondary" type="button" disabled={!native || checking || !!progress} onClick={() => void check()}>
              <RefreshCw size={16} aria-hidden="true" /> {checking ? "检查中…" : "检查更新"}
            </button>
          </div>
          <label className="oop-settings-row oop-settings-toggle">
            <span>启动时检查更新</span>
            <input type="checkbox" checked={preferences.autoCheck} disabled={!native}
              onChange={event => save({ ...preferences, autoCheck: event.target.checked })} />
          </label>
          {available && <div className="oop-update-available">
            <div className="oop-settings-row">
              <strong>可更新到 {available.version}</strong>
              {info?.canInstallUpdates
                ? <button className="button primary" type="button" disabled={!!progress} onClick={() => void install()}>
                    <ArrowUpCircle size={16} aria-hidden="true" /> 下载并安装
                  </button>
                : <a className="button secondary" href={releases} target="_blank" rel="noreferrer">
                    <ExternalLink size={16} aria-hidden="true" /> 前往发布页
                  </a>}
            </div>
            {available.notes && <p className="oop-update-notes">{available.notes}</p>}
          </div>}
          {progress && <div className="oop-settings-feedback oop-update-progress" role="status">
            {progress.phase === "downloading" ? <>
              <progress aria-label="更新下载进度" max={progress.total ?? undefined}
                value={progress.total ? Math.min(progress.received, progress.total) : undefined} />
              <span>下载中 · {(progress.received / 1_000_000).toFixed(1)} MB</span>
            </> : progress.phase === "verifying" ? "正在校验更新签名…" : "正在启动安装程序…"}
          </div>}
          {notice && <p className="oop-settings-feedback" role="status">{notice}</p>}
          {info && !info.canInstallUpdates && !available && <p className="oop-settings-feedback">便携版可在发布页下载新版本。</p>}
        </section>
      </main>
    </>
  );
}

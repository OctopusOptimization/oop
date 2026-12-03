import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowUpCircle, CircleHelp, ExternalLink, FolderOpen, HardDrive, LayoutGrid, ListTodo, Monitor, Moon, Palette, RefreshCw, Search, Settings, Sun, X } from "lucide-react";
import Image from "next/image";
import { desktopTools } from "../components/studio-header";
import { defaultDueTime } from "./project-data";
import "./settings.css";

const storageKey = "oop.settings.v1";
export const colorModes = [
  { id: "system", label: "系统", icon: Monitor },
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
] as const;
const dockPositions = [["left", "左侧"], ["bottom", "底部"], ["right", "右侧"]] as const;
const backgrounds = [["plain", "纯色"], ["dots", "圆点"], ["grid", "网格"]] as const;
const categories = [
  { id: "general", label: "通用", icon: Settings, search: "默认启动页 打开 启动" },
  { id: "appearance", label: "外观", icon: Palette, search: "颜色模式 系统 浅色 深色 主题 程序坞位置 左侧 底部 右侧 背景 纯色 圆点 网格" },
  { id: "tasks", label: "任务", icon: ListTodo, search: "新建 默认 截止时间 日期 时分" },
  { id: "storage", label: "数据存储", icon: HardDrive, search: "数据目录 打开文件夹 安装目录 本地 路径" },
  { id: "updates", label: "软件更新", icon: RefreshCw, search: "版本 检查 自动 启动 下载 安装" },
  { id: "about", label: "帮助与关于", icon: CircleHelp, search: "OOP GitHub 项目 源码 使用说明 文档 发布记录" },
] as const;
export type SettingsCategory = typeof categories[number]["id"];
const repository = "https://github.com/OctopusOptimization/oop";
const releases = `${repository}/releases`;

type Preferences = {
  startup: typeof desktopTools[number]["href"];
  autoCheck: boolean;
  dockPosition: typeof dockPositions[number][0];
  background: typeof backgrounds[number][0];
  colorMode: typeof colorModes[number]["id"];
  taskDueTime: string;
};
const defaults: Preferences = {
  startup: "/tasks", autoCheck: true, dockPosition: "left", background: "grid", colorMode: "system", taskDueTime: defaultDueTime,
};
const validTime = (time: unknown): time is string => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
type DesktopInfo = { version: string; dataPath: string; canInstallUpdates: boolean };
type Available = { status: "available"; version: string; notes?: string | null };
type UpdateCheck = Available | { status: "current" | "noRelease" };
type UpdateProgress =
  | { phase: "downloading"; received: number; total?: number | null }
  | { phase: "verifying" | "installing" };

export function readPreferences(): Preferences {
  try {
    const saved: Partial<Preferences> = JSON.parse(localStorage.getItem(storageKey) ?? "{}") ?? {};
    return {
      startup: desktopTools.find(tool => tool.href === saved.startup)?.href ?? defaults.startup,
      autoCheck: typeof saved.autoCheck === "boolean" ? saved.autoCheck : defaults.autoCheck,
      dockPosition: dockPositions.find(([value]) => value === saved.dockPosition)?.[0] ?? defaults.dockPosition,
      background: backgrounds.find(([value]) => value === saved.background)?.[0] ?? defaults.background,
      colorMode: colorModes.find(({ id }) => id === saved.colorMode)?.id ?? defaults.colorMode,
      taskDueTime: validTime(saved.taskDueTime) ? saved.taskDueTime : defaults.taskDueTime,
    };
  } catch {
    return defaults;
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

  function setColorMode(colorMode: Preferences["colorMode"]) {
    if (colorMode !== preferences.colorMode) save({ ...preferences, colorMode });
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

  return { preferences, preferencesError, save, setColorMode, info, dataNotice, showData,
    available, notice, checking, progress, check, install, native };
}

type SettingsState = ReturnType<typeof useDesktopSettings>;

function AppearanceSettings({ preferences, save, setColorMode }: SettingsState) {
  return <div className="oop-settings-stack">
    <fieldset className="oop-settings-panel oop-appearance-panel" aria-labelledby="oop-color-mode-title" aria-describedby="oop-color-mode-help">
      <h3 id="oop-color-mode-title">颜色模式</h3>
      <p className="oop-settings-note oop-appearance-note" id="oop-color-mode-help">选择「系统」后，会随设备的外观设置自动切换。</p>
      <div className="oop-settings-choices">
        {colorModes.map(({ id, label, icon: Icon }) => <label className="oop-settings-choice oop-color-mode" key={id}>
          <input type="radio" name="color-mode" checked={preferences.colorMode === id}
            onChange={() => setColorMode(id)} />
          <Icon size={16} aria-hidden="true" />
          <span>{label}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className="oop-settings-panel oop-appearance-panel" aria-labelledby="oop-dock-position-title">
      <h3 id="oop-dock-position-title">程序坞位置</h3>
      <div className="oop-settings-choices">
        {dockPositions.map(([value, label]) => <label className="oop-settings-choice" key={value}>
          <input type="radio" name="dock-position" checked={preferences.dockPosition === value}
            onChange={() => save({ ...preferences, dockPosition: value })} />
          <span className="oop-choice-preview" data-dock-sample={value} aria-hidden="true"><i /></span>
          <span>{label}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className="oop-settings-panel oop-appearance-panel" aria-labelledby="oop-workspace-background-title">
      <h3 id="oop-workspace-background-title">工作区背景</h3>
      <div className="oop-settings-choices">
        {backgrounds.map(([value, label]) => <label className="oop-settings-choice" key={value}>
          <input type="radio" name="workspace-background" checked={preferences.background === value}
            onChange={() => save({ ...preferences, background: value })} />
          <span className="oop-choice-preview" data-background-sample={value} aria-hidden="true" />
          <span>{label}</span>
        </label>)}
      </div>
    </fieldset>
  </div>;
}

function UpdateSettings(settings: SettingsState) {
  const { preferences, save, info, available, notice, checking, progress, check, install, native } = settings;
  return <div className="oop-settings-panel">
    <div className="oop-settings-row">
      <div className="oop-settings-label"><RefreshCw size={18} aria-hidden="true" />
        <div>软件版本<p className="oop-settings-note">{info?.version ?? (native ? "正在读取版本…" : "可在桌面版检查更新。")}</p></div>
      </div>
      <button className="button secondary" type="button" disabled={!native || checking || !!progress} onClick={() => void check()}>
        <RefreshCw size={16} aria-hidden="true" /> {checking ? "检查中…" : "检查更新"}
      </button>
    </div>
    <label className="oop-settings-row oop-settings-toggle">
      <span className="oop-settings-label">启动时检查更新</span>
      <input type="checkbox" role="switch" checked={preferences.autoCheck} disabled={!native}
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
    {info && !info.canInstallUpdates && !available && <p className="oop-settings-feedback">
      便携版可从 <a href={releases} target="_blank" rel="noreferrer">发布页</a> 下载新版本。
    </p>}
  </div>;
}

function SettingsContent({ category, settings }: { category: SettingsCategory; settings: SettingsState }) {
  const { preferences, save, info, dataNotice, showData } = settings;
  switch (category) {
    case "general": return <div className="oop-settings-panel">
      <label className="oop-settings-row">
        <span className="oop-settings-label"><LayoutGrid size={18} aria-hidden="true" /> 默认启动页</span>
        <select value={preferences.startup} onChange={event =>
          save({ ...preferences, startup: desktopTools.find(tool => tool.href === event.target.value)?.href ?? defaults.startup })}>
          {desktopTools.map(tool => <option key={tool.id} value={tool.href}>{tool.label}</option>)}
        </select>
      </label>
    </div>;
    case "appearance": return <AppearanceSettings {...settings} />;
    case "tasks": return <div className="oop-settings-panel">
      <div className="oop-settings-row">
        <div><label htmlFor="oop-default-task-time">默认截止时间</label>
          <p id="oop-default-task-time-help" className="oop-settings-note">新建任务选择截止日期后，自动使用这个时间。</p>
        </div>
        <input id="oop-default-task-time" aria-describedby="oop-default-task-time-help" type="time" step="60"
          value={preferences.taskDueTime} onInput={event => {
            const value = event.currentTarget.value;
            if (validTime(value)) save({ ...preferences, taskDueTime: value });
          }} />
      </div>
    </div>;
    case "storage": return <div className="oop-settings-panel">
      <div className="oop-settings-row oop-settings-folder">
        <div className="oop-settings-label">
          <HardDrive size={18} aria-hidden="true" />
          <div>数据目录{info && <p className="oop-settings-path">{info.dataPath}</p>}</div>
        </div>
        <button className="button secondary" type="button" disabled={!info} onClick={() => void showData()}>
          <FolderOpen size={16} aria-hidden="true" /> 打开文件夹
        </button>
      </div>
      {dataNotice && <p className="oop-settings-feedback" role="status">{dataNotice}</p>}
    </div>;
    case "updates": return <UpdateSettings {...settings} />;
    case "about": return <div className="oop-settings-panel">
      <div className="oop-app-summary">
        <Image className="oop-settings-icon" src="/studio-icon.png" width={52} height={52} alt="" unoptimized />
        <div>
          <div className="oop-version"><strong>OOP</strong>{info && <span>v{info.version}</span>}</div>
          <p>科研任务、引文、期刊与 LaTeX 工具。</p>
        </div>
      </div>
      <a className="oop-settings-row oop-settings-resource" href={repository} target="_blank" rel="noreferrer">
        GitHub 项目与使用说明 <ExternalLink size={16} aria-hidden="true" />
      </a>
      <a className="oop-settings-row oop-settings-resource" href={releases} target="_blank" rel="noreferrer">
        发布记录 <ExternalLink size={16} aria-hidden="true" />
      </a>
    </div>;
  }
}

export function DesktopSettings({ settings, initialCategory, onClose }: {
  settings: SettingsState;
  initialCategory: SettingsCategory;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState(initialCategory);
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const matches = categories.filter(item => (item.label + " " + item.search).toLocaleLowerCase().includes(search));
  const selected = matches.find(item => item.id === category) ?? matches[0];

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  return <dialog ref={dialog} className="dialog oop-settings-dialog" aria-labelledby="oop-settings-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="oop-settings-shell">
      <aside className="oop-settings-sidebar">
        <h1 id="oop-settings-title">设置</h1>
        <label className="oop-settings-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="搜索设置" placeholder="搜索设置" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <nav className="oop-settings-categories" aria-label="设置分类">
          {matches.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={selected?.id === id ? "true" : undefined}
            onClick={() => setCategory(id)}><Icon size={18} aria-hidden="true" />{label}</button>)}
        </nav>
      </aside>
      <header className="oop-settings-header">
        <h2>{selected?.label ?? "搜索结果"}</h2>
        <button className="quiet icon-only" type="button" aria-label="关闭设置" onClick={close}><X size={20} aria-hidden="true" /></button>
      </header>
      <div className="oop-settings-content" key={selected?.id}>
        {selected ? <SettingsContent category={selected.id} settings={settings} />
          : <p className="oop-settings-no-results" role="status">没有匹配的设置。</p>}
        {settings.preferencesError && <p className="oop-settings-feedback" role="alert">{settings.preferencesError}</p>}
      </div>
    </div>
  </dialog>;
}

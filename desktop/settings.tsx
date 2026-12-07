import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowUpCircle, BookOpen, CircleHelp, Copy, ExternalLink, FileText, FolderOpen, HardDrive, LayoutGrid, ListTodo, MessageSquare, Monitor, Moon, Palette, RefreshCw, Scale, ScrollText, Search, Settings, Sun, X, type LucideIcon } from "lucide-react";
import Image from "next/image";
import { JournalSettingsPanels } from "../components/journal-settings";
import { CitationFieldSettings } from "../components/bibtex-field-options";
import { desktopTools } from "../components/studio-header";
import { defaultDueTime } from "./project-data";
import { TaskOptionSettings } from "./task-option-settings";
import "./settings.css";

const storageKey = "oop.settings.v1";
const updateCheckInterval = 30 * 60 * 1000;
const updateRetryInterval = 5 * 60 * 1000;
export const colorModes = [
  { id: "system", label: "系统", icon: Monitor },
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
] as const;
const dockPositions = [["left", "左侧"], ["bottom", "底部"], ["right", "右侧"]] as const;
const backgrounds = [["plain", "纯色"], ["dots", "圆点"], ["grid", "网格"]] as const;
const categories = [
  { id: "general", label: "通用", icon: Settings, search: "默认启动页 打开 启动 关闭 退出 最小化 系统托盘 任务栏 后台运行" },
  { id: "appearance", label: "外观", icon: Palette, search: "颜色模式 系统 浅色 深色 主题 程序坞位置 左侧 底部 右侧 背景 纯色 圆点 网格" },
  { id: "tasks", label: "待办", icon: ListTodo, search: "任务 新建 默认 截止时间 日期 时分 状态 优先级 自定义 选项 颜色" },
  { id: "citations", label: "文献与引文", icon: FileText, search: "文献检索 BibTeX 字段 标题 作者 期刊 卷 期 页码 年份 DOI 导出" },
  { id: "journals", label: "期刊检索", icon: BookOpen, search: "easyScholar SecretKey 密钥 影响因子 JCR 中科院 分区表 导入 CSV" },
  { id: "storage", label: "数据存储", icon: HardDrive, search: "数据目录 打开文件夹 安装目录 本地 路径" },
  { id: "about", label: "帮助与关于", icon: CircleHelp, search: "OOP GitHub 项目 源码 使用说明 文档 发布记录 反馈 表单 许可 MIT 软件更新 检查更新 启动时检查更新 自动更新 版本 下载 安装" },
] as const;
export type SettingsCategory = typeof categories[number]["id"];
export type ColorMode = typeof colorModes[number]["id"];
const repository = "https://github.com/OctopusOptimization/oop";
const releases = `${repository}/releases`;

type Preferences = {
  startup: typeof desktopTools[number]["href"];
  autoCheck: boolean;
  closeToTray: boolean;
  dockPosition: typeof dockPositions[number][0];
  background: typeof backgrounds[number][0];
  colorMode: ColorMode;
  taskDueTime: string;
};
const defaults: Preferences = {
  startup: "/tasks", autoCheck: true, closeToTray: true,
  dockPosition: "left", background: "grid", colorMode: "system", taskDueTime: defaultDueTime,
};
const validTime = (time: unknown): time is string => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
type DesktopInfo = { version: string; dataPath: string; canCheckUpdates: boolean; canInstallUpdates: boolean };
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
      closeToTray: typeof saved.closeToTray === "boolean" ? saved.closeToTray : defaults.closeToTray,
      dockPosition: dockPositions.find(([value]) => value === saved.dockPosition)?.[0] ?? defaults.dockPosition,
      background: backgrounds.find(([value]) => value === saved.background)?.[0] ?? defaults.background,
      colorMode: colorModes.find(({ id }) => id === saved.colorMode)?.id ?? defaults.colorMode,
      taskDueTime: validTime(saved.taskDueTime) ? saved.taskDueTime : defaults.taskDueTime,
    };
  } catch {
    return defaults;
  }
}

export function writePreferences(changes: Partial<Preferences>) {
  const next = { ...readPreferences(), ...changes };
  localStorage.setItem(storageKey, JSON.stringify(next));
  return next;
}

export function observePreferences(update: () => void) {
  function sync(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) update();
  }
  window.addEventListener("storage", sync);
  window.addEventListener("focus", update);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener("focus", update);
  };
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
  const nextAutomaticCheck = useRef(0);
  const native = isTauri();

  const check = useCallback(async () => {
    if (!native || pending.current) return;
    pending.current = true;
    nextAutomaticCheck.current = Date.now() + updateCheckInterval;
    setNotice("");
    setChecking(true);
    try {
      const result = await invoke<UpdateCheck>("check_app_update");
      if (result.status === "available") setAvailable(result);
      else if (result.status === "current") {
        setAvailable(undefined);
        setNotice("当前已是最新版本。");
      } else {
        nextAutomaticCheck.current = Date.now() + updateRetryInterval;
        setAvailable(undefined);
        setNotice("更新源暂时没有可用的发布版本。");
      }
    } catch (error) {
      nextAutomaticCheck.current = Date.now() + updateRetryInterval;
      setNotice(typeof error === "string" ? error : "暂时无法检查更新。");
    } finally {
      pending.current = false;
      setChecking(false);
    }
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void invoke<DesktopInfo>("desktop_info")
      .then(setInfo)
      .catch(() => setDataNotice("无法读取安装信息。"));
  }, [native]);

  useEffect(() => {
    if (!info?.canCheckUpdates || !preferences.autoCheck) return;
    function checkWhenDue() {
      if (document.visibilityState === "visible" && Date.now() >= nextAutomaticCheck.current) void check();
    }
    checkWhenDue();
    window.addEventListener("focus", checkWhenDue);
    document.addEventListener("visibilitychange", checkWhenDue);
    const timer = window.setInterval(checkWhenDue, 60 * 1000);
    return () => {
      window.removeEventListener("focus", checkWhenDue);
      document.removeEventListener("visibilitychange", checkWhenDue);
      window.clearInterval(timer);
    };
  }, [check, info?.canCheckUpdates, preferences.autoCheck]);

  useEffect(() => observePreferences(() => setPreferences(readPreferences())), []);

  function save(changes: Partial<Preferences>) {
    try {
      setPreferences(writePreferences(changes));
      setPreferencesError("");
    } catch {
      setPreferencesError("无法保存设置，请检查安装目录权限。");
    }
  }

  function setColorMode(colorMode: ColorMode) {
    if (colorMode !== preferences.colorMode) save({ colorMode });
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
            onChange={() => save({ dockPosition: value })} />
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
            onChange={() => save({ background: value })} />
          <span className="oop-choice-preview" data-background-sample={value} aria-hidden="true" />
          <span>{label}</span>
        </label>)}
      </div>
    </fieldset>
  </div>;
}

function UpdateStatus({ info, available, notice, progress, install }: SettingsState) {
  return <>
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
      {available.notes && <details className="oop-update-notes">
        <summary>更新内容</summary>
        <p>{available.notes}</p>
      </details>}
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
  </>;
}

function AboutLink({ icon: Icon, href, label, description }: {
  icon: LucideIcon; href: string; label: string; description?: string;
}) {
  return <a className="oop-about-link" href={href} target="_blank" rel="noreferrer">
    <span className="oop-about-link-icon"><Icon size={17} aria-hidden="true" /></span>
    <span className="oop-about-link-copy">
      <strong>{label}</strong>
      {description && <span className="oop-settings-note">{description}</span>}
    </span>
    <ExternalLink className="oop-about-external" size={15} aria-hidden="true" />
  </a>;
}

function AboutSettings({ settings }: { settings: SettingsState }) {
  const { info, check, checking, progress, native, preferences, save } = settings;
  const [copyNotice, setCopyNotice] = useState("");

  async function copyVersion(version: string) {
    try {
      await navigator.clipboard.writeText(`OOP v${version}`);
      setCopyNotice("已复制版本信息。");
    } catch {
      setCopyNotice("无法复制版本信息。");
    }
  }

  return <div className="oop-about">
    <section className="oop-settings-panel oop-about-app" aria-labelledby="oop-about-name">
      <div className="oop-about-app-header">
        <span className="oop-about-brand">
          <Image src="/studio-icon.png" width={44} height={44} alt="" unoptimized />
        </span>
        <div>
          <div className="oop-about-version">
            <h3 id="oop-about-name">OOP</h3>
            {info && <span>v{info.version}</span>}
            {info && <button className="quiet icon-only oop-about-copy" type="button" aria-label="复制版本信息"
              title="复制版本信息" onClick={() => void copyVersion(info.version)}>
              <Copy size={15} aria-hidden="true" />
            </button>}
          </div>
          <p className="oop-settings-note">管理科研任务、查询引文与期刊，编辑 LaTeX 公式和表格。</p>
          {copyNotice && <p className="oop-settings-note" role="status">{copyNotice}</p>}
        </div>
        {info?.canCheckUpdates !== false && <button className="button secondary oop-about-check" type="button" disabled={!native || checking || !!progress}
          title={native ? undefined : "可在桌面版检查更新"} onClick={() => void check()}>
          <RefreshCw size={16} aria-hidden="true" /> {checking ? "检查中…" : "检查更新"}
        </button>}
      </div>
      <UpdateStatus {...settings} />
      {info?.canCheckUpdates !== false && <label className="oop-settings-row oop-settings-toggle oop-about-auto-check">
        <span>启动时检查更新</span>
        <input type="checkbox" role="switch" checked={preferences.autoCheck} disabled={!native}
          onChange={event => save({ autoCheck: event.target.checked })} />
      </label>}
    </section>
    <section className="oop-about-section oop-about-feedback" aria-labelledby="oop-about-feedback-title">
      <h3 id="oop-about-feedback-title">支持与反馈</h3>
      <div className="oop-settings-panel">
        <AboutLink icon={MessageSquare} href="https://f.wps.cn/g/1adNKoRT/" label="反馈表单"
          description="提交使用问题或功能建议。打开 WPS 表单。" />
      </div>
    </section>
    <section className="oop-about-section" aria-labelledby="oop-about-resources-title">
      <h3 id="oop-about-resources-title">项目资源</h3>
      <div className="oop-settings-panel">
        <AboutLink icon={BookOpen} href={repository} label="GitHub 项目与使用说明" />
        <AboutLink icon={ScrollText} href={releases} label="发布记录" />
        <AboutLink icon={Scale} href={`${repository}/blob/main/LICENSE`} label="MIT 许可证" />
      </div>
    </section>
  </div>;
}

function SettingsContent({ category, settings }: { category: SettingsCategory; settings: SettingsState }) {
  const { preferences, save, info, dataNotice, showData } = settings;
  switch (category) {
    case "general": return <div className="oop-settings-panel">
      <label className="oop-settings-row">
        <span className="oop-settings-label"><LayoutGrid size={18} aria-hidden="true" /> 默认启动页</span>
        <select value={preferences.startup} onChange={event =>
          save({ startup: desktopTools.find(tool => tool.href === event.target.value)?.href ?? defaults.startup })}>
          {desktopTools.map(tool => <option key={tool.id} value={tool.href}>{tool.label}</option>)}
        </select>
      </label>
      <label className="oop-settings-row oop-settings-toggle">
        <span>关闭到系统托盘</span>
        <input type="checkbox" role="switch" checked={preferences.closeToTray} disabled={!settings.native}
          aria-describedby="oop-close-to-tray-help"
          onChange={event => save({ closeToTray: event.target.checked })} />
      </label>
      <p id="oop-close-to-tray-help" className="oop-settings-feedback">
        {settings.native ? "关闭窗口后在后台运行。右键托盘图标可退出 OOP。" : "此设置适用于 Windows 桌面版。"}
      </p>
    </div>;
    case "appearance": return <AppearanceSettings {...settings} />;
    case "citations": return <CitationFieldSettings />;
    case "journals": return <JournalSettingsPanels />;
    case "tasks": return <div className="oop-task-settings">
      <section className="oop-settings-panel">
        <div className="oop-settings-row">
          <div><label htmlFor="oop-default-task-time">默认截止时间</label>
            <p id="oop-default-task-time-help" className="oop-settings-note">新建任务选择截止日期后，自动使用这个时间。</p>
          </div>
          <input id="oop-default-task-time" aria-describedby="oop-default-task-time-help" type="time" step="60"
            value={preferences.taskDueTime} onInput={event => {
              const value = event.currentTarget.value;
              if (validTime(value)) save({ taskDueTime: value });
            }} />
        </div>
      </section>
      {settings.native ? <TaskOptionSettings /> : <p className="oop-settings-note">状态和优先级可在 OOP 桌面版中自定义。</p>}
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
    case "about": return <AboutSettings settings={settings} />;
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

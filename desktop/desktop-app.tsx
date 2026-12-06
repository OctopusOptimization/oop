import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { canCloseDocuments } from "./document-data";
import { ArrowUpCircle, Copy, Minus, Settings, Square, X } from "lucide-react";
import { desktopTools } from "../components/studio-header";
import { Toaster } from "../components/ui/sonner";
import { subscribeToJournalSettingsRequests } from "../lib/journal-settings";
import CitationStudio from "../app/page";
import JournalsPage from "../app/journals/page";
import LatexPage from "../app/latex/page";
import TablesPage from "../app/tables/page";
import FormattingPage from "../app/formatting/page";
import { getToolPath, navigateToTool, subscribeToNavigation } from "./navigation";
import { useProjectUpdates } from "./project-data";
import { ResearchProjects } from "./projects";
import { DesktopSettings, readPreferences, useDesktopSettings, type SettingsCategory } from "./settings";
import { ColorModeMenu } from "./color-mode-menu";
import Link from "./static-link";
import Image from "./static-image";
import "../app/globals.css";
import "./desktop.css";

const pages = {
  "/": CitationStudio,
  "/journals": JournalsPage,
  "/latex": LatexPage,
  "/tables": TablesPage,
  "/formatting": FormattingPage,
};

const compactDock = window.matchMedia("(max-width: 740px), (max-height: 460px)");
const getCompactDock = () => compactDock.matches;
function subscribeCompactDock(update: () => void) {
  compactDock.addEventListener("change", update);
  return () => compactDock.removeEventListener("change", update);
}

function WindowControls() {
  const [appWindow] = useState(getCurrentWindow);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let mounted = true;
    let frame = 0;
    const refresh = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        void appWindow.isMaximized().then(value => {
          if (mounted) setMaximized(value);
        }).catch(console.error);
      });
    };
    refresh();
    const listener = appWindow.onResized(refresh);
    void listener.catch(console.error);
    return () => {
      mounted = false;
      window.cancelAnimationFrame(frame);
      void listener.then(unlisten => unlisten(), () => {});
    };
  }, [appWindow]);

  const maximizeLabel = maximized ? "还原窗口" : "最大化窗口";
  return <div className="oop-window-controls" role="group" aria-label="窗口控制">
    <button type="button" aria-label="最小化窗口" title="最小化窗口" onClick={() => void appWindow.minimize().catch(console.error)}>
      <Minus size={17} aria-hidden="true" />
    </button>
    <button type="button" aria-label={maximizeLabel} title={maximizeLabel} onClick={() => void appWindow.toggleMaximize().catch(console.error)}>
      {maximized ? <Copy size={14} aria-hidden="true" /> : <Square size={13} aria-hidden="true" />}
    </button>
    <button type="button" className="oop-window-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => void appWindow.close().catch(console.error)}>
      <X size={16} aria-hidden="true" />
    </button>
  </div>;
}

function WindowTitlebar() {
  return <header className="oop-titlebar" data-tauri-drag-region>
    <div className="oop-titlebar-brand">
      <Image src="/studio-icon.png" width={32} height={32} alt="" />
      <span>OOP</span>
    </div>
    {isTauri() && <WindowControls />}
  </header>;
}

function DesktopApp({ openSettingsOnLaunch }: { openSettingsOnLaunch: boolean }) {
  const path = useSyncExternalStore(subscribeToNavigation, getToolPath);
  const workspace = useRef<HTMLDivElement>(null);
  const settings = useDesktopSettings();
  useProjectUpdates();
  const isCompactDock = useSyncExternalStore(subscribeCompactDock, getCompactDock);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory | null>(openSettingsOnLaunch ? "general" : null);
  const { dockPosition, background, colorMode, taskDueTime } = settings.preferences;
  const colorMenuSide = isCompactDock || dockPosition === "bottom" ? "top" : dockPosition === "right" ? "left" : "right";
  useLayoutEffect(() => {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      document.documentElement.dataset.theme = colorMode === "system" ? (systemTheme.matches ? "dark" : "light") : colorMode;
    };
    applyTheme();
    if (colorMode !== "system") return;
    systemTheme.addEventListener("change", applyTheme);
    return () => systemTheme.removeEventListener("change", applyTheme);
  }, [colorMode]);
  useLayoutEffect(() => {
    document.documentElement.dataset.dockPosition = dockPosition;
    document.documentElement.dataset.workspaceBackground = background;
  }, [dockPosition, background]);
  useLayoutEffect(() => {
    workspace.current?.scrollTo(0, 0);
  }, [path]);
  useEffect(() => subscribeToJournalSettingsRequests(() => setSettingsCategory("journals")), []);
  useEffect(() => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    let closing = false;
    async function closeWindow(toTray: boolean) {
      if (closing) return;
      closing = true;
      try {
        if (toTray && await invoke<boolean>("hide_to_tray")) return;
        if (await canCloseDocuments()) {
          await invoke("exit_oop");
        } else {
          await invoke("restore_main_window");
          window.alert("文档尚未保存。请检查安装目录权限后重试。");
        }
      } catch (error) {
        console.error(error);
        await invoke("restore_main_window").catch(console.error);
        window.alert("无法关闭窗口，请重试。");
      } finally {
        closing = false;
      }
    }
    const closeListener = appWindow.onCloseRequested(event => {
      event.preventDefault();
      void closeWindow(readPreferences().closeToTray);
    });
    const exitListener = appWindow.listen("oop:exit-requested", () => void closeWindow(false));
    const todosListener = appWindow.listen("oop:show-todos", () => navigateToTool(new URL("/tasks", location.href)));
    const listeners = [closeListener, exitListener, todosListener];
    for (const listener of listeners) void listener.catch(console.error);
    return () => {
      for (const listener of listeners) void listener.then(unlisten => unlisten(), () => {});
    };
  }, []);
  const ToolPage = path === "/tasks" ? null : pages[path];
  return <>
    <WindowTitlebar />
    <div ref={workspace} className="studio-shell">
      <nav className="oop-dock" aria-label="工具导航">
        <Link className="oop-dock-brand" href="/tasks" aria-label="OOP 首页">
          <Image src="/studio-icon.png" width={30} height={30} alt="" />
          <span className="oop-dock-label" aria-hidden="true">OOP 首页</span>
        </Link>
        {desktopTools.map(({ id, href, label, icon: Icon }) => (
          <Link key={id} href={href} aria-label={label} aria-current={path === href ? "page" : undefined}>
            <Icon size={20} aria-hidden="true" />
            <span className="oop-dock-label" aria-hidden="true">{label}</span>
          </Link>
        ))}
        <ColorModeMenu value={colorMode} onChange={settings.setColorMode} dockSide={colorMenuSide} />
        <button className="oop-dock-settings" type="button" aria-label="设置" aria-haspopup="dialog"
          onClick={() => setSettingsCategory("general")}>
          <Settings size={20} aria-hidden="true" />
          <span className="oop-dock-label" aria-hidden="true">设置</span>
        </button>
      </nav>
      {ToolPage ? <ToolPage /> : <ResearchProjects allTasks taskDefaultDueTime={taskDueTime} />}
      {!settingsCategory && settings.preferencesError && <p className="oop-dock-preference-error" role="alert">{settings.preferencesError}</p>}
      {settings.available && !settingsCategory && <button className="button primary oop-update-notification" type="button"
        onClick={() => setSettingsCategory("about")}>
        <ArrowUpCircle size={16} aria-hidden="true" /> OOP {settings.available.version} 可更新
      </button>}
      {settingsCategory && <DesktopSettings settings={settings} initialCategory={settingsCategory} onClose={() => setSettingsCategory(null)} />}
    </div>
    <Toaster />
  </>;
}

const root = document.getElementById("root");
if (!root) throw new Error("无法加载OOP。");
history.scrollRestoration = "manual";
const openSettingsOnLaunch = location.pathname.replace(/\/$/, "") === "/settings";
if (location.pathname === "/" || openSettingsOnLaunch) {
  const { startup } = readPreferences();
  if (startup !== "/" || openSettingsOnLaunch) history.replaceState(null, "", startup);
} else if (location.pathname === "/projects" || location.pathname.startsWith("/projects/")) {
  history.replaceState(null, "", "/tasks");
}
createRoot(root).render(<DesktopApp openSettingsOnLaunch={openSettingsOnLaunch} />);

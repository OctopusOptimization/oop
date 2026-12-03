import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { Menu } from "@base-ui/react/menu";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { canCloseDocuments } from "./document-data";
import { ArrowUpCircle, Copy, Minus, Settings, Square, X } from "lucide-react";
import { desktopTools } from "../components/studio-header";
import CitationStudio from "../app/page";
import JournalsPage from "../app/journals/page";
import LatexPage from "../app/latex/page";
import TablesPage from "../app/tables/page";
import { getToolPath, subscribeToNavigation } from "./navigation";
import { ResearchProjects } from "./projects";
import { colorModes, DesktopSettings, readPreferences, useDesktopSettings, type SettingsCategory } from "./settings";
import Link from "./static-link";
import Image from "./static-image";
import "../app/globals.css";
import "./desktop.css";

const pages = {
  "/": CitationStudio,
  "/journals": JournalsPage,
  "/latex": LatexPage,
  "/tables": TablesPage,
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
  const isCompactDock = useSyncExternalStore(subscribeCompactDock, getCompactDock);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory | null>(openSettingsOnLaunch ? "general" : null);
  const { dockPosition, background, colorMode, taskDueTime } = settings.preferences;
  const currentMode = colorModes.find(mode => mode.id === colorMode) ?? colorModes[0];
  const ColorModeIcon = currentMode.icon;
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
  useEffect(() => {
    if (!isTauri()) return;
    const listener = getCurrentWindow().onCloseRequested(async event => {
      if (await canCloseDocuments()) return;
      event.preventDefault();
      window.alert("文档尚未保存。请检查安装目录权限后重试。");
    });
    void listener.catch(console.error);
    return () => { void listener.then(unlisten => unlisten(), () => {}); };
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
        <Menu.Root modal={false}>
          <Menu.Trigger aria-label="颜色模式">
            <ColorModeIcon size={20} aria-hidden="true" />
            <span className="oop-dock-label" aria-hidden="true">颜色模式 · {currentMode.label}</span>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="oop-dock-menu-positioner" side={colorMenuSide} sideOffset={14} collisionPadding={8} positionMethod="fixed">
              <Menu.Popup className="oop-dock-menu" aria-label="颜色模式">
                <Menu.RadioGroup value={colorMode} onValueChange={(value: string) => {
                  const mode = colorModes.find(item => item.id === value);
                  if (mode) settings.setColorMode(mode.id);
                }}>
                  {colorModes.map(({ id, label, icon: Icon }) => <Menu.RadioItem key={id} value={id} closeOnClick className="oop-dock-menu-item">
                    <Menu.RadioItemIndicator className="oop-dock-menu-dot" aria-hidden="true" />
                    <Icon size={17} aria-hidden="true" />
                    <span>{label}</span>
                  </Menu.RadioItem>)}
                </Menu.RadioGroup>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <button className="oop-dock-settings" type="button" aria-label="设置" aria-haspopup="dialog"
          onClick={() => setSettingsCategory("general")}>
          <Settings size={20} aria-hidden="true" />
          <span className="oop-dock-label" aria-hidden="true">设置</span>
        </button>
      </nav>
      {ToolPage ? <ToolPage /> : <ResearchProjects allTasks taskDefaultDueTime={taskDueTime} />}
      {!settingsCategory && settings.preferencesError && <p className="oop-dock-preference-error" role="alert">{settings.preferencesError}</p>}
      {settings.available && !settingsCategory && <button className="button primary oop-update-notification" type="button"
        onClick={() => setSettingsCategory("updates")}>
        <ArrowUpCircle size={16} aria-hidden="true" /> OOP {settings.available.version} 可更新
      </button>}
      {settingsCategory && <DesktopSettings settings={settings} initialCategory={settingsCategory} onClose={() => setSettingsCategory(null)} />}
    </div>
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

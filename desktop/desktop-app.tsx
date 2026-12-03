import { createElement, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { canCloseDocuments } from "./document-data";
import { ArrowUpCircle } from "lucide-react";
import CitationStudio from "../app/page";
import JournalsPage from "../app/journals/page";
import LatexPage from "../app/latex/page";
import TablesPage from "../app/tables/page";
import { getToolPath, navigateToTool, subscribeToNavigation } from "./navigation";
import { ResearchProjects } from "./projects";
import { DesktopSettings, readPreferences, useDesktopSettings } from "./settings";
import "../app/globals.css";
import "./desktop.css";

const pages = {
  "/": CitationStudio,
  "/journals": JournalsPage,
  "/latex": LatexPage,
  "/tables": TablesPage,
};

function DesktopApp() {
  const path = useSyncExternalStore(subscribeToNavigation, getToolPath);
  const settings = useDesktopSettings();
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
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
  if (path === "/settings") return <DesktopSettings settings={settings} />;
  const page = path === "/tasks"
    ? <ResearchProjects key={path} allTasks />
    : createElement(pages[path as keyof typeof pages]);
  return <>
    {page}
    {settings.available && <button className="button primary oop-update-notification" type="button"
      onClick={() => navigateToTool(new URL("/settings", location.href))}>
      <ArrowUpCircle size={16} aria-hidden="true" /> OOP {settings.available.version} 可更新
    </button>}
  </>;
}

const root = document.getElementById("root");
if (!root) throw new Error("无法加载OOP。");
history.scrollRestoration = "manual";
if (location.pathname === "/") {
  const { startup } = readPreferences();
  if (startup !== "/") history.replaceState(null, "", startup);
} else if (location.pathname === "/projects" || location.pathname.startsWith("/projects/")) {
  history.replaceState(null, "", "/tasks");
}
createRoot(root).render(<DesktopApp />);

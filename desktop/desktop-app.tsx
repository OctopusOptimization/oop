import { useLayoutEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUpCircle } from "lucide-react";
import CitationStudio from "../app/page";
import JournalsPage from "../app/journals/page";
import LatexPage from "../app/latex/page";
import TablesPage from "../app/tables/page";
import { getToolPath, navigateToTool, subscribeToNavigation } from "./navigation";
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
  if (path === "/settings") return <DesktopSettings settings={settings} />;
  const Page = pages[path];
  return <>
    <Page />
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
}
createRoot(root).render(<DesktopApp />);

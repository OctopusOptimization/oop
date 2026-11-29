import { useLayoutEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import CitationStudio from "../app/page";
import JournalsPage from "../app/journals/page";
import LatexPage from "../app/latex/page";
import TablesPage from "../app/tables/page";
import { getToolPath, subscribeToNavigation } from "./navigation";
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
  const Page = pages[path];
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  return <Page />;
}

const root = document.getElementById("root");
if (!root) throw new Error("无法加载科研工具集。");
history.scrollRestoration = "manual";
createRoot(root).render(<DesktopApp />);

const toolPaths = ["/", "/journals", "/latex", "/tables", "/settings"] as const;
type ToolPath = typeof toolPaths[number];
const navigationEvent = "studio:navigation";

function toolPath(pathname: string): ToolPath | undefined {
  const normalized = pathname.replace(/\/$/, "") || "/";
  return toolPaths.find(path => path === normalized);
}

export function getToolPath(): ToolPath {
  return toolPath(window.location.pathname) ?? "/";
}

export function subscribeToNavigation(update: () => void): () => void {
  window.addEventListener("popstate", update);
  window.addEventListener(navigationEvent, update);
  return () => {
    window.removeEventListener("popstate", update);
    window.removeEventListener(navigationEvent, update);
  };
}

export function navigateToTool(url: URL): boolean {
  if (url.origin !== window.location.origin || url.hash || !toolPath(url.pathname)) return false;
  if (url.href !== window.location.href) {
    window.history.pushState(null, "", url);
    window.dispatchEvent(new Event(navigationEvent));
  }
  return true;
}

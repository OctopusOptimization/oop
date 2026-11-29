import type { ComponentProps, MouseEvent } from "react";
import { navigateToTool } from "./navigation";

export default function StaticLink({ onClick, ...props }: ComponentProps<"a">) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    const link = event.currentTarget;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || (link.target && link.target !== "_self") ||
        link.hasAttribute("download") || !link.href) return;
    if (navigateToTool(new URL(link.href))) event.preventDefault();
  }
  return <a {...props} onClick={handleClick} />;
}

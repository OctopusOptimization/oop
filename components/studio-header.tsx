import Image from "next/image";
import Link from "next/link";
import { BookOpen, FileText, ListTodo, Sigma, Table2, WrapText } from "lucide-react";
import { WebSettings } from "./journal-settings";

const tools = [
  { id: "citations", href: "/", label: "文献检索", icon: FileText },
  { id: "journals", href: "/journals", label: "期刊检索", icon: BookOpen },
  { id: "latex", href: "/latex", label: "LaTeX 公式", icon: Sigma },
  { id: "tables", href: "/tables", label: "LaTeX 表格", icon: Table2 },
  { id: "formatting", href: "/formatting", label: "排版整理", icon: WrapText },
] as const;

export const desktopTools = [
  { id: "tasks", href: "/tasks", label: "待办", icon: ListTodo },
  ...tools,
] as const;

export function StudioHeader({ active }: {
  active: typeof desktopTools[number]["id"] | "projects";
}) {
  if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-desktop")) return null;
  return (
    <header className="site-header">
      <div className="frame header-content">
        <Link className="brand" href="/" aria-label="OOP首页">
          <Image className="brand-mark" src="/studio-icon.png" alt="" width={34} height={34} unoptimized />
          OOP
        </Link>
        <nav className="tool-nav" aria-label="工具导航">
          {tools.map(({ id, href, label, icon: Icon }) => (
            <Link key={id} href={href} aria-current={active === id ? "page" : undefined}>
              <Icon size={18} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        <WebSettings />
      </div>
    </header>
  );
}

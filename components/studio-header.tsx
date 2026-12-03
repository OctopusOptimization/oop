import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { BookOpen, FileText, ListTodo, Settings, Sigma, Table2 } from "lucide-react";

const tools = [
  { id: "citations", href: "/", label: "引文生成", icon: FileText },
  { id: "journals", href: "/journals", label: "期刊检索", icon: BookOpen },
  { id: "latex", href: "/latex", label: "LaTeX 公式", icon: Sigma },
  { id: "tables", href: "/tables", label: "LaTeX 表格", icon: Table2 },
] as const;

const desktopNavigation = [
  { id: "tasks", href: "/tasks", label: "我的任务", icon: ListTodo },
  ...tools,
  { id: "settings", href: "/settings", label: "设置", icon: Settings },
] as const;

export function StudioHeader({ active, children }: {
  active: typeof desktopNavigation[number]["id"] | "projects";
  children?: ReactNode;
}) {
  const isDesktop = typeof document !== "undefined" && document.documentElement.hasAttribute("data-desktop");
  const navigation = isDesktop ? desktopNavigation : tools;
  return (
    <header className="site-header">
      <div className="frame header-content">
        <Link className="brand" href={isDesktop ? "/tasks" : "/"} aria-label="OOP首页">
          <Image className="brand-mark" src="/studio-icon.png" alt="" width={34} height={34} unoptimized />
          OOP
        </Link>
        <nav className="tool-nav" aria-label="工具导航">
          {navigation.map(({ id, href, label, icon: Icon }) => (
            <Link key={id} href={href} aria-current={active === id ? "page" : undefined}>
              <Icon size={18} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </header>
  );
}

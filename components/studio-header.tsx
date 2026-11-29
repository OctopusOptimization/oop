import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { BookOpen, FileText, Settings, Sigma, Table2 } from "lucide-react";

const tools = [
  { id: "citations", href: "/", label: "引文生成", icon: FileText },
  { id: "journals", href: "/journals", label: "期刊检索", icon: BookOpen },
  { id: "latex", href: "/latex", label: "LaTeX 公式", icon: Sigma },
  { id: "tables", href: "/tables", label: "LaTeX 表格", icon: Table2 },
] as const;

export function StudioHeader({ active, children }: {
  active: (typeof tools)[number]["id"] | "settings";
  children?: ReactNode;
}) {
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
          {typeof document !== "undefined" && document.documentElement.hasAttribute("data-desktop") &&
            <Link href="/settings" aria-current={active === "settings" ? "page" : undefined}>
              <Settings size={18} aria-hidden="true" /> 设置
            </Link>}
        </nav>
        {children}
      </div>
    </header>
  );
}

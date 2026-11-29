import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { BookOpen, FileText, Sigma, Table2 } from "lucide-react";

const tools = [
  { id: "citations", href: "/", label: "引文生成", icon: FileText },
  { id: "journals", href: "/journals", label: "期刊检索", icon: BookOpen },
  { id: "latex", href: "/latex", label: "LaTeX 公式", icon: Sigma },
  { id: "tables", href: "/tables", label: "LaTeX 表格", icon: Table2 },
] as const;

export function StudioHeader({ active, children }: {
  active: (typeof tools)[number]["id"];
  children?: ReactNode;
}) {
  return (
    <header className="site-header">
      <div className="frame header-content">
        <Link className="brand" href="/" aria-label="科研工具集首页">
          <Image className="brand-mark" src="/studio-icon.png" alt="" width={34} height={34} unoptimized />
          科研工具集
        </Link>
        <nav className="tool-nav" aria-label="工具导航">
          {tools.map(({ id, href, label, icon: Icon }) => (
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

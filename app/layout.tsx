import type { Metadata } from "next";
import { Toaster } from "../components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "OOP", template: "%s · OOP" },
  description: "检索文献和期刊，生成引文，编辑 LaTeX 公式和表格。",
  icons: { icon: "/favicon.ico" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body className="studio-shell">{children}<Toaster /></body></html>;
}


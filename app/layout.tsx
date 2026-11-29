import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "OOP", template: "%s · OOP" },
  description: "生成参考文献，检索期刊信息，编辑 LaTeX 公式和表格。",
  icons: { icon: "/favicon.ico" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body className="studio-shell">{children}</body></html>;
}


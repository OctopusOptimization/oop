import type { Metadata } from "next";
import { StudioHeader } from "../../components/studio-header";
import { TableEditor } from "./table-editor";

export const metadata: Metadata = {
  title: "LaTeX 表格生成器",
  description: "从 Excel 或 CSV 导入数据，制作论文三线表并导出 LaTeX 源码。",
};

export default function TablesPage() {
  return (
    <>
      <StudioHeader active="tables" />
      <main className="frame main">
        <section className="tool-intro" aria-labelledby="tables-title">
          <h1 id="tables-title">LaTeX 表格生成器</h1>
          <p>粘贴 Excel 数据或直接编辑单元格，生成可用于论文的 LaTeX 表格。</p>
        </section>
        <TableEditor />
      </main>
    </>
  );
}

import type { Metadata } from "next";
import "katex/dist/katex.min.css";
import { StudioHeader } from "../../components/studio-header";
import { EquationEditor } from "./equation-editor";

export const metadata: Metadata = {
  title: "LaTeX 公式编辑器",
  description: "编辑 LaTeX 公式，实时预览分数、积分、矩阵和多行公式，复制到论文中使用。",
};

export default function LatexPage() {
  return (
    <>
      <StudioHeader active="latex" />
      <main className="frame main">
        <section className="tool-intro" aria-labelledby="latex-title">
          <h1 id="latex-title">LaTeX 公式编辑器</h1>
          <p>输入或粘贴公式，实时预览，复制到论文或笔记。</p>
        </section>
        <EquationEditor />
      </main>
    </>
  );
}

import type { Metadata } from "next";
import { StudioHeader } from "../../components/studio-header";
import { FormattingWorkspace } from "./workspace";

export const metadata: Metadata = {
  title: "排版与文献整理",
  description: "在本机格式化 BibTeX、检查重复引文、整理 LaTeX 公式片段。",
};

export default function FormattingPage() {
  return <>
    <StudioHeader active="formatting" />
    <main className="frame main">
      <section className="tool-intro" aria-labelledby="formatting-title">
        <h1 id="formatting-title">排版与文献整理</h1>
      </section>
      <FormattingWorkspace />
    </main>
  </>;
}

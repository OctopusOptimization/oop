import type { Metadata } from "next";
import { StudioHeader } from "../../components/studio-header";
import { JournalSearch } from "./journal-search";

export const metadata: Metadata = {
  title: "期刊检索",
  description: "按期刊名称或 ISSN 检索期刊，核对出版社、ISO 缩写和投稿分区。",
};

export default function JournalsPage() {
  return (
    <>
      <StudioHeader active="journals" />
      <JournalSearch />
    </>
  );
}

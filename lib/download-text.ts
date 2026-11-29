import { invoke, isTauri } from "@tauri-apps/api/core";

export async function downloadText(text: string, name: string) {
  if (isTauri()) {
    try {
      const filename = await invoke<string>("save_text_export", { text, name });
      return "已保存到安装目录下的 data\\downloads\\" + filename;
    } catch (error) {
      return typeof error === "string" ? error : "无法保存下载文件，请重试。";
    }
  }
  const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "已生成下载文件。";
}

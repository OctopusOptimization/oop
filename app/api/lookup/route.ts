import { lookupReference } from "../../../lib/lookup";

export async function POST(request: Request): Promise<Response> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("text/plain")) return Response.json({ message: "请提交纯文本。" }, { status: 415 });
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ message: "请输入一条参考文献。" }, { status: 400 });
  const decoder = new TextDecoder();
  let size = 0;
  let raw = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 12000) {
      await reader.cancel();
      return Response.json({ message: "单条文献过长。" }, { status: 413 });
    }
    raw += decoder.decode(value, { stream: true });
  }
  raw = (raw + decoder.decode()).trim();
  if (!raw || raw.length > 3000) return Response.json({ message: "单条文献须为 1–3000 个字符。" }, { status: 400 });
  return Response.json(await lookupReference(raw), { headers: { "Cache-Control": "no-store" } });
}


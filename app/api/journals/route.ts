import { searchJournals } from "../../../lib/journals";
import { normalizedTitle } from "../../../lib/references";

export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (query.length > 180 || !normalizedTitle(query)) {
    return Response.json({ message: "请输入 180 字符以内的期刊名称或 ISSN。" }, { status: 400 });
  }

  try {
    return Response.json({ journals: await searchJournals(query) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ message: "暂时无法连接 Crossref，请稍后重试。" }, { status: 502 });
  }
}

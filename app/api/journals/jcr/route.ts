import { lookupJcr } from "../../../../lib/journal-jcr";
import { parseIssn } from "../../../../lib/issn";

export async function GET(request: Request): Promise<Response> {
  const values = new URL(request.url).searchParams.getAll("issn");
  const issns = values.map(parseIssn).filter(issn => issn !== undefined);
  if (!issns.length || issns.length !== values.length || issns.length > 8) {
    return Response.json({ message: "请提供 1–8 个有效的 ISSN。" }, { status: 400 });
  }

  return Response.json(await lookupJcr([...new Set(issns)]), { headers: { "Cache-Control": "no-store" } });
}

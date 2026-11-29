import { cookies } from "next/headers";
import { lookupEasyScholar, validEasyScholarKey, type EasyScholarSettings } from "../../../../lib/journal-easyscholar";
import { normalizedTitle } from "../../../../lib/references";

const cookieName = "citation_studio_easyscholar";
const disabled = "disabled";
const path = "/api/journals/easyscholar";

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function getSettings(request: Request) {
  const url = new URL(request.url);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const localKey = loopback ? process.env.EASYSCHOLAR_LOCAL_SECRET_KEY?.trim() : undefined;
  const defaultKey = process.env.EASYSCHOLAR_SECRET_KEY?.trim() || localKey;
  const cookieStore = await cookies();
  const saved = cookieStore.get(cookieName)?.value;
  const source = saved === disabled ? "disabled" : validEasyScholarKey(saved) ? "browser" : validEasyScholarKey(defaultKey) ? "server" : "unset";
  const settings: EasyScholarSettings = { source, hasServerKey: validEasyScholarKey(defaultKey) };
  return { url, loopback, settings, cookieStore, key: source === "browser" ? saved : source === "server" ? defaultKey : undefined };
}

export async function GET(request: Request) {
  return json((await getSettings(request)).settings);
}

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  const hostOrigin = `${url.protocol}//${request.headers.get("host")}`;
  // Next may normalize the request URL to localhost even when the browser uses 127.0.0.1.
  if (site ? site !== "same-origin" : origin && origin !== url.origin && origin !== hostOrigin) {
    return json({ message: "请在科研工具集页面操作。" }, 403);
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ message: "请求格式无效。" }, 415);
  }
  const body = await request.json().catch(() => null) as { action?: string; key?: unknown; title?: unknown } | null;
  const { loopback, settings, cookieStore, key } = await getSettings(request);
  const cookieOptions = { httpOnly: true, sameSite: "strict" as const, secure: url.protocol === "https:", path, maxAge: 30 * 24 * 60 * 60 };

  if (body?.action === "lookup") {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (title.length > 300 || !normalizedTitle(title)) return json({ message: "请提供有效刊名。" }, 400);
    if (!key) return json({ state: settings.source === "disabled" ? "disabled" : "unset" });
    return json(await lookupEasyScholar(key, title));
  }

  if (body?.action === "save") {
    if (url.protocol !== "https:" && !loopback) return json({ message: "请通过 HTTPS 或本机地址配置密钥。" }, 403);
    const entered = typeof body.key === "string" ? body.key.trim() : undefined;
    if (!validEasyScholarKey(entered)) return json({ message: "请输入有效的 easyScholar SecretKey。" }, 400);
    const test = await lookupEasyScholar(entered, "Nature");
    if (test.state === "invalid") return json({ message: "easyScholar 拒绝了该密钥，请在官网核对。" }, 422);
    if (test.state === "limited") return json({ message: "easyScholar 请求频率受限，请稍后再试。" }, 429);
    if (test.state !== "matched" && test.state !== "unmatched") return json({ message: "暂时无法验证密钥，请稍后再试。" }, 502);
    cookieStore.set(cookieName, entered, cookieOptions);
    return json({ ...settings, source: "browser" });
  }
  if (body?.action === "disable") {
    cookieStore.set(cookieName, disabled, cookieOptions);
    return json({ ...settings, source: "disabled" });
  }
  if (body?.action === "reset") {
    cookieStore.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
    return json({ ...settings, source: settings.hasServerKey ? "server" : "unset" });
  }
  return json({ message: "无法识别该操作。" }, 400);
}

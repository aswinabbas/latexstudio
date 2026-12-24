import { checkPassword, clientKey, makeCookie, rateLimited } from "@/lib/session";
import { fail, HttpError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    if (!process.env.APP_PASSWORD && process.env.NODE_ENV === "production") {
      throw new HttpError(500, "APP_PASSWORD belum diisi di environment server.");
    }
    if (rateLimited(`login:${clientKey(req)}`, 8, 60_000)) {
      throw new HttpError(429, "Terlalu banyak percobaan. Tunggu semenit.");
    }
    const b = (await req.json().catch(() => ({}))) as { password?: unknown };
    if (typeof b.password !== "string" || !checkPassword(b.password)) {
      throw new HttpError(401, "Password salah.");
    }
    return Response.json({ ok: true }, { headers: { "Set-Cookie": makeCookie() } });
  } catch (e) {
    return fail(e);
  }
}

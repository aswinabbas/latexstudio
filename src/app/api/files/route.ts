import { fail, HttpError } from "@/lib/http";
import { requireAuth } from "@/lib/session";
import { docStore } from "@/lib/server";
import { MAX_DOC_CHARS } from "@/lib/sheetsStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    requireAuth(req);
    return Response.json({ files: await docStore().list() });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    requireAuth(req);
    const b = (await req.json().catch(() => ({}))) as { title?: unknown; content?: unknown };
    const content = typeof b.content === "string" ? b.content : "";
    if (content.length > MAX_DOC_CHARS) throw new HttpError(413, "Dokumen terlalu besar.");
    const title = typeof b.title === "string" ? b.title : "";
    return Response.json({ file: await docStore().create(title, content) });
  } catch (e) {
    return fail(e);
  }
}

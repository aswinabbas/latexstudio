import { fail, HttpError } from "@/lib/http";
import { requireAuth } from "@/lib/session";
import { assetStore } from "@/lib/server";
import { AssetError } from "@/lib/assetsStore";
import { NotFoundError } from "@/lib/sheetsStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ aid: string }> };

function map(e: unknown) {
  if (e instanceof AssetError) return Response.json({ error: e.message }, { status: e.status });
  if (e instanceof NotFoundError) return fail(new HttpError(404, "Gambar tidak ditemukan."));
  return fail(e);
}

export async function GET(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    const { meta, base64 } = await assetStore().getData((await params).aid);
    return new Response(Buffer.from(base64, "base64"), {
      headers: {
        "Content-Type": meta.mime,
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": `inline; filename="${meta.name.split("/").pop()}"`,
      },
    });
  } catch (e) {
    return map(e);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    const b = (await req.json().catch(() => ({}))) as { name?: unknown };
    if (typeof b.name !== "string") return Response.json({ error: "Butuh name." }, { status: 400 });
    return Response.json({ asset: await assetStore().rename((await params).aid, b.name) });
  } catch (e) {
    return map(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    await assetStore().remove((await params).aid);
    return Response.json({ ok: true });
  } catch (e) {
    return map(e);
  }
}

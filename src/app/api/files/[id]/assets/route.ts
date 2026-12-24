import { fail } from "@/lib/http";
import { requireAuth } from "@/lib/session";
import { assetStore } from "@/lib/server";
import { AssetError } from "@/lib/assetsStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    return Response.json({ assets: await assetStore().list((await params).id) });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    const b = (await req.json().catch(() => ({}))) as { name?: unknown; data?: unknown };
    if (typeof b.name !== "string" || typeof b.data !== "string") {
      return Response.json({ error: "Butuh name dan data (base64)." }, { status: 400 });
    }
    return Response.json({ asset: await assetStore().put((await params).id, b.name, b.data) });
  } catch (e) {
    if (e instanceof AssetError) return Response.json({ error: e.message }, { status: e.status });
    return fail(e);
  }
}

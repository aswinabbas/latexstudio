import { fail, HttpError } from "@/lib/http";
import { requireAuth } from "@/lib/session";
import { assetStore, docStore } from "@/lib/server";
import { ConflictError, NotFoundError, TooLargeError } from "@/lib/sheetsStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

function map(e: unknown) {
  if (e instanceof NotFoundError) return fail(new HttpError(404, e.message));
  if (e instanceof TooLargeError) return fail(new HttpError(413, e.message));
  if (e instanceof ConflictError) {
    return Response.json({ error: e.message, conflict: true, remoteUpdatedAt: e.remoteUpdatedAt }, { status: 409 });
  }
  return fail(e);
}

export async function GET(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    return Response.json({ file: await docStore().get((await params).id) });
  } catch (e) {
    return map(e);
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    const b = (await req.json().catch(() => ({}))) as {
      title?: unknown; content?: unknown; expectedUpdatedAt?: unknown; force?: unknown;
    };
    const meta = await docStore().update(
      (await params).id,
      {
        title: typeof b.title === "string" ? b.title : undefined,
        content: typeof b.content === "string" ? b.content : undefined,
      },
      {
        expectedUpdatedAt: typeof b.expectedUpdatedAt === "string" ? b.expectedUpdatedAt : undefined,
        force: b.force === true,
      }
    );
    return Response.json({ meta });
  } catch (e) {
    return map(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    requireAuth(req);
    const id = (await params).id;
    await docStore().remove(id);
    await assetStore().removeByDoc(id).catch(() => {}); // gambar yatim tidak menghalangi hapus
    return Response.json({ ok: true });
  } catch (e) {
    return map(e);
  }
}

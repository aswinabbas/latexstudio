import { fail, HttpError } from "@/lib/http";
import { makeTicket, requireAuth } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Tiket 5 menit agar browser boleh compile langsung ke compiler sendiri. */
export async function POST(req: Request) {
  try {
    requireAuth(req);
    const url = (process.env.COMPILER_URL || "").trim().replace(/\/+$/, "");
    const secret = process.env.COMPILER_TOKEN || "";
    if (!url || !secret) throw new HttpError(503, "COMPILER_URL / COMPILER_TOKEN belum diisi.");
    return Response.json({ url: `${url}/builds/sync`, ticket: makeTicket(secret) });
  } catch (e) {
    return fail(e);
  }
}

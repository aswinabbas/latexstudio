import { authDisabled, isAuthed } from "@/lib/session";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  if (!isAuthed(req)) return Response.json({ error: "Belum login." }, { status: 401 });
  return Response.json({ ok: true, open: authDisabled() });
}

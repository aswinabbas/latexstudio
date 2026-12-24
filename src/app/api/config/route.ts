import { fail } from "@/lib/http";
import { requireAuth } from "@/lib/session";
export const dynamic = "force-dynamic";

/** Konfigurasi compile untuk browser (tanpa rahasia). */
export async function GET(req: Request) {
  try {
    requireAuth(req);
    return Response.json({
      maxLines: Number(process.env.COMPILE_MAX_LINES) || 3000,
      direct: !!(process.env.COMPILER_URL && process.env.COMPILER_TOKEN),
      local: (process.env.COMPILE_MODE || "").toLowerCase() === "local",
    });
  } catch (e) {
    return fail(e);
  }
}

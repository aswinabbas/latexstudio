import { fail } from "@/lib/http";
import { compileLocal } from "@/lib/localLatex";
import { clientKey, rateLimited, requireAuth } from "@/lib/session";
import { cleanAssetName } from "@/lib/assetNames";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // detik; batas maksimum paket gratis Vercel

const COMPILERS = ["pdflatex", "xelatex", "lualatex"];
const MAX_SOURCE = 1_100_000;
const DEFAULT_URL = "https://latex.ytotech.com/builds/sync";

/**
 * Jalur ini dipakai untuk dokumen pendek/sedang lewat compiler publik (ytotech)
 * atau COMPILE_MODE=local. Dokumen besar sebaiknya dikompilasi langsung dari
 * browser ke compiler sendiri (lihat /api/compile-ticket), karena fungsi Vercel
 * dibatasi 60 detik dan respons 4,5 MB.
 */

function resolveCompileUrl(raw: string | undefined): string | null {
  let v = (raw || "").trim().replace(/^["']|["']$/g, "");
  if (!v) return DEFAULT_URL;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    if (u.pathname === "/" || u.pathname === "") u.pathname = "/builds/sync";
    return u.toString();
  } catch {
    return null;
  }
}

type Asset = { name: string; data: string };

export async function POST(req: Request) {
  try {
    requireAuth(req);
  } catch (e) {
    return fail(e);
  }
  const perMin = Number(process.env.COMPILE_RATE_PER_MIN) || 20;
  if (rateLimited(`compile:${clientKey(req)}`, perMin, 60_000)) {
    return Response.json({ error: "Terlalu sering compile.", log: `Batas ${perMin} compile per menit.` }, { status: 429 });
  }

  let body: { content?: unknown; compiler?: unknown; assets?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body tidak valid." }, { status: 400 });
  }
  const content = typeof body.content === "string" ? body.content : "";
  const compiler = typeof body.compiler === "string" && COMPILERS.includes(body.compiler) ? body.compiler : "pdflatex";
  if (!content.trim()) return Response.json({ error: "Dokumen kosong." }, { status: 400 });
  if (content.length > MAX_SOURCE) return Response.json({ error: "Dokumen terlalu besar." }, { status: 413 });

  const assets: Asset[] = [];
  if (Array.isArray(body.assets)) {
    for (const a of body.assets as { name?: unknown; data?: unknown }[]) {
      if (typeof a?.name !== "string" || typeof a?.data !== "string") continue;
      const name = cleanAssetName(a.name);
      if (name) assets.push({ name, data: a.data });
    }
  }

  if ((process.env.COMPILE_MODE || "").toLowerCase() === "local") {
    const ms = Number(process.env.COMPILE_TIMEOUT_MS) || 300_000;
    const r = await compileLocal(content, compiler, ms, assets);
    if (r.ok) return pdfResponse(new Uint8Array(r.pdf), "local");
    return Response.json({ error: r.error, log: r.log }, { status: r.status });
  }

  const url = resolveCompileUrl(process.env.COMPILE_URL);
  if (!url) {
    return Response.json({ error: "COMPILE_URL tidak valid.", log: `Nilai: "${process.env.COMPILE_URL}"` }, { status: 500 });
  }
  const timeout = Number(process.env.COMPILE_TIMEOUT_MS) || 50_000;

  let up: Response;
  try {
    up = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        compiler,
        resources: [
          { main: true, path: "main.tex", content },
          ...assets.map((a) => ({ path: a.name, file: a.data })),
        ],
      }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    const t = e instanceof Error && e.name === "TimeoutError";
    return Response.json(
      {
        error: t ? "Compiler publik terlalu lama merespons." : "Tidak bisa menghubungi compiler publik.",
        log: "Dokumen besar sebaiknya dikompilasi di compiler sendiri (lihat README, bagian Compiler sendiri).",
        retry: true,
      },
      { status: 504 }
    );
  }

  const type = up.headers.get("content-type") || "";
  if (up.ok && type.includes("pdf")) return pdfResponse(await up.arrayBuffer(), "public");

  const raw = await up.text();
  let log = raw;
  try {
    const j = JSON.parse(raw);
    log = [j.error, j.logs, j.message].filter(Boolean).join("\n\n") || raw;
  } catch { /* bukan JSON */ }
  if (up.status === 429) {
    return Response.json(
      { error: "Batas permintaan compiler publik tercapai.", log: "Tunggu beberapa detik lalu coba lagi, atau pakai compiler sendiri.", retry: true },
      { status: 429 }
    );
  }
  console.error(`[compile] HTTP ${up.status}\n${raw.slice(0, 2000)}`);
  return Response.json(
    { error: "Kompilasi gagal.", log: `Respons compiler: HTTP ${up.status}\n\n${log}`.slice(0, 50_000), retry: up.status >= 500 },
    { status: up.status >= 500 ? 502 : 422 }
  );
}

function pdfResponse(pdf: ArrayBuffer | Uint8Array, via: string) {
  return new Response(pdf as BodyInit, {
    headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store", "X-Compiler": via },
  });
}

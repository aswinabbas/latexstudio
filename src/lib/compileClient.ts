import { api, UnauthorizedError, type AssetMeta } from "./api";
import { referencedAssets } from "./assetNames";

export type CompileCfg = { maxLines: number; direct: boolean; local: boolean };
export type CompileOut =
  | { ok: true; blob: Blob; via: string }
  | { ok: false; error: string; log: string };

const b64Cache = new Map<string, string>(); // id gambar -> base64 (isi gambar tidak berubah per id)

function countLines(s: string) {
  let n = 1;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
  return n;
}

async function readErr(res: Response): Promise<{ error: string; log: string; retry: boolean }> {
  const text = await res.text().catch(() => "");
  try {
    const j = JSON.parse(text);
    return {
      error: j.error || `Error ${res.status}`,
      log: [j.log, j.logs, j.message].filter(Boolean).join("\n\n"),
      retry: !!j.retry || res.status >= 500,
    };
  } catch {
    const tooLong = res.status === 504 || res.status === 502;
    return {
      error: tooLong ? "Server terlalu lama merespons (batas waktu Vercel)." : `Error ${res.status}`,
      log: tooLong ? "Dokumen ini terlalu besar untuk jalur biasa. Pasang compiler sendiri (lihat README)." : text.slice(0, 2000),
      retry: res.status >= 500,
    };
  }
}

async function viaDirect(
  content: string, compiler: string, files: { name: string; data: string }[], signal: AbortSignal
): Promise<CompileOut> {
  let t;
  try {
    t = await api.ticket();
  } catch (e) {
    if (e instanceof UnauthorizedError) throw e;
    return { ok: false, error: "Compiler sendiri belum dikonfigurasi.", log: e instanceof Error ? e.message : "" };
  }
  let res: Response;
  try {
    res = await fetch(t.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Compile-Ticket": t.ticket },
      body: JSON.stringify({
        compiler,
        resources: [
          { main: true, path: "main.tex", content },
          ...files.map((f) => ({ path: f.name, file: f.data })),
        ],
      }),
      signal,
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return {
      ok: false,
      error: timeout ? "Compiler sendiri terlalu lama merespons." : "Tidak bisa menghubungi compiler sendiri.",
      log: timeout
        ? "Batas 5 menit terlewati."
        : "Periksa COMPILER_URL, apakah Space/servernya sedang menyala, dan ALLOWED_ORIGIN di compiler (harus alamat web ini).",
    };
  }
  if (res.ok && (res.headers.get("content-type") || "").includes("pdf")) {
    return { ok: true, blob: await res.blob(), via: "own" };
  }
  const raw = await res.text();
  let log = raw;
  try {
    const j = JSON.parse(raw);
    log = [j.error, j.logs, j.message].filter(Boolean).join("\n\n") || raw;
  } catch { /* bukan JSON */ }
  if (res.status === 429) return { ok: false, error: "Compiler sendiri sedang sibuk.", log: "Coba lagi sebentar lagi." };
  return { ok: false, error: "Kompilasi gagal.", log: log.slice(0, 50_000) };
}

/** Bangunkan compiler sendiri (Space gratis bisa tertidur) tanpa menunggu hasilnya. */
export function warmUp(cfg: CompileCfg) {
  if (!cfg.direct) return;
  api.ticket().then((t) => fetch(t.url.replace(/\/builds\/sync$/, "/health"), { mode: "no-cors" }).catch(() => {})).catch(() => {});
}

export async function compileDoc(
  content: string, compiler: string, assets: AssetMeta[], cfg: CompileCfg
): Promise<CompileOut> {
  const used = referencedAssets(content, assets);
  const files: { name: string; data: string }[] = [];
  for (const a of used) {
    let d = b64Cache.get(a.id);
    if (!d) {
      d = await api.assetBase64(a.id);
      b64Cache.set(a.id, d);
    }
    files.push({ name: a.name, data: d });
  }
  const payload = content.length + files.reduce((n, f) => n + f.data.length, 0);
  const big = countLines(content) > cfg.maxLines || payload > 3_800_000;

  if (cfg.direct && big && !cfg.local) {
    return viaDirect(content, compiler, files, AbortSignal.timeout(300_000));
  }

  // Jalur biasa lewat server (ytotech atau TeX lokal)
  let res: Response;
  try {
    res = await fetch("/api/compile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, compiler, assets: files }),
    });
  } catch {
    return { ok: false, error: "Tidak bisa menghubungi server.", log: "Periksa koneksi internet." };
  }
  if (res.status === 401) {
    window.dispatchEvent(new Event("ls-unauth"));
    throw new UnauthorizedError();
  }
  if (res.ok) return { ok: true, blob: await res.blob(), via: res.headers.get("X-Compiler") || "" };

  const e = await readErr(res);
  if (e.retry && cfg.direct && !cfg.local) {
    const r = await viaDirect(content, compiler, files, AbortSignal.timeout(300_000));
    if (r.ok) return { ...r, via: "own" };
    return r;
  }
  if (e.retry && !cfg.direct && big) {
    e.log = `${e.log}\n\nDokumen ini ${countLines(content).toLocaleString("id-ID")} baris. Compiler publik gratis sering gagal untuk dokumen sebesar ini; pasang compiler sendiri (README, bagian "Compiler sendiri").`.trim();
  }
  return { ok: false, error: e.error, log: e.log };
}

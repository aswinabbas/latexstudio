import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Compile memakai TeX yang terpasang di komputer yang menjalankan server ini
 * (aktifkan dengan COMPILE_MODE=local). Tidak ada batas waktu dari layanan
 * publik; batasnya hanya COMPILE_TIMEOUT_MS.
 */

type Run = { code: number | null; timedOut: boolean; missing: boolean; stderr: string };

// Setelah memasang MacTeX/BasicTeX, binary ada di /Library/TeX/texbin
const EXTRA_PATH = ["/Library/TeX/texbin", "/usr/local/bin", "/opt/homebrew/bin"];

function run(bin: string, args: string[], cwd: string, timeoutMs: number): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...process.env,
          PATH: [process.env.PATH, ...EXTRA_PATH].filter(Boolean).join(path.delimiter),
        },
      },
      (err, _stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
        resolve({
          code: e ? (typeof e.code === "number" ? e.code : 1) : 0,
          timedOut: !!e?.killed,
          missing: e?.code === "ENOENT",
          stderr: String(stderr || ""),
        });
      }
    );
  });
}

/** Ambil bagian log yang berguna: mulai dari error pertama ("! ..."), atau ekor log. */
function usefulLog(log: string): string {
  const i = log.search(/^! /m);
  let out = i >= 0 ? log.slice(i, i + 6000) : log.slice(-6000);
  const stats = out.indexOf("Here is how much of TeX's memory you used");
  if (stats > 0) out = out.slice(0, stats); // buang statistik memori di ekor log
  return out.trim();
}

export type LocalResult =
  | { ok: true; pdf: Buffer }
  | { ok: false; error: string; log: string; status: number };

export async function compileLocal(
  content: string,
  engine: string,
  timeoutMs: number,
  assets: { name: string; data: string }[] = []
): Promise<LocalResult> {
  const dir = await mkdtemp(path.join(tmpdir(), "latex-studio-"));
  try {
    await writeFile(path.join(dir, "main.tex"), content, "utf8");
    for (const a of assets) {
      const full = path.join(dir, a.name);
      if (!full.startsWith(dir + path.sep)) continue; // jangan keluar dari folder kerja
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, Buffer.from(a.data, "base64"));
    }
    const args = [
      "-interaction=nonstopmode",
      "-halt-on-error",
      "-no-shell-escape", // jangan izinkan dokumen menjalankan perintah shell
      "main.tex",
    ];
    const deadline = Date.now() + timeoutMs;

    // Maks 3 putaran: ulangi hanya jika TeX meminta (daftar isi, referensi, dsb.)
    for (let pass = 1; pass <= 3; pass++) {
      const left = deadline - Date.now();
      if (left <= 0) {
        return { ok: false, status: 504, error: "Compile lokal melewati batas waktu.", log: `Batas ${Math.round(timeoutMs / 1000)} detik. Naikkan COMPILE_TIMEOUT_MS di .env.local.` };
      }
      const r = await run(engine, args, dir, left);
      if (r.missing) {
        return {
          ok: false,
          status: 500,
          error: `Perintah "${engine}" tidak ditemukan di komputer ini.`,
          log: "Pasang TeX dulu (BasicTeX atau MacTeX dari tug.org/mactex), lalu restart server. Atau hapus COMPILE_MODE=local untuk memakai layanan online.",
        };
      }
      let log = "";
      try {
        log = await readFile(path.join(dir, "main.log"), "utf8");
      } catch {
        /* log belum ada */
      }
      if (r.timedOut) {
        return { ok: false, status: 504, error: "Compile lokal melewati batas waktu.", log: `Batas ${Math.round(timeoutMs / 1000)} detik (putaran ${pass}). Naikkan COMPILE_TIMEOUT_MS di .env.local.\n\n${usefulLog(log)}` };
      }
      if (r.code !== 0) {
        return { ok: false, status: 422, error: "Kompilasi gagal.", log: usefulLog(log) || r.stderr.slice(-4000) };
      }
      if (!/Rerun to get|Rerun LaTeX|undefined references|Label\(s\) may have changed/i.test(log)) break;
    }

    const pdf = await readFile(path.join(dir, "main.pdf"));
    return { ok: true, pdf };
  } catch (e) {
    return {
      ok: false,
      status: 500,
      error: "Compile lokal gagal dijalankan.",
      log: e instanceof Error ? e.message : String(e),
    };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Compiler LaTeX sederhana, kompatibel dengan API "LaTeX-on-HTTP" (POST /builds/sync)
// yang dipakai LaTeX Studio. Tanpa dependensi npm; butuh TeX Live di mesin/container.
import http from "node:http";
import { execFile } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const PORT = Number(process.env.PORT) || 8080;
const TOKEN = process.env.COMPILER_TOKEN || ""; // kosong = tanpa autentikasi (jangan untuk publik)
const TIMEOUT_MS = Number(process.env.COMPILE_TIMEOUT_MS) || 120_000;
const MAX_PARALLEL = Number(process.env.MAX_PARALLEL) || 2;
const MAX_BODY = 40 * 1024 * 1024;
const ORIGIN = process.env.ALLOWED_ORIGIN || "*"; // isi dengan alamat web Vercel Anda
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Compile-Ticket",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Max-Age": "600",
  Vary: "Origin",
};
const ENGINES = new Set(["pdflatex", "xelatex", "lualatex"]);

let running = 0;

const send = (res, status, obj, headers = {}) => {
  const body = typeof obj === "string" || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": typeof obj === "string" || Buffer.isBuffer(obj) ? "application/pdf" : "application/json",
    ...cors,
    ...headers,
  });
  res.end(body);
};

/** Tiket dari aplikasi web: "<exp>.<hmac-sha256(TOKEN, 'ticket:'+exp)>", berlaku singkat. */
function ticketOk(t) {
  const [exp, sig] = String(t || "").split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  const want = createHmac("sha256", TOKEN).update(`ticket:${exp}`).digest("hex");
  const a = Buffer.from(sig), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function authorized(req) {
  if (!TOKEN) return true;
  if (ticketOk(req.headers["x-compile-ticket"])) return true;
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
  if (!m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("Body terlalu besar"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function safeRel(p) {
  if (typeof p !== "string" || !p || p.length > 200) return null;
  const n = path.posix.normalize(p.replace(/\\/g, "/"));
  if (n.startsWith("/") || n.startsWith("../") || n === ".." || n.includes("\0")) return null;
  return n;
}

function run(bin, args, cwd, timeout) {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024 }, (err) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, timedOut: !!err?.killed, missing: err?.code === "ENOENT" });
    });
  });
}

async function build(payload) {
  const engine = ENGINES.has(payload.compiler) ? payload.compiler : "pdflatex";
  const resources = Array.isArray(payload.resources) ? payload.resources : [];
  const main = resources.find((r) => r.main) || resources[0];
  const mainRel = main && safeRel(main.path);
  if (!main || !mainRel || typeof main.content !== "string") {
    return { status: 400, body: { error: "INVALID_REQUEST", message: "Butuh resources[] dengan path dan content." } };
  }
  const dir = await mkdtemp(path.join(tmpdir(), "texbuild-"));
  try {
    for (const r of resources) {
      const rel = safeRel(r.path);
      if (!rel) continue;
      const full = path.join(dir, rel);
      await mkdir(path.dirname(full), { recursive: true });
      if (typeof r.content === "string") await writeFile(full, r.content, "utf8");
      else if (typeof r.file === "string") await writeFile(full, Buffer.from(r.file, "base64"));
    }
    const base = mainRel.replace(/\.tex$/i, "");
    const deadline = Date.now() + TIMEOUT_MS;
    // Dokumen dengan daftar isi/referensi butuh >1 putaran. Putaran awal memakai
    // -draftmode (tanpa menulis PDF/gambar) supaya dokumen ribuan baris lebih cepat.
    const multi = /\\(tableofcontents|listoffigures|listoftables|ref|pageref|eqref|autoref|cref|nameref|cite|printindex|bibliography|printbibliography)\b/.test(main.content);
    const passes = multi ? 3 : 1;
    for (let pass = 1; pass <= passes; pass++) {
      const left = deadline - Date.now();
      if (left <= 0) return { status: 504, body: { error: "TIMEOUT", logs: "Melewati batas waktu." } };
      const draft = multi && pass === 1 && engine === "pdflatex";
      const args = ["-interaction=nonstopmode", "-halt-on-error", "-no-shell-escape", ...(draft ? ["-draftmode"] : []), mainRel];
      const r = await run(engine, args, dir, left);
      let log = "";
      try { log = await readFile(path.join(dir, base + ".log"), "utf8"); } catch {}
      if (r.missing) return { status: 500, body: { error: "ENGINE_MISSING", logs: `${engine} tidak terpasang.` } };
      if (r.timedOut) return { status: 504, body: { error: "TIMEOUT", logs: "Melewati batas waktu.\n" + log.slice(-3000) } };
      if (r.code !== 0) {
        const i = log.search(/^! /m);
        let out = i >= 0 ? log.slice(i, i + 6000) : log.slice(-6000);
        const s = out.indexOf("Here is how much of TeX's memory you used");
        if (s > 0) out = out.slice(0, s);
        return { status: 400, body: { error: "COMPILATION_ERROR", logs: out.trim() } };
      }
      if (draft) continue; // putaran draft belum menghasilkan PDF
      if (!/Rerun to get|Rerun LaTeX|undefined references|Label\(s\) may have changed/i.test(log)) break;
    }
    return { status: 200, body: await readFile(path.join(dir, base + ".pdf")) };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

http
  .createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
      if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
      if (req.method !== "POST" || !req.url?.startsWith("/builds/sync")) return send(res, 404, { error: "NOT_FOUND" });
      if (!authorized(req)) return send(res, 401, { error: "UNAUTHORIZED" });
      if (running >= MAX_PARALLEL) return send(res, 429, { error: "BUSY", message: "Server sibuk, coba lagi sebentar." }, { "Retry-After": "5" });

      let payload;
      try { payload = JSON.parse(await readBody(req)); } catch (e) {
        return send(res, e.status || 400, { error: "INVALID_JSON" });
      }
      running++;
      try {
        const r = await build(payload);
        send(res, r.status, r.body);
      } finally {
        running--;
      }
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: "INTERNAL", message: String(e?.message || e) });
    }
  })
  .listen(PORT, () => console.log(`compiler-server siap di port ${PORT} (maks ${MAX_PARALLEL} paralel)`));

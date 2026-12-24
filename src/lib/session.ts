import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http";

/**
 * Login satu pengguna: APP_PASSWORD. Setelah benar, server memberi cookie
 * bertanda tangan (HMAC) yang berlaku 30 hari. Tidak ada database sesi.
 */

export const COOKIE = "ls_session";
const MAX_AGE = 30 * 24 * 3600;

function secret(): string {
  return createHash("sha256")
    .update(
      [
        process.env.SESSION_SECRET || "",
        process.env.APP_PASSWORD || "",
        process.env.GOOGLE_PRIVATE_KEY || "",
      ].join("|")
    )
    .digest("hex");
}

const sign = (v: string) => createHmac("sha256", secret()).update(v).digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

/** Boleh tanpa password hanya saat development di komputer sendiri. */
export function authDisabled(): boolean {
  return !process.env.APP_PASSWORD && process.env.NODE_ENV !== "production";
}

export function checkPassword(pw: string): boolean {
  const real = process.env.APP_PASSWORD;
  if (!real) return authDisabled();
  return safeEqual(pw, real);
}

export function makeCookie(): string {
  const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE);
  const value = `${exp}.${sign(exp)}`;
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`;
}

export function clearCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function cookieOf(req: Request): string {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") || "");
  return m ? m[1] : "";
}

export function isAuthed(req: Request): boolean {
  if (authDisabled()) return true;
  if (!process.env.APP_PASSWORD) return false;
  const v = cookieOf(req);
  const [exp, sig] = v.split(".");
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, sign(exp));
}

export function requireAuth(req: Request): void {
  if (!process.env.APP_PASSWORD && !authDisabled()) {
    throw new HttpError(500, "APP_PASSWORD belum diisi di environment server.");
  }
  if (!isAuthed(req)) throw new HttpError(401, "Belum login.");
}

/* ---- Tiket sementara untuk compile langsung ke compiler sendiri ---- */
export function makeTicket(secretKey: string, ttlSec = 300): string {
  const exp = String(Math.floor(Date.now() / 1000) + ttlSec);
  return `${exp}.${createHmac("sha256", secretKey).update(`ticket:${exp}`).digest("hex")}`;
}

/* ---- Pembatas laju sederhana (di memori per instance) ---- */
const buckets = new Map<string, number[]>();
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  const limited = arr.length >= max;
  if (!limited) arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) buckets.clear();
  return limited;
}
export function clientKey(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
}

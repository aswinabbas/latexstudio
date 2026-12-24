/** Aturan nama & tipe file gambar (dipakai browser dan server). */

export const ASSET_EXTS: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
};

/** Batas ukuran biner per file (setelah dikecilkan di browser). */
export const MAX_ASSET_BYTES = 1_000_000;
export const MAX_ASSETS_PER_DOC = 60;

export function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name);
  return m ? m[1].toLowerCase() : "";
}

/**
 * Nama aman untuk LaTeX: tanpa spasi/karakter aneh, boleh berisi folder ("gambar/logo.png").
 * Mengembalikan null jika tidak valid.
 */
export function cleanAssetName(raw: string): string | null {
  let n = raw.trim().replace(/\\/g, "/").replace(/\s+/g, "_");
  n = n.replace(/[^A-Za-z0-9._\-/]/g, "");
  n = n.replace(/\/+/g, "/").replace(/^\/+/, "");
  if (!n || n.length > 100) return null;
  if (n.split("/").some((p) => p === "" || p === "." || p === ".." || p.startsWith("."))) return null;
  if (!ASSET_EXTS[extOf(n)]) return null;
  return n;
}

export function mimeOfName(name: string): string {
  return ASSET_EXTS[extOf(name)] || "application/octet-stream";
}

/** Nama file yang disebut di dokumen (dengan atau tanpa ekstensi). */
export function referencedAssets<T extends { name: string }>(source: string, assets: T[]): T[] {
  return assets.filter((a) => {
    if (source.includes(a.name)) return true;
    const noExt = a.name.replace(/\.[^.]+$/, "");
    const base = noExt.split("/").pop() || noExt;
    return base.length >= 2 && source.includes(base);
  });
}

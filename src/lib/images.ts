import { MAX_ASSET_BYTES, cleanAssetName, extOf } from "./assetNames";
import { bytesToBase64 } from "./api";

export type Prepared = { name: string; base64: string; note?: string };

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Gambar tidak bisa dibaca.")); };
    img.src = url;
  });
}

function toBlob(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob | null> {
  return new Promise((res) => c.toBlob(res, type, q));
}

/** Siapkan file untuk diunggah; gambar besar otomatis dikecilkan agar muat di sel Sheets. */
export async function prepareImage(file: File): Promise<Prepared> {
  const name = cleanAssetName(file.name);
  if (!name) throw new Error("Nama/tipe tidak didukung (pakai png, jpg, jpeg, atau pdf).");
  const ext = extOf(name);
  if (file.size === 0) throw new Error("File kosong.");

  if (file.size <= MAX_ASSET_BYTES) {
    return { name, base64: bytesToBase64(new Uint8Array(await file.arrayBuffer())) };
  }
  if (ext === "pdf") throw new Error(`PDF lebih dari ${(MAX_ASSET_BYTES / 1e6).toFixed(1)} MB.`);

  const img = await loadImage(file);
  const type = ext === "png" ? "image/png" : "image/jpeg";
  for (const maxSide of [2400, 1800, 1400, 1000, 700]) {
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const ctx = c.getContext("2d");
    if (!ctx) break;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    for (const q of type === "image/jpeg" ? [0.9, 0.8, 0.7] : [undefined]) {
      const b = await toBlob(c, type, q);
      if (b && b.size <= MAX_ASSET_BYTES) {
        return {
          name,
          base64: bytesToBase64(new Uint8Array(await b.arrayBuffer())),
          note: `dikecilkan ke ${c.width}×${c.height}px`,
        };
      }
    }
  }
  throw new Error("Tidak bisa dikecilkan sampai di bawah 1 MB. Kompres dulu gambarnya.");
}

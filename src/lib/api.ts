import type { FileFull, FileMeta } from "./sheetsStore";

export type { FileFull, FileMeta };
export type AssetMeta = { id: string; docId: string; name: string; mime: string; size: number; createdAt: string };

export class UnauthorizedError extends Error {
  constructor() {
    super("Sesi login berakhir.");
    this.name = "UnauthorizedError";
  }
}
export class ConflictError extends Error {
  constructor(public remoteUpdatedAt: string) {
    super("Dokumen ini diubah di perangkat atau tab lain.");
    this.name = "ConflictError";
  }
}

async function req<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method || "GET",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new Error("Tidak bisa menghubungi server. Periksa koneksi internet.");
  }
  if (res.status === 401) {
    window.dispatchEvent(new Event("ls-unauth"));
    throw new UnauthorizedError();
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* bukan JSON (mis. halaman error Vercel) */
  }
  if (res.status === 409 && data.conflict) throw new ConflictError(String(data.remoteUpdatedAt || ""));
  if (!res.ok) {
    throw new Error(
      (typeof data.error === "string" && data.error) ||
        (res.status === 504 || res.status === 502 ? "Server terlalu lama merespons." : `Error ${res.status}`)
    );
  }
  return data as T;
}

export const api = {
  listFiles: async () => (await req<{ files: FileMeta[] }>("/api/files")).files,
  createFile: async (title: string, content: string) =>
    (await req<{ file: FileFull }>("/api/files", { method: "POST", body: { title, content } })).file,
  getFile: async (id: string) => (await req<{ file: FileFull }>(`/api/files/${id}`)).file,
  updateFile: async (
    id: string,
    patch: { title?: string; content?: string },
    opts: { expectedUpdatedAt?: string; force?: boolean } = {}
  ) => (await req<{ meta: FileMeta }>(`/api/files/${id}`, { method: "PUT", body: { ...patch, ...opts } })).meta,
  deleteFile: (id: string) => req(`/api/files/${id}`, { method: "DELETE" }),

  listAssets: async (docId: string) => (await req<{ assets: AssetMeta[] }>(`/api/files/${docId}/assets`)).assets,
  putAsset: async (docId: string, name: string, data: string) =>
    (await req<{ asset: AssetMeta }>(`/api/files/${docId}/assets`, { method: "POST", body: { name, data } })).asset,
  renameAsset: async (id: string, name: string) =>
    (await req<{ asset: AssetMeta }>(`/api/assets/${id}`, { method: "PATCH", body: { name } })).asset,
  deleteAsset: (id: string) => req(`/api/assets/${id}`, { method: "DELETE" }),
  assetBase64: async (id: string): Promise<string> => {
    const res = await fetch(`/api/assets/${id}`, { cache: "force-cache" });
    if (res.status === 401) {
      window.dispatchEvent(new Event("ls-unauth"));
      throw new UnauthorizedError();
    }
    if (!res.ok) throw new Error(`Gagal mengambil gambar (${res.status}).`);
    return bytesToBase64(new Uint8Array(await res.arrayBuffer()));
  },

  config: () => req<{ maxLines: number; direct: boolean; local: boolean }>("/api/config"),
  ticket: () => req<{ url: string; ticket: string }>("/api/compile-ticket", { method: "POST", body: {} }),
};

export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

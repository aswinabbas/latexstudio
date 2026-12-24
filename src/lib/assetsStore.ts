import { makeRest, type TokenGetter } from "./sheetsRest";
import { MAX_ASSET_BYTES, MAX_ASSETS_PER_DOC, cleanAssetName, mimeOfName } from "./assetNames";
import { NotFoundError } from "./sheetsStore";

/**
 * Gambar disimpan sebagai base64 di tab "assets". Satu baris = satu gambar:
 *   A id | B doc_id | C name | D mime | E size(byte) | F created_at | G.. chunk_1..chunk_30
 * Satu sel maks 48.000 karakter -> 30 chunk = 1,44 juta karakter base64 (~1,08 MB biner).
 */

const SHEETS = (process.env.GOOGLE_SHEETS_BASE || "https://sheets.googleapis.com") + "/v4/spreadsheets"; // GOOGLE_SHEETS_BASE: hanya untuk pengujian
export const ASSET_TAB = "assets";
const CHUNK = 48000;
const MAX_CHUNKS = 30;
const META_COLS = 6;
const COLS = META_COLS + MAX_CHUNKS; // 36 -> kolom AJ

function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
const LAST = colLetter(COLS);
const HEADER = [
  "id",
  "doc_id",
  "name",
  "mime",
  "size",
  "created_at",
  ...Array.from({ length: MAX_CHUNKS }, (_, i) => `chunk_${i + 1}`),
];

export type AssetMeta = {
  id: string;
  docId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
};

export class AssetError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class AssetsStore {
  private rest;
  private gid: number | null = null;
  private readyP: Promise<void> | null = null;

  constructor(public readonly sheetId: string, getToken: TokenGetter) {
    this.rest = makeRest(getToken);
  }

  private range(a1: string) {
    return `${SHEETS}/${this.sheetId}/values/${encodeURIComponent(`'${ASSET_TAB}'!${a1}`)}`;
  }
  private async vals(a1: string): Promise<string[][]> {
    return (await this.rest.call<{ values?: string[][] }>(this.range(a1))).values || [];
  }

  ready(): Promise<void> {
    if (!this.readyP) {
      this.readyP = this.init().catch((e) => {
        this.readyP = null;
        throw e;
      });
    }
    return this.readyP;
  }

  private async init() {
    const meta = await this.rest.call<{
      sheets?: { properties?: { sheetId?: number; title?: string; gridProperties?: { columnCount?: number } } }[];
    }>(
      `${SHEETS}/${this.sheetId}?fields=${encodeURIComponent(
        "sheets.properties(sheetId,title,gridProperties(columnCount))"
      )}`
    );
    const tab = meta.sheets?.find((s) => s.properties?.title === ASSET_TAB);
    if (!tab) {
      const r = await this.rest.call<{ replies?: { addSheet?: { properties?: { sheetId?: number } } }[] }>(
        `${SHEETS}/${this.sheetId}:batchUpdate`,
        {
          method: "POST",
          body: {
            requests: [
              { addSheet: { properties: { title: ASSET_TAB, gridProperties: { columnCount: COLS, rowCount: 200 } } } },
            ],
          },
        }
      );
      this.gid = r.replies?.[0]?.addSheet?.properties?.sheetId ?? null;
    } else {
      this.gid = tab.properties?.sheetId ?? null;
      if ((tab.properties?.gridProperties?.columnCount ?? 0) < COLS) {
        await this.rest.call(`${SHEETS}/${this.sheetId}:batchUpdate`, {
          method: "POST",
          body: {
            requests: [
              {
                updateSheetProperties: {
                  properties: { sheetId: this.gid, gridProperties: { columnCount: COLS } },
                  fields: "gridProperties.columnCount",
                },
              },
            ],
          },
        });
      }
    }
    const a1 = await this.vals("A1:A1");
    if (!a1[0]?.[0]) {
      await this.rest.call(`${this.range(`A1:${LAST}1`)}?valueInputOption=RAW`, {
        method: "PUT",
        body: { values: [HEADER] },
      });
    }
  }

  private toMeta(r: string[]): AssetMeta {
    return {
      id: r[0],
      docId: r[1] || "",
      name: r[2] || "",
      mime: r[3] || "",
      size: Number(r[4]) || 0,
      createdAt: r[5] || "",
    };
  }

  async list(docId: string): Promise<AssetMeta[]> {
    await this.ready();
    const rows = await this.vals(`A2:F`);
    return rows
      .filter((r) => r[0] && r[1] === docId)
      .map((r) => this.toMeta(r))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async findRow(id: string): Promise<{ row: number; meta: AssetMeta }> {
    const rows = await this.vals("A2:F");
    const i = rows.findIndex((r) => r[0] === id);
    if (i === -1) throw new NotFoundError();
    return { row: i + 2, meta: this.toMeta(rows[i]) };
  }

  /** Simpan gambar. Nama yang sama di dokumen yang sama ditimpa. */
  async put(docId: string, rawName: string, base64: string): Promise<AssetMeta> {
    await this.ready();
    const name = cleanAssetName(rawName);
    if (!name) throw new AssetError(400, "Nama file tidak valid. Pakai huruf, angka, titik, - atau _ dan ekstensi png/jpg/jpeg/pdf.");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new AssetError(400, "Data gambar tidak valid.");
    const size = Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
    if (size > MAX_ASSET_BYTES) {
      throw new AssetError(413, `Gambar terlalu besar (${(size / 1e6).toFixed(2)} MB; maks ${(MAX_ASSET_BYTES / 1e6).toFixed(1)} MB).`);
    }
    const chunks: string[] = [];
    for (let i = 0; i < base64.length; i += CHUNK) chunks.push(base64.slice(i, i + CHUNK));
    if (chunks.length > MAX_CHUNKS) throw new AssetError(413, "Gambar terlalu besar.");

    const rows = await this.vals("A2:C");
    const existing = rows.findIndex((r) => r[1] === docId && r[2] === name);
    const count = rows.filter((r) => r[1] === docId).length;
    if (existing === -1 && count >= MAX_ASSETS_PER_DOC) {
      throw new AssetError(400, `Maks ${MAX_ASSETS_PER_DOC} gambar per dokumen.`);
    }
    const meta: AssetMeta = {
      id: existing === -1 ? crypto.randomUUID() : rows[existing][0],
      docId,
      name,
      mime: mimeOfName(name),
      size,
      createdAt: new Date().toISOString(),
    };
    const row = [meta.id, docId, name, meta.mime, String(size), meta.createdAt, ...chunks];
    while (row.length < COLS) row.push("");
    if (existing === -1) {
      await this.rest.call(`${this.range("A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: "POST",
        body: { values: [row] },
      });
    } else {
      const r = existing + 2;
      await this.rest.call(`${this.range(`A${r}:${LAST}${r}`)}?valueInputOption=RAW`, {
        method: "PUT",
        body: { values: [row] },
      });
    }
    return meta;
  }

  async getData(id: string): Promise<{ meta: AssetMeta; base64: string }> {
    await this.ready();
    const { row, meta } = await this.findRow(id);
    const r = (await this.vals(`A${row}:${LAST}${row}`))[0] || [];
    return { meta, base64: r.slice(META_COLS).join("") };
  }

  async rename(id: string, rawName: string): Promise<AssetMeta> {
    await this.ready();
    const name = cleanAssetName(rawName);
    if (!name) throw new AssetError(400, "Nama file tidak valid.");
    const { row, meta } = await this.findRow(id);
    if (mimeOfName(name) !== meta.mime) throw new AssetError(400, "Ekstensi baru harus bertipe sama.");
    const all = await this.vals("A2:C");
    if (all.some((r) => r[0] !== id && r[1] === meta.docId && r[2] === name)) {
      throw new AssetError(409, "Sudah ada file dengan nama itu.");
    }
    await this.rest.call(`${this.range(`C${row}`)}?valueInputOption=RAW`, {
      method: "PUT",
      body: { values: [[name]] },
    });
    return { ...meta, name };
  }

  private async deleteRows(rows: number[]) {
    if (!rows.length) return;
    if (this.gid == null) throw new AssetError(500, "Tab assets tidak ditemukan.");
    const requests = [...rows]
      .sort((a, b) => b - a) // dari bawah agar nomor baris tidak bergeser
      .map((r) => ({
        deleteDimension: { range: { sheetId: this.gid, dimension: "ROWS", startIndex: r - 1, endIndex: r } },
      }));
    await this.rest.call(`${SHEETS}/${this.sheetId}:batchUpdate`, { method: "POST", body: { requests } });
  }

  async remove(id: string): Promise<void> {
    await this.ready();
    const { row } = await this.findRow(id);
    await this.deleteRows([row]);
  }

  async removeByDoc(docId: string): Promise<void> {
    await this.ready();
    const rows = await this.vals("A2:B");
    const hit: number[] = [];
    rows.forEach((r, i) => {
      if (r[1] === docId) hit.push(i + 2);
    });
    await this.deleteRows(hit);
  }
}

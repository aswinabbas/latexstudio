import { ApiError, makeRest, type TokenGetter } from "./sheetsRest";

/**
 * Penyimpanan dokumen di Google Sheets (diakses dari server memakai service account).
 *
 * Tab "files", satu baris = satu dokumen:
 *   A: id | B: title | C: created_at | D: updated_at | E..Z: potongan isi (22 chunk)
 * Satu sel Sheets maks 50.000 karakter, jadi isi dipecah per 48.000 karakter
 * (maks 22 x 48.000 = 1.056.000 karakter per dokumen).
 */

export const DEFAULT_TAB = "files";
export const CHUNK_SIZE = 48000;
export const MAX_CHUNKS = 22;
export const MAX_DOC_CHARS = CHUNK_SIZE * MAX_CHUNKS;
const COLS = 4 + MAX_CHUNKS; // A..Z
const LAST_COL = "Z";
const HEADER = [
  "id",
  "title",
  "created_at",
  "updated_at",
  ...Array.from({ length: MAX_CHUNKS }, (_, i) => `chunk_${i + 1}`),
];
const SHEETS = (process.env.GOOGLE_SHEETS_BASE || "https://sheets.googleapis.com") + "/v4/spreadsheets"; // GOOGLE_SHEETS_BASE: hanya untuk pengujian

export type FileMeta = { id: string; title: string; createdAt: string; updatedAt: string };
export type FileFull = FileMeta & { content: string };

export class ConflictError extends Error {
  constructor(public remoteUpdatedAt: string) {
    super("Dokumen ini diubah di perangkat atau tab lain.");
    this.name = "ConflictError";
  }
}
export class NotFoundError extends Error {
  constructor() {
    super("File tidak ditemukan.");
    this.name = "NotFoundError";
  }
}
export class TooLargeError extends Error {
  constructor() {
    super(
      `Dokumen terlalu besar (maks ${MAX_DOC_CHARS.toLocaleString("id-ID")} karakter).`
    );
    this.name = "TooLargeError";
  }
}

function splitChunks(text: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + CHUNK_SIZE, text.length);
    if (end < text.length) {
      const c = text.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end -= 1; // jangan memotong surrogate pair
    }
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}

function buildRow(f: FileFull): string[] {
  const chunks = splitChunks(f.content);
  if (chunks.length > MAX_CHUNKS) throw new TooLargeError();
  const row = [f.id, f.title, f.createdAt, f.updatedAt, ...chunks];
  while (row.length < COLS) row.push(""); // kosongkan sisa chunk lama
  return row;
}

export class SheetsStore {
  private rest;
  private rowCache = new Map<string, number>();
  private gid: number | null = null;
  private readyP: Promise<void> | null = null;

  constructor(
    public readonly sheetId: string,
    getToken: TokenGetter,
    public readonly tab: string = DEFAULT_TAB
  ) {
    this.rest = makeRest(getToken);
  }

  private values(a1: string) {
    return `${SHEETS}/${this.sheetId}/values/${encodeURIComponent(`'${this.tab}'!${a1}`)}`;
  }

  private async getValues(a1: string): Promise<string[][]> {
    const d = await this.rest.call<{ values?: string[][] }>(this.values(a1));
    return d.values || [];
  }

  /** Pastikan tab "files" ada, lebarnya cukup, dan headernya terisi. */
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
      sheets?: {
        properties?: { sheetId?: number; title?: string; gridProperties?: { columnCount?: number } };
      }[];
    }>(
      `${SHEETS}/${this.sheetId}?fields=${encodeURIComponent(
        "sheets.properties(sheetId,title,gridProperties(columnCount))"
      )}`
    );
    const tab = meta.sheets?.find((s) => s.properties?.title === this.tab);
    if (!tab) {
      const r = await this.rest.call<{
        replies?: { addSheet?: { properties?: { sheetId?: number } } }[];
      }>(`${SHEETS}/${this.sheetId}:batchUpdate`, {
        method: "POST",
        body: {
          requests: [
            {
              addSheet: {
                properties: { title: this.tab, gridProperties: { columnCount: COLS, rowCount: 1000 } },
              },
            },
          ],
        },
      });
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
    const a1 = await this.getValues("A1:A1");
    if (!a1[0]?.[0]) {
      await this.rest.call(`${this.values(`A1:${LAST_COL}1`)}?valueInputOption=RAW`, {
        method: "PUT",
        body: { values: [HEADER] },
      });
    }
  }

  async list(): Promise<FileMeta[]> {
    await this.ready();
    const rows = await this.getValues("A2:D");
    return rows
      .filter((r) => r[0])
      .map((r) => ({
        id: r[0],
        title: r[1] || "Tanpa judul",
        createdAt: r[2] || "",
        updatedAt: r[3] || "",
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Nomor baris (1-based) untuk id, diverifikasi agar tidak salah baris bila baris bergeser. */
  private async locate(id: string): Promise<{ row: number; meta: string[] }> {
    const cached = this.rowCache.get(id);
    if (cached) {
      const m = (await this.getValues(`A${cached}:D${cached}`))[0];
      if (m && m[0] === id) return { row: cached, meta: m };
      this.rowCache.delete(id);
    }
    const ids = await this.getValues("A2:A");
    const idx = ids.findIndex((r) => r[0] === id);
    if (idx === -1) throw new NotFoundError();
    const row = idx + 2;
    this.rowCache.set(id, row);
    const meta = (await this.getValues(`A${row}:D${row}`))[0] || [id];
    return { row, meta };
  }

  async get(id: string): Promise<FileFull> {
    await this.ready();
    const { row } = await this.locate(id);
    const r = (await this.getValues(`A${row}:${LAST_COL}${row}`))[0] || [];
    return {
      id: r[0],
      title: r[1] || "Tanpa judul",
      createdAt: r[2] || "",
      updatedAt: r[3] || "",
      content: r.slice(4).join(""),
    };
  }

  async create(title: string, content: string): Promise<FileFull> {
    await this.ready();
    const now = new Date().toISOString();
    const file: FileFull = {
      id: crypto.randomUUID(),
      title: title.trim() || "Tanpa judul",
      createdAt: now,
      updatedAt: now,
      content,
    };
    const res = await this.rest.call<{ updates?: { updatedRange?: string } }>(
      `${this.values("A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: "POST", body: { values: [buildRow(file)] } }
    );
    const m = /!A(\d+):/.exec(res.updates?.updatedRange || "");
    if (m) this.rowCache.set(file.id, Number(m[1]));
    return file;
  }

  /**
   * Simpan perubahan. Jika expectedUpdatedAt diberikan dan isi di sheet sudah
   * berubah sejak itu (perangkat/tab lain), lempar ConflictError kecuali force.
   */
  async update(
    id: string,
    patch: { title?: string; content?: string },
    opts: { expectedUpdatedAt?: string; force?: boolean } = {}
  ): Promise<FileMeta> {
    await this.ready();
    const { row, meta } = await this.locate(id);
    if (!opts.force && opts.expectedUpdatedAt && meta[3] && meta[3] !== opts.expectedUpdatedAt) {
      throw new ConflictError(meta[3]);
    }
    const content = patch.content ?? (await this.get(id)).content;
    const next: FileFull = {
      id,
      title: patch.title?.trim() || meta[1] || "Tanpa judul",
      createdAt: meta[2] || "",
      updatedAt: new Date().toISOString(),
      content,
    };
    const body = { values: [buildRow(next)] };
    await this.rest.call(`${this.values(`A${row}:${LAST_COL}${row}`)}?valueInputOption=RAW`, {
      method: "PUT",
      body,
    });
    return { id, title: next.title, createdAt: next.createdAt, updatedAt: next.updatedAt };
  }

  async remove(id: string): Promise<void> {
    await this.ready();
    const { row } = await this.locate(id);
    if (this.gid == null) throw new ApiError(500, `Tab "${this.tab}" tidak ditemukan.`);
    await this.rest.call(`${SHEETS}/${this.sheetId}:batchUpdate`, {
      method: "POST",
      body: {
        requests: [
          {
            deleteDimension: {
              range: { sheetId: this.gid, dimension: "ROWS", startIndex: row - 1, endIndex: row },
            },
          },
        ],
      },
    });
    this.rowCache.clear(); // baris di bawahnya bergeser
  }
}

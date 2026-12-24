export const MAX_DOC_CHARS = 48000 * 22; // sama dengan sheetsStore

export const MAX_FILE_BYTES = 4 * 1024 * 1024;

export type Decoded = { text: string; note?: string };

/** Baca isi file .tex: UTF-8 bila valid, jika tidak coba Windows-1252 (file lama/Latin-1). */
export function decodeTex(buf: ArrayBuffer): Decoded {
  let text: string;
  let note: string | undefined;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("windows-1252").decode(buf);
    note = "dibaca sebagai Windows-1252 (bukan UTF-8)";
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // buang BOM
  const before = text.length;
  text = text.replace(/\r\n?/g, "\n"); // samakan akhir baris, hemat karakter
  if (text.length !== before) note = [note, "akhir baris disamakan ke LF"].filter(Boolean).join("; ");
  return { text, note };
}

export function titleFromName(name: string): string {
  return name.replace(/\.tex$/i, "").replace(/[_]+/g, " ").trim() || "Dokumen impor";
}

/** Pesan error jika file tidak layak diimpor, atau null jika boleh. */
export function validateFile(file: { name: string; size: number }): string | null {
  if (!/\.tex$/i.test(file.name)) return "Bukan file .tex";
  if (file.size === 0) return "File kosong";
  if (file.size > MAX_FILE_BYTES) return "File lebih dari 4 MB";
  return null;
}

export function validateText(text: string): string | null {
  if (!text.trim()) return "File kosong";
  if (text.includes("\u0000")) return "Isinya biner, bukan teks LaTeX";
  if (text.length > MAX_DOC_CHARS) {
    return `Terlalu besar (${text.length.toLocaleString("id-ID")} karakter; maks ${MAX_DOC_CHARS.toLocaleString("id-ID")})`;
  }
  return null;
}

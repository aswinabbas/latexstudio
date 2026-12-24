import { JWT } from "google-auth-library";
import { HttpError } from "./http";
import { AssetsStore } from "./assetsStore";
import { DEFAULT_TAB, SheetsStore } from "./sheetsStore";

/** Akses Google Sheets dari server memakai service account. */

let jwt: JWT | null = null;
function client(): JWT {
  if (jwt) return jwt;
  const email = process.env.GOOGLE_CLIENT_EMAIL;
  const key = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n").replace(/^["']|["']$/g, "");
  if (!email || !key) {
    throw new HttpError(500, "GOOGLE_CLIENT_EMAIL / GOOGLE_PRIVATE_KEY belum diisi di environment server.");
  }
  jwt = new JWT({ email, key, scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
  return jwt;
}

async function getToken(): Promise<string> {
  if (process.env.GOOGLE_STATIC_TOKEN) return process.env.GOOGLE_STATIC_TOKEN; // hanya untuk pengujian
  try {
    const { token } = await client().getAccessToken();
    if (!token) throw new Error("token kosong");
    return token;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(500, `Gagal login service account: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function sheetId(): string {
  const id = (process.env.SHEET_ID || "").trim();
  if (!id) throw new HttpError(500, "SHEET_ID belum diisi di environment server.");
  return id;
}

let docs: SheetsStore | null = null;
let assets: AssetsStore | null = null;

export function docStore(): SheetsStore {
  const id = sheetId();
  if (!docs || docs.sheetId !== id) {
    docs = new SheetsStore(id, getToken, (process.env.SHEET_TAB || DEFAULT_TAB).trim());
  }
  return docs;
}

export function assetStore(): AssetsStore {
  const id = sheetId();
  if (!assets || assets.sheetId !== id) assets = new AssetsStore(id, getToken);
  return assets;
}

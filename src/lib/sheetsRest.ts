/**
 * Klien REST tipis untuk Google Sheets/Drive. Dipakai di browser (token milik
 * pengguna) dan di server (token service account untuk log admin).
 */

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** Token Google habis atau ditolak (401). UI akan meminta pengguna menyambung ulang. */
export class AuthExpiredError extends Error {
  constructor() {
    super("Sesi Google berakhir. Sambungkan ulang.");
    this.name = "AuthExpiredError";
  }
}

export type TokenGetter = () => Promise<string>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function makeRest(getToken: TokenGetter) {
  async function call<T = unknown>(
    url: string,
    init: { method?: string; body?: unknown } = {}
  ): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      const token = await getToken();
      const res = await fetch(url, {
        method: init.method || "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        cache: "no-store",
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 401) throw new AuthExpiredError();

      let msg = `Google API error (${res.status})`;
      try {
        const j = await res.json();
        if (j?.error?.message) msg = j.error.message;
      } catch {
        /* abaikan */
      }
      lastErr = new ApiError(res.status, msg);
      // Kuota per menit habis / server sibuk: coba lagi dengan jeda
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      throw lastErr;
    }
    throw lastErr;
  }
  return { call };
}

"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

type Ctx = { logout: () => Promise<void> };
const AppCtx = createContext<Ctx>({ logout: async () => {} });
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<"loading" | "in" | "out">("loading");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/me", { cache: "no-store" })
      .then((r) => setState(r.ok ? "in" : "out"))
      .catch(() => setState("out"));
    const h = () => setState("out");
    window.addEventListener("ls-unauth", h);
    return () => window.removeEventListener("ls-unauth", h);
  }, []);

  const login = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      if (r.ok) {
        setPw("");
        setState("in");
      } else {
        const d = await r.json().catch(() => ({}));
        setErr(d.error || `Gagal masuk (${r.status})`);
      }
    } catch {
      setErr("Tidak bisa menghubungi server.");
    } finally {
      setBusy(false);
    }
  }, [pw]);

  const logout = useCallback(async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    setState("out");
  }, []);

  if (state === "loading") {
    return <div className="auth-wrap"><p className="sub">Memuat…</p></div>;
  }
  if (state === "out") {
    return (
      <div className="auth-wrap">
        <form className="card" onSubmit={(e) => { e.preventDefault(); login(); }}>
          <h1>LaTeX Studio</h1>
          <p className="sub">Masukkan password untuk melanjutkan.</p>
          {err && <div className="error">{err}</div>}
          <input
            type="password"
            autoFocus
            placeholder="Password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            style={{ width: "100%", padding: "9px 10px", marginBottom: 12, font: "inherit", border: "1px solid var(--border)", borderRadius: 6 }}
          />
          <button className="primary big" disabled={busy || !pw}>{busy ? "Masuk…" : "Masuk"}</button>
        </form>
      </div>
    );
  }
  return <AppCtx.Provider value={{ logout }}>{children}</AppCtx.Provider>;
}

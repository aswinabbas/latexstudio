"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "./providers";
import { api, type FileMeta } from "@/lib/api";
import { decodeTex, titleFromName, validateFile, validateText } from "@/lib/importTex";
import { TEMPLATE } from "@/lib/template";

type ImportResult = { name: string; ok: boolean; message: string };

function fmt(iso: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

export default function Home() {
  const router = useRouter();
  const { logout } = useApp();
  const [files, setFiles] = useState<FileMeta[] | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<ImportResult[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setError("");
      setFiles(await api.listFiles());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat daftar file.");
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function create() {
    setCreating(true);
    try {
      const f = await api.createFile(title || "Dokumen baru", TEMPLATE);
      router.push(`/editor/${f.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal membuat file.");
      setCreating(false);
    }
  }

  async function remove(f: FileMeta) {
    if (!window.confirm(`Hapus "${f.title}"? Tindakan ini tidak bisa dibatalkan.`)) return;
    try {
      await api.deleteFile(f.id);
      setFiles((cur) => (cur || []).filter((x) => x.id !== f.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menghapus.");
    }
  }

  async function importFiles(list: File[]) {
    if (list.length === 0) return;
    setImporting(true);
    setResults([]);
    setError("");
    const out: ImportResult[] = [];
    let openId = "";
    for (const f of list) {
      const bad = validateFile(f);
      if (bad) {
        out.push({ name: f.name, ok: false, message: bad });
        continue;
      }
      try {
        const { text, note } = decodeTex(await f.arrayBuffer());
        const bad2 = validateText(text);
        if (bad2) {
          out.push({ name: f.name, ok: false, message: bad2 });
          continue;
        }
        const doc = await api.createFile(titleFromName(f.name), text);
        openId = doc.id;
        const lines = text.split("\n").length.toLocaleString("id-ID");
        out.push({ name: f.name, ok: true, message: `${lines} baris${note ? ` (${note})` : ""}` });
      } catch (e) {
        out.push({ name: f.name, ok: false, message: e instanceof Error ? e.message : "Gagal" });
      }
    }
    setResults(out);
    setImporting(false);
    if (fileInput.current) fileInput.current.value = "";
    // Satu file berhasil diimpor: langsung buka di editor
    if (list.length === 1 && out[0]?.ok && openId) {
      router.push(`/editor/${openId}`);
      return;
    }
    await load();
  }

  return (
    <main className="home">
      <div className="userbar"><span className="spacer" /><button onClick={logout}>Keluar</button></div>
      <h1>LaTeX Studio</h1>
      <p className="sub">Tulis LaTeX, lihat hasil PDF langsung. Dokumen tersimpan di Google Sheets.</p>

      {error && <div className="error">{error}</div>}

      <form
        className="create"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <input
          type="text"
          placeholder="Judul dokumen baru"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="primary" disabled={creating}>
          {creating ? "Membuat…" : "+ Dokumen baru"}
        </button>
        <button
          type="button"
          disabled={importing}
          onClick={() => fileInput.current?.click()}
          title="Impor satu atau beberapa file .tex dari komputer Anda"
        >
          {importing ? "Mengimpor…" : "Impor .tex"}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".tex,text/x-tex,text/plain"
          multiple
          hidden
          data-testid="tex-input"
          onChange={(e) => importFiles(Array.from(e.target.files || []))}
        />
      </form>

      {results.length > 0 && (
        <ul className="results">
          {results.map((r, i) => (
            <li key={i} className={r.ok ? "ok" : "bad"}>
              <strong>{r.ok ? "✓" : "✗"} {r.name}</strong>: {r.message}
            </li>
          ))}
        </ul>
      )}

      <div
        className={`list ${dragOver ? "dragover" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          importFiles(Array.from(e.dataTransfer.files));
        }}
      >
        {files === null && <div className="empty">Memuat…</div>}
        {files?.length === 0 && !error && (
          <div className="empty">
            Belum ada dokumen. Buat yang baru, atau seret file .tex ke sini untuk mengimpor.
          </div>
        )}
        {files?.map((f) => (
          <div className="row" key={f.id}>
            <Link className="name" href={`/editor/${f.id}`}>
              {f.title}
            </Link>
            <span className="date">{fmt(f.updatedAt)}</span>
            <button className="danger" onClick={() => remove(f)}>
              Hapus
            </button>
          </div>
        ))}
      </div>
    </main>
  );
}

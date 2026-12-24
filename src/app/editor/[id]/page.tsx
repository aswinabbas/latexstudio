"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { EditorView, keymap } from "@codemirror/view";
import { Prec } from "@codemirror/state";
import Sidebar, { type Tab } from "@/components/Sidebar";
import { api, ConflictError, UnauthorizedError, type AssetMeta } from "@/lib/api";
import { compileDoc, warmUp, type CompileCfg } from "@/lib/compileClient";
import { prepareImage } from "@/lib/images";

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

const STATUS_TEXT: Record<SaveState, string> = {
  saved: "Tersimpan ✓",
  dirty: "Belum disimpan…",
  saving: "Menyimpan…",
  error: "Gagal menyimpan",
  conflict: "Konflik versi",
};

const SAVE_DELAY = 1500;
const SAVE_DELAY_BIG = 5000;
const AUTO_COMPILE_DELAY = 3000;
const DRAFT_DELAY = 800;

export default function EditorPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [title, setTitle] = useState("");
  // Isi dokumen hanya nilai awal editor; teks terbaru ada di contentRef sehingga
  // mengetik tidak merender ulang seluruh halaman.
  const [initialContent, setInitialContent] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveMsg, setSaveMsg] = useState("");

  const [compiler, setCompiler] = useState("pdflatex");
  const [auto, setAuto] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [via, setVia] = useState("");
  const [log, setLog] = useState("");
  const [logBad, setLogBad] = useState(false);
  const [logOpen, setLogOpen] = useState(false);

  const [tab, setTab] = useState<Tab | null>("files");
  const [assets, setAssets] = useState<AssetMeta[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [assetMsg, setAssetMsg] = useState("");
  const [docVersion, setDocVersion] = useState(0);
  const [cursorLine, setCursorLine] = useState(1);
  const viewRef = useRef<EditorView | null>(null);
  const cfgRef = useRef<CompileCfg>({ maxLines: 3000, direct: false, local: false });
  const assetsRef = useRef<AssetMeta[]>([]);
  const verTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const curTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [split, setSplit] = useState(50);
  const [dragging, setDragging] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);

  const titleRef = useRef("");
  const contentRef = useRef("");
  const versionRef = useRef(""); // updated_at terakhir yang kita lihat di sheet
  const compilerRef = useRef("pdflatex");
  const autoRef = useRef(false);
  const savedRef = useRef({ title: "", content: "" });
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const compilingRef = useRef(false);
  const loadedRef = useRef(false);
  const pdfUrlRef = useRef("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const compileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  compilerRef.current = compiler;
  autoRef.current = auto;

  const draftKey = id ? `ls-draft:${id}` : "";

  /* ---------------- Cadangan lokal (jaring pengaman) ---------------- */
  const writeDraft = useCallback(() => {
    if (!draftKey) return;
    try {
      const dirty =
        titleRef.current !== savedRef.current.title ||
        contentRef.current !== savedRef.current.content;
      if (!dirty) {
        localStorage.removeItem(draftKey);
        return;
      }
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          title: titleRef.current,
          content: contentRef.current,
          base: versionRef.current,
          ts: Date.now(),
        })
      );
    } catch {
      /* kuota penuh atau penyimpanan dimatikan */
    }
  }, [draftKey]);

  const clearDraft = useCallback(() => {
    try {
      if (draftKey) localStorage.removeItem(draftKey);
    } catch {
      /* abaikan */
    }
  }, [draftKey]);

  /* ---------------- Simpan ---------------- */
  const save = useCallback(
    async (force = false) => {
      if (!id) return;
      if (savingRef.current) return;
      if (conflictRef.current && !force) return;
      const snap = { title: titleRef.current, content: contentRef.current };
      if (
        !force &&
        snap.title === savedRef.current.title &&
        snap.content === savedRef.current.content
      ) {
        setSaveState("saved");
        return;
      }
      savingRef.current = true;
      setSaveState("saving");
      let again = false;
      try {
        const meta = await api.updateFile(id, snap, {
          expectedUpdatedAt: versionRef.current,
          force,
        });
        versionRef.current = meta.updatedAt;
        savedRef.current = snap;
        conflictRef.current = false;
        setSaveMsg("");
        again = titleRef.current !== snap.title || contentRef.current !== snap.content;
        setSaveState(again ? "dirty" : "saved");
        if (again) writeDraft();
        else clearDraft();
      } catch (e) {
        writeDraft();
        if (e instanceof ConflictError) {
          conflictRef.current = true;
          setSaveState("conflict");
          setSaveMsg(e.message);
        } else if (e instanceof UnauthorizedError) {
          setSaveState("error");
          setSaveMsg("Sesi login berakhir.");
        } else {
          setSaveState("error");
          setSaveMsg(e instanceof Error ? e.message : "Gagal menyimpan");
        }
      } finally {
        savingRef.current = false;
        if (again) scheduleSaveRef.current();
      }
    },
    [id, writeDraft, clearDraft]
  );

  const saveRef = useRef(save);
  saveRef.current = save;

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    // Dokumen besar = payload besar; jeda lebih lama agar tidak membanjiri API Sheets
    const delay = contentRef.current.length > 200_000 ? SAVE_DELAY_BIG : SAVE_DELAY;
    saveTimer.current = setTimeout(() => saveRef.current(), delay);
  }, []);
  const scheduleSaveRef = useRef(scheduleSave);
  scheduleSaveRef.current = scheduleSave;

  const markDirty = useCallback(() => {
    setSaveState((s) => (s === "saving" || s === "conflict" ? s : "dirty"));
    scheduleSave();
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(writeDraft, DRAFT_DELAY);
  }, [scheduleSave, writeDraft]);
  const markDirtyRef = useRef(markDirty);
  markDirtyRef.current = markDirty;

  /* ---------------- Compile ---------------- */
  const compile = useCallback(async () => {
    if (compilingRef.current) return;
    compilingRef.current = true;
    setCompiling(true);
    try {
      const cfg = cfgRef.current;
      const r = await compileDoc(contentRef.current, compilerRef.current, assetsRef.current, cfg);
      if (r.ok) {
        const url = URL.createObjectURL(r.blob);
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = url;
        setPdfUrl(url);
        setVia(r.via);
        setLog("");
        setLogBad(false);
        setLogOpen(false);
      } else {
        setLog([r.error, r.log].filter(Boolean).join("\n\n"));
        setLogBad(true);
        setLogOpen(true);
      }
    } catch (e) {
      setLog(e instanceof UnauthorizedError ? "Sesi login berakhir." : e instanceof Error ? e.message : "Gagal menghubungi server.");
      setLogBad(true);
      setLogOpen(true);
    } finally {
      compilingRef.current = false;
      setCompiling(false);
    }
  }, []);

  const compileRef = useRef(compile);
  compileRef.current = compile;

  const scheduleCompile = useCallback(() => {
    if (!autoRef.current) return;
    if (compileTimer.current) clearTimeout(compileTimer.current);
    compileTimer.current = setTimeout(() => compileRef.current(), AUTO_COMPILE_DELAY);
  }, []);

  useEffect(() => {
    if (auto && !loading) scheduleCompile();
  }, [auto, compiler, loading, scheduleCompile]);

  /* ---------------- Muat file ---------------- */
  useEffect(() => {
    // Saat berpindah halaman useParams() bisa sesaat kosong; jangan memuat id kosong.
    if (!id) return;
    let cancelled = false;
    loadedRef.current = false;
    conflictRef.current = false;
    setLoading(true);
    setLoadError("");
    (async () => {
      try {
        const [f, cfg, al] = await Promise.all([
          api.getFile(id),
          api.config().catch(() => ({ maxLines: 3000, direct: false, local: false })),
          api.listAssets(id).catch(() => [] as AssetMeta[]),
        ]);
        if (cancelled) return;
        cfgRef.current = cfg;
        warmUp(cfg);
        assetsRef.current = al;
        setAssets(al);
        setAssetsLoading(false);
        versionRef.current = f.updatedAt;
        let t = f.title;
        let c = f.content;
        let restored = false;
        try {
          const raw = draftKey ? localStorage.getItem(draftKey) : null;
          if (raw) {
            const d = JSON.parse(raw);
            const differs = d.content !== f.content || d.title !== f.title;
            if (d.base === f.updatedAt && differs) {
              const when = new Date(d.ts).toLocaleString("id-ID");
              if (window.confirm(`Ditemukan perubahan yang belum tersimpan dari ${when}. Pulihkan?`)) {
                t = d.title;
                c = d.content;
                restored = true;
              } else {
                localStorage.removeItem(draftKey);
              }
            } else {
              localStorage.removeItem(draftKey);
            }
          }
        } catch {
          /* draft rusak: abaikan */
        }
        savedRef.current = { title: f.title, content: f.content };
        titleRef.current = t;
        contentRef.current = c;
        setTitle(t);
        setInitialContent(c);
        loadedRef.current = true;
        setLoading(false);
        if (restored) markDirtyRef.current();
        compileRef.current(); // render PDF pertama
      } catch (e) {
        if (cancelled) return;
        setLoadError(e instanceof Error ? e.message : "Gagal memuat file.");
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      const dirty =
        loadedRef.current &&
        (titleRef.current !== savedRef.current.title ||
          contentRef.current !== savedRef.current.content);
      if (dirty) {
        // Pindah halaman sebelum auto-save sempat jalan: simpan cadangan lokal
        // dan kirim perubahan sekarang supaya ketikan terakhir tidak hilang.
        writeDraft();
        if (!conflictRef.current) {
          api
            .updateFile(
              id,
              { title: titleRef.current, content: contentRef.current },
              { expectedUpdatedAt: versionRef.current }
            )
            .catch(() => {});
        }
      }
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (compileTimer.current) clearTimeout(compileTimer.current);
      if (verTimer.current) clearTimeout(verTimer.current);
      if (curTimer.current) clearTimeout(curTimer.current);
      if (draftTimer.current) clearTimeout(draftTimer.current);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, [id, draftKey, writeDraft]);

  /* ---------------- Peringatan sebelum menutup tab ---------------- */
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (
        titleRef.current !== savedRef.current.title ||
        contentRef.current !== savedRef.current.content
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  /* ---------------- Divider yang bisa digeser ---------------- */
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const box = splitRef.current?.getBoundingClientRect();
      if (!box) return;
      const pct = ((e.clientX - box.left) / box.width) * 100;
      setSplit(Math.min(80, Math.max(20, pct)));
    };
    const up = () => setDragging(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [dragging]);

  /* ---------------- CodeMirror ---------------- */
  const extensions = useMemo(
    () => [
      StreamLanguage.define(stex),
      EditorView.lineWrapping,
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged) {
          const ln = u.state.doc.lineAt(u.state.selection.main.head).number;
          if (curTimer.current) clearTimeout(curTimer.current);
          curTimer.current = setTimeout(() => setCursorLine(ln), 250);
        }
      }),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              compileRef.current();
              return true;
            },
          },
          {
            key: "Mod-s",
            run: () => {
              saveRef.current();
              return true;
            },
          },
        ])
      ),
    ],
    []
  );

  const onEditorChange = useCallback(
    (v: string) => {
      contentRef.current = v;
      if (verTimer.current) clearTimeout(verTimer.current);
      verTimer.current = setTimeout(() => setDocVersion((n) => n + 1), 400);
      markDirty();
      scheduleCompile();
    },
    [markDirty, scheduleCompile]
  );

  const editor = useMemo(
    () => (
      <CodeMirror
        key={reloadKey}
        value={initialContent}
        height="100%"
        theme="light"
        extensions={extensions}
        onChange={onEditorChange}
        onCreateEditor={(v) => { viewRef.current = v; }}
        basicSetup={{ foldGutter: false, highlightActiveLine: false }}
      />
    ),
    [initialContent, reloadKey, extensions, onEditorChange]
  );

  function onTitleChange(v: string) {
    titleRef.current = v;
    setTitle(v);
    markDirty();
  }

  async function reloadFromRemote() {
    if (!id) return;
    try {
      const f = await api.getFile(id);
      versionRef.current = f.updatedAt;
      conflictRef.current = false;
      savedRef.current = { title: f.title, content: f.content };
      titleRef.current = f.title;
      contentRef.current = f.content;
      setTitle(f.title);
      setInitialContent(f.content);
      setReloadKey((k) => k + 1);
      clearDraft();
      setSaveMsg("");
      setSaveState("saved");
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Gagal memuat ulang");
      setSaveState("error");
    }
  }

  function jump(from: number, to?: number) {
    const v = viewRef.current;
    if (!v) return;
    const len = v.state.doc.length;
    const a = Math.min(from, len);
    const b = Math.min(to ?? a, len);
    v.dispatch({ selection: { anchor: a, head: b }, effects: EditorView.scrollIntoView(a, { y: "start", yMargin: 40 }) });
    v.focus();
  }

  function insertText(text: string) {
    const v = viewRef.current;
    if (!v) return;
    const { from, to } = v.state.selection.main;
    v.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      scrollIntoView: true,
    });
    v.focus();
  }

  async function uploadAssets(files: File[]) {
    if (!id || files.length === 0) return;
    const notes: string[] = [];
    for (const f of files) {
      try {
        const prep = await prepareImage(f);
        const meta = await api.putAsset(id, prep.name, prep.base64);
        assetsRef.current = [...assetsRef.current.filter((a) => a.id !== meta.id && a.name !== meta.name), meta];
        setAssets(assetsRef.current);
        if (prep.note) notes.push(`${prep.name}: ${prep.note}`);
      } catch (e) {
        notes.push(`${f.name}: ${e instanceof Error ? e.message : "gagal"}`);
      }
    }
    setAssetMsg(notes.join("\n"));
  }

  async function renameAsset(a: AssetMeta) {
    const n = window.prompt("Nama baru (boleh memakai folder, mis. gambar/logo.png):", a.name);
    if (!n || n === a.name) return;
    try {
      const meta = await api.renameAsset(a.id, n);
      assetsRef.current = assetsRef.current.map((x) => (x.id === a.id ? meta : x));
      setAssets(assetsRef.current);
      setAssetMsg(`Nama diubah. Perbarui \\includegraphics{${meta.name}} di dokumen bila perlu.`);
    } catch (e) {
      setAssetMsg(e instanceof Error ? e.message : "Gagal mengganti nama.");
    }
  }

  async function deleteAsset(a: AssetMeta) {
    if (!window.confirm(`Hapus gambar "${a.name}"?`)) return;
    try {
      await api.deleteAsset(a.id);
      assetsRef.current = assetsRef.current.filter((x) => x.id !== a.id);
      setAssets(assetsRef.current);
      setAssetMsg("");
    } catch (e) {
      setAssetMsg(e instanceof Error ? e.message : "Gagal menghapus.");
    }
  }

  function changeTab(t: Tab | null) {
    setTab(t);
    try { localStorage.setItem("ls-tab", t || ""); } catch { /* abaikan */ }
  }
  useEffect(() => {
    try {
      const t = localStorage.getItem("ls-tab");
      if (t === "files" || t === "outline" || t === "search") setTab(t);
      else if (t === "") setTab(null);
    } catch { /* abaikan */ }
  }, []);

  function downloadTex() {
    const blob = new Blob([contentRef.current], { type: "text/x-tex" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(titleRef.current || "dokumen").replace(/[^\w.-]+/g, "_")}.tex`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  if (loading) {
    return (
      <div className="home">
        <p className="sub">Memuat dokumen…</p>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="home">
        <div className="error">
          {loadError}
          {id ? `\n(id dokumen: ${id})` : ""}
        </div>
        <a className="btn" href="/">← Kembali</a>{" "}
        <button onClick={() => window.location.reload()}>Coba lagi</button>
      </div>
    );
  }

  const pdfName = `${(title || "dokumen").replace(/[^\w.-]+/g, "_")}.pdf`;

  return (
    <div className={`editor-shell ${dragging ? "dragging" : ""}`}>
      <div className="topbar">
        <Link className="back" href="/" title="Semua dokumen">←</Link>
        <input
          className="title"
          type="text"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          aria-label="Judul dokumen"
        />
        <span
          className={`status ${saveState === "error" || saveState === "conflict" ? "err" : ""}`}
          title={saveMsg}
        >
          {saveState === "error" && saveMsg ? `Gagal: ${saveMsg}` : STATUS_TEXT[saveState]}
        </span>
        {saveState === "conflict" && (
          <span className="conflict-actions">
            <button onClick={() => save(true)} title="Simpan versi di layar ini, menimpa versi di sheet">
              Timpa
            </button>
            <button onClick={reloadFromRemote} title="Buang perubahan di layar ini dan muat versi di sheet">
              Muat ulang
            </button>
          </span>
        )}
        <span className="spacer" />
        <label className="toggle">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          Auto-compile
        </label>
        <select value={compiler} onChange={(e) => setCompiler(e.target.value)} aria-label="Compiler">
          <option value="pdflatex">pdfLaTeX</option>
          <option value="xelatex">XeLaTeX</option>
          <option value="lualatex">LuaLaTeX</option>
        </select>
        <button
          onClick={() => save()}
          disabled={saveState === "saved" || saveState === "saving"}
        >
          Simpan
        </button>
        <button onClick={downloadTex}>.tex</button>
        {pdfUrl && (
          <a className="btn" href={pdfUrl} download={pdfName}>
            .pdf
          </a>
        )}
        <button className="primary" onClick={() => compile()} disabled={compiling} title="Ctrl/⌘ + Enter">
          {compiling ? "Mengompilasi…" : "▶ Compile"}
        </button>
      </div>

      <div className="split" ref={splitRef}>
        <div className="pane-left" style={{ width: `${split}%` }}>
          <Sidebar
            tab={tab}
            setTab={changeTab}
            title={title}
            getText={() => contentRef.current}
            docVersion={docVersion}
            cursorLine={cursorLine}
            onJump={jump}
            onInsert={insertText}
            assets={assets}
            assetsLoading={assetsLoading}
            assetMsg={assetMsg}
            onUpload={uploadAssets}
            onRename={renameAsset}
            onDelete={deleteAsset}
          />
          <div className="editor-col">
            <div className="cm-wrap">{editor}</div>
          </div>
        </div>

        <div
          className="divider"
          onPointerDown={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          role="separator"
          aria-orientation="vertical"
        />

        <div className="pane-right" style={{ flex: 1 }}>
          <div className="preview">
            {pdfUrl ? (
              <iframe title="Pratinjau PDF" src={`${pdfUrl}#toolbar=1&navpanes=0`} />
            ) : (
              <div className="placeholder">
                {logBad
                  ? "Kompilasi gagal. Lihat log di bawah."
                  : "Tekan Compile (Ctrl/⌘ + Enter) untuk melihat hasil PDF."}
              </div>
            )}
            {compiling && <div className="busy">Mengompilasi…</div>}
            {!compiling && pdfUrl && (via === "own" || via === "fallback") && (
              <div className="busy" title="Dokumen diproses di compiler sendiri">compiler sendiri</div>
            )}
          </div>

          {log && (
            <div className="logbar">
              <header className={logBad ? "bad" : ""} onClick={() => setLogOpen((o) => !o)}>
                <span>{logBad ? "⚠ Log kompilasi (error)" : "Log kompilasi"}</span>
                <span>{logOpen ? "▾" : "▸"}</span>
              </header>
              {logOpen && <pre>{log}</pre>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

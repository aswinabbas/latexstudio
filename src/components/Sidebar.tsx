"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { AssetMeta } from "@/lib/api";
import { parseOutline } from "@/lib/outline";

export type Tab = "files" | "outline" | "search";

type Props = {
  tab: Tab | null;
  setTab: (t: Tab | null) => void;
  title: string;
  getText: () => string;
  docVersion: number; // naik setiap isi berubah (didebounce)
  cursorLine: number;
  onJump: (from: number, to?: number) => void;
  onInsert: (text: string) => void;
  assets: AssetMeta[];
  assetsLoading: boolean;
  assetMsg: string;
  onUpload: (files: File[]) => void;
  onRename: (a: AssetMeta) => void;
  onDelete: (a: AssetMeta) => void;
};

const fmtSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

export default function Sidebar(p: Props) {
  const rail: { id: Tab; label: string; icon: string }[] = [
    { id: "files", label: "Berkas", icon: "🗂" },
    { id: "outline", label: "Outline", icon: "☰" },
    { id: "search", label: "Cari", icon: "🔍" },
  ];
  return (
    <>
      <div className="rail">
        {rail.map((r) => (
          <button
            key={r.id}
            className={p.tab === r.id ? "on" : ""}
            title={r.label}
            aria-label={r.label}
            onClick={() => p.setTab(p.tab === r.id ? null : r.id)}
          >
            {r.icon}
          </button>
        ))}
      </div>
      {p.tab && (
        <div className="side-panel">
          {p.tab === "files" && <Files {...p} />}
          {p.tab === "outline" && <Outline {...p} />}
          {p.tab === "search" && <Search {...p} />}
        </div>
      )}
    </>
  );
}

/* ---------------- Berkas ---------------- */
function Files(p: Props) {
  const [sel, setSel] = useState<string>("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selected = p.assets.find((a) => a.id === sel);

  // Kelompokkan per folder (nama "gambar/logo.png" -> folder "gambar")
  const tree = useMemo(() => {
    const root: AssetMeta[] = [];
    const dirs = new Map<string, AssetMeta[]>();
    for (const a of p.assets) {
      const i = a.name.lastIndexOf("/");
      if (i === -1) root.push(a);
      else {
        const d = a.name.slice(0, i);
        dirs.set(d, [...(dirs.get(d) || []), a]);
      }
    }
    return { root, dirs: [...dirs.entries()].sort((x, y) => x[0].localeCompare(y[0])) };
  }, [p.assets]);

  const text = p.getText();
  const needsGraphicx = !/\\usepackage(\[[^\]]*\])?\{[^}]*graphicx[^}]*\}/.test(text);

  const item = (a: AssetMeta) => (
    <li key={a.id}>
      <button className={`node ${sel === a.id ? "on" : ""}`} onClick={() => setSel(a.id === sel ? "" : a.id)} title={a.name}>
        <span>{a.mime === "application/pdf" ? "📑" : "🖼"}</span>
        <span className="nm">{a.name.split("/").pop()}</span>
        <span className="sz">{fmtSize(a.size)}</span>
      </button>
    </li>
  );

  return (
    <div
      className={`panel-body ${over ? "dragover" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); p.onUpload(Array.from(e.dataTransfer.files)); }}
    >
      <div className="panel-head">
        <b>Berkas</b>
        <button className="mini" onClick={() => input.current?.click()} title="Unggah gambar (PNG, JPG, PDF)">＋ Gambar</button>
        <input
          ref={input}
          type="file"
          accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
          multiple
          hidden
          data-testid="asset-input"
          onChange={(e) => { p.onUpload(Array.from(e.target.files || [])); e.target.value = ""; }}
        />
      </div>
      <ul className="tree">
        <li><div className="node root" title={p.title}><span>📁</span><span className="nm">{p.title || "Dokumen"}</span></div>
          <ul>
            <li><button className="node on" onClick={() => p.onJump(0)}><span>📄</span><span className="nm">main.tex</span></button></li>
            {tree.dirs.map(([d, list]) => (
              <li key={d}>
                <div className="node"><span>📂</span><span className="nm">{d}</span></div>
                <ul>{list.map(item)}</ul>
              </li>
            ))}
            {tree.root.map(item)}
          </ul>
        </li>
      </ul>
      {p.assetsLoading && <p className="hint">Memuat gambar…</p>}
      {!p.assetsLoading && p.assets.length === 0 && (
        <p className="hint">Belum ada gambar. Klik “＋ Gambar” atau seret file PNG/JPG ke sini. Lalu panggil dengan{" "}
          <code>\includegraphics{"{nama.png}"}</code>.</p>
      )}
      {p.assetMsg && <p className="hint msg">{p.assetMsg}</p>}

      {selected && (
        <div className="detail">
          {selected.mime !== "application/pdf" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/assets/${selected.id}`} alt={selected.name} />
          )}
          <div className="dn">{selected.name}</div>
          {needsGraphicx && <p className="hint warn">Tambahkan <code>\usepackage{"{graphicx}"}</code> di preamble.</p>}
          <div className="btns">
            <button className="mini" onClick={() => p.onInsert(
              `\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{${selected.name}}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}\n`
            )}>Sisipkan figure</button>
            <button className="mini" onClick={() => p.onInsert(`\\includegraphics[width=0.8\\textwidth]{${selected.name}}`)}>Sisipkan baris</button>
            <button className="mini" onClick={() => p.onRename(selected)}>Ganti nama</button>
            <a className="mini btn" href={`/api/assets/${selected.id}`} download={selected.name.split("/").pop()}>Unduh</a>
            <button className="mini danger" onClick={() => p.onDelete(selected)}>Hapus</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Outline ---------------- */
function Outline(p: Props) {
  const items = useMemo(() => parseOutline(p.getText()), [p.docVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const minLevel = items.length ? Math.min(...items.map((i) => i.level)) : 0;
  let current = -1;
  items.forEach((it, i) => { if (it.line <= p.cursorLine) current = i; });
  return (
    <div className="panel-body">
      <div className="panel-head"><b>Outline</b><span className="cnt">{items.length}</span></div>
      {items.length === 0 ? (
        <p className="hint">Belum ada \chapter, \section, atau \subsection.</p>
      ) : (
        <ul className="outline">
          {items.map((it, i) => (
            <li key={`${it.from}`}>
              <button
                className={`node ${i === current ? "on" : ""}`}
                style={{ paddingLeft: 8 + (it.level - minLevel) * 14 }}
                onClick={() => p.onJump(it.from)}
                title={`Baris ${it.line}: ${it.title}`}
              >
                <span className="nm">{it.title}</span>
                <span className="sz">{it.line}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Cari ---------------- */
type Hit = { line: number; from: number; to: number; pre: string; mid: string; post: string };
const MAX_HITS = 500;

function find(text: string, q: string, cs: boolean, rx: boolean, word: boolean): { hits: Hit[]; total: number; error: string } {
  if (!q) return { hits: [], total: 0, error: "" };
  let re: RegExp;
  try {
    let src = rx ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (word) src = `\\b(?:${src})\\b`;
    re = new RegExp(src, cs ? "g" : "gi");
  } catch {
    return { hits: [], total: 0, error: "Regex tidak valid." };
  }
  const hits: Hit[] = [];
  let total = 0;
  let line = 1;
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    total++;
    if (total > 20000) break;
    if (hits.length < MAX_HITS) {
      for (let i = text.indexOf("\n", pos); i !== -1 && i < m.index; i = text.indexOf("\n", i + 1)) line++;
      pos = m.index;
      const ls = text.lastIndexOf("\n", m.index - 1) + 1;
      let le = text.indexOf("\n", m.index);
      if (le === -1) le = text.length;
      const a = Math.max(ls, m.index - 40);
      const b = Math.min(le, m.index + m[0].length + 60);
      hits.push({
        line, from: m.index, to: m.index + m[0].length,
        pre: (a > ls ? "…" : "") + text.slice(a, m.index),
        mid: text.slice(m.index, m.index + m[0].length),
        post: text.slice(m.index + m[0].length, b) + (b < le ? "…" : ""),
      });
    }
  }
  return { hits, total, error: "" };
}

function Search(p: Props) {
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [cs, setCs] = useState(false);
  const [rx, setRx] = useState(false);
  const [word, setWord] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const t = setTimeout(() => setDq(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  const res = useMemo(
    () => find(p.getText(), dq, cs, rx, word),
    [dq, cs, rx, word, p.docVersion] // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <div className="panel-body">
      <div className="panel-head"><b>Cari</b></div>
      <div className="searchbox">
        <input
          ref={inputRef}
          type="text"
          placeholder="Cari di dokumen…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && res.hits[0]) p.onJump(res.hits[0].from, res.hits[0].to); }}
          aria-label="Kata yang dicari"
        />
        <button className={`mini tgl ${cs ? "on" : ""}`} onClick={() => setCs(!cs)} title="Huruf besar/kecil sama persis">Aa</button>
        <button className={`mini tgl ${rx ? "on" : ""}`} onClick={() => setRx(!rx)} title="Regular expression">.*</button>
        <button className={`mini tgl ${word ? "on" : ""}`} onClick={() => setWord(!word)} title="Kata utuh">W</button>
      </div>
      {res.error && <p className="hint warn">{res.error}</p>}
      {dq && !res.error && (
        <p className="hint" data-testid="search-count">
          {res.total === 0 ? "Tidak ditemukan." : `${res.total.toLocaleString("id-ID")} hasil${res.total > MAX_HITS ? ` (ditampilkan ${MAX_HITS} pertama)` : ""}`}
        </p>
      )}
      <ul className="hits">
        {res.hits.map((h, i) => (
          <li key={i}>
            <button className="hit" onClick={() => p.onJump(h.from, h.to)}>
              <span className="ln">{h.line}</span>
              <span className="tx">{h.pre}<mark>{h.mid}</mark>{h.post}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

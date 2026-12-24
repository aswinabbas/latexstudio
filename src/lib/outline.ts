export type OutlineItem = { level: number; kind: string; title: string; line: number; from: number };

const LEVELS: Record<string, number> = {
  part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5,
};
const RE = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{/;

/** Ambil isi {...} dengan kurung bersarang dari posisi setelah "{". */
function braced(s: string, start: number): string {
  let depth = 1;
  let out = "";
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length) { out += c + s[i + 1]; i++; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return out;
    out += c;
  }
  return out;
}

const clean = (t: string) =>
  t.replace(/\\(?:textbf|textit|emph|texttt|textsc|uppercase|MakeUppercase)\s*\{([^}]*)\}/g, "$1")
   .replace(/\\\\|\\newline/g, " ").replace(/\\[a-zA-Z]+\*?/g, "").replace(/[{}~]/g, " ")
   .replace(/\s+/g, " ").trim();

/** Daftar bab/subbab; baris yang dikomentari (%) dilewati. */
export function parseOutline(text: string): OutlineItem[] {
  const out: OutlineItem[] = [];
  let from = 0;
  let line = 1;
  while (from <= text.length) {
    let end = text.indexOf("\n", from);
    if (end === -1) end = text.length;
    const l = text.slice(from, end);
    if (l.includes("\\") && !/^\s*%/.test(l)) {
      const m = RE.exec(l);
      if (m) {
        // Judul bisa berlanjut ke baris berikutnya; ambil sampai 400 karakter
        const open = from + m[0].length;
        const title = clean(braced(text.slice(0, open + 400), open)) || "(tanpa judul)";
        out.push({ level: LEVELS[m[1]], kind: m[1], title, line, from });
      }
    }
    from = end + 1;
    line++;
  }
  return out;
}

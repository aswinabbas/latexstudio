# Compiler LaTeX untuk fallback LaTeX Studio.
# Cocok untuk Render (free), Google Cloud Run, atau VM sendiri (mis. Oracle Always Free).
# Build belum diuji di sini; ukuran image besar (TeX Live), siapkan beberapa GB.
FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      texlive-latex-base texlive-latex-recommended texlive-latex-extra \
      texlive-fonts-recommended texlive-science texlive-xetex texlive-luatex \
      texlive-lang-other texlive-lang-european cm-super latexmk lmodern ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.mjs .

# Port diambil dari variabel PORT yang diberikan platform (Render, Cloud Run); default 8080.
EXPOSE 8080
# Wajib diisi saat deploy publik (Secret di platform):  COMPILER_TOKEN=<string-acak-panjang>
USER node
CMD ["node", "server.mjs"]

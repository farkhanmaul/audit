# Audit Suite (`audit.farkhanmaul.id`)

Platform audit teknis **4-in-1** berbasis **Astro 7 + Cloudflare Pages Functions** — 100% serverless, proteksi SSRF ketat, dan tanpa database pelacakan.

## Modul Live
- **`/` & `/web` — AuditWeb:**
  - Google PageSpeed Insights v5 + Field CrUX, Mozilla MDN HTTP Observatory v2, HTTP Security Headers (HSTS/CSP/COOP/CORP/COEP/Cookies), Transport/Compression/HTTP3/CDN/Redirect chain, DNS lengkap + DKIM common selectors, RDAP (`rdap.pandi.id` + `rdap.org`), Certificate Transparency (`crt.sh`), SSL Labs cache, W3C Nu HTML Validator, RIPEstat ASN + Shodan InternetDB (open ports & CVE), URLhaus & Green Web, Technical SEO + Sitemap XML, serta ekspor **JSON / Markdown / Cetak PDF / Salin Link**.
- **`/bot` — AuditBot:**
  - Matriks izin `robots.txt` untuk 10 bot AI & Search (`Googlebot`, `Bingbot`, `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `Claude-SearchBot`, `PerplexityBot`, `Google-Extended`, `Bytespider`, `Amazonbot`), simulasi akses bot live ke Edge/WAF, serta uji endpoint API/webhook (JSON, CORS, Rate-Limit, Auth, OpenAPI/Swagger/GraphQL discovery).
- **`/apps` — AuditApps:**
  - Technology fingerprinting (Framework, CMS, CSS, CDN, Web Server, Analytics, Payment), ekstraksi library JS berversi + cek CVE live via **OSV.dev**, inspeksi kesiapan PWA (`manifest.json`, Service Worker, `theme-color`), serta cek eksposur (`security.txt`, `/.env`, `/.git/config`, `.js.map`).
- **`/person` — AuditPerson:**
  - Audit etis jejak digital publik: GitHub REST API hygiene, Schema.org `Person` & `rel="me"`, SPF/DMARC domain pribadi, subdomain `crt.sh`, Gravatar (SHA-256 client-side), dan Google Knowledge Graph.
- **`/methodology` — Metodologi, Sumber API & Privasi.**

Dibangun oleh **[M. Farkhan Maulana](https://farkhanmaul.id)**.

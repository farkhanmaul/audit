# Audit Suite (`audit.farkhanmaul.id`)

Hub alat audit teknis berbasis **Astro 7 + Cloudflare Pages Functions**.

## Modul
- **`/` & `/web` — AuditWeb (Live):**
  - **Google PageSpeed Insights API v5** (`PAGESPEED_API_KEY`, edge-cached 15 menit): skor Mobile/Desktop Lighthouse + 5 Core Web Vitals (`LCP`, `CLS`, `FCP`, `TBT`, `SI`) + rekomendasi perbaikan.
  - **HTTP Security Headers & TTFB Probe:** HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy.
  - **DNS & Email Security (Cloudflare DoH `1.1.1.1`):** DNSSEC, SPF, DMARC, CAA, IPv4/IPv6, MX.
  - **SEO Teknis:** Title, meta description, canonical, Open Graph, `robots.txt`, dan `sitemap`.
  - **Proteksi SSRF:** Menolak IP privat, loopback, dan domain lokal.
- **`/bot` — AuditBot (Roadmap):** Audit webhook TLS/latensi, konfigurasi bot, dan ketahanan endpoint.
- **`/apps` — AuditApps (Roadmap):** Audit eksposur layanan, header API, dan dependensi aplikasi.
- **`/person` — AuditPerson (Roadmap):** Audit jejak digital publik, konsistensi domain/email, dan profil profesional.

Dibangun oleh **[M. Farkhan Maulana](https://farkhanmaul.id)**.

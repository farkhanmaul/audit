# PantauWeb (`pantauweb.farkhanmaul.id`)

Alat audit kesehatan website secara **real-time** berbasis **Astro 7 + Cloudflare Pages Functions**:
- **Google PageSpeed Insights API v5** (server-side secret `PAGESPEED_API_KEY`, edge-cached 15 menit): skor Mobile/Desktop Lighthouse + 5 Core Web Vitals (`LCP`, `CLS`, `FCP`, `TBT`, `SI`) + rekomendasi perbaikan.
- **Live HTTP Security Headers & TTFB Probe:** HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy.
- **Live DNS & Email Security (Cloudflare DoH `1.1.1.1`):** DNSSEC, SPF, DMARC, CAA, IPv4/IPv6, MX.
- **SEO Teknis:** Title, meta description, canonical, Open Graph, `robots.txt`, dan `sitemap`.
- **Proteksi SSRF:** Menolak IP privat, loopback, dan domain lokal secara ketat.

Dibangun oleh **[M. Farkhan Maulana](https://farkhanmaul.id)**.

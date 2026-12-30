# audit.farkhanmaul.id

Platform pengecekan **Website** dan **Profil Publik berbasis AI** di atas **Astro 7 + Cloudflare Pages Functions** — stateless, proteksi SSRF ketat, dan tanpa database pelacakan.

## Layanan
- **`/` — Beranda:** Pilihan langsung ke **Web** atau **Person**.
- **`/web/` — Web:** PageSpeed Insights v5 + CrUX, Mozilla Observatory v2, Security Headers, Tech Stack, DNS/DNSSEC/SPF/DMARC/DKIM, RDAP, Certificate Transparency, VirusTotal, Google Safe Browsing, IPinfo/RIPEstat/Shodan InternetDB, SEO & Sitemap XML, serta ekspor JSON/Markdown/PDF.
- **`/person/` — Person:** Pencarian 1 kolom dengan pipeline 3-tahap (Query Planner → Tavily Live Web Search + GitHub REST API + Knowledge Graph → Groq/OpenRouter structured synthesis dengan sitasi sumber wajib dan anti-halusinasi).
- **`/methodology/` — Sumber & Privasi.**

Dikembangkan oleh **[M. Farkhan Maulana](https://farkhanmaul.id)**.

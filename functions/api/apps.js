import { normalizeAndValidateUrl, assertPublicDns, safeFetch, withEdgeCache } from './_guard.js';

const TECH_SIGNATURES = [
  { name: 'Astro', category: 'Framework', test: (h, hdr) => /astro-island|data-astro-cid|generator["'][^>]+Astro/i.test(h) },
  { name: 'Next.js', category: 'Framework', test: (h, hdr) => /__NEXT_DATA__|\/_next\/static/i.test(h) || /next\.js/i.test(hdr.get('x-powered-by') || '') },
  { name: 'Nuxt', category: 'Framework', test: (h) => /__NUXT__|\/_nuxt\//i.test(h) },
  { name: 'React', category: 'UI Library', test: (h) => /data-reactroot|react-dom|__REACT_DEVTOOLS/i.test(h) },
  { name: 'Vue.js', category: 'UI Library', test: (h) => /data-v-[0-9a-f]{6,}|vue(?:\.runtime)?(?:\.min)?\.js/i.test(h) },
  { name: 'Svelte / SvelteKit', category: 'Framework', test: (h) => /svelte-[a-z0-9]+|__sveltekit/i.test(h) },
  { name: 'WordPress', category: 'CMS', test: (h) => /\/wp-content\/|\/wp-includes\/|generator["'][^>]+WordPress/i.test(h) },
  { name: 'Laravel', category: 'Backend', test: (h, hdr) => /laravel_session|XSRF-TOKEN/i.test(hdr.get('set-cookie') || '') },
  { name: 'Tailwind CSS', category: 'CSS', test: (h) => /tailwindcss|--tw-ring-inset|--tw-translate-x/i.test(h) },
  { name: 'Bootstrap', category: 'CSS', test: (h) => /bootstrap(?:\.min)?\.(?:css|js)/i.test(h) },
  { name: 'Cloudflare', category: 'CDN / Edge', test: (_, hdr) => Boolean(hdr.get('cf-ray')) || /cloudflare/i.test(hdr.get('server') || '') },
  { name: 'Vercel', category: 'Hosting / Edge', test: (_, hdr) => Boolean(hdr.get('x-vercel-id')) || /vercel/i.test(hdr.get('server') || '') },
  { name: 'Netlify', category: 'Hosting / Edge', test: (_, hdr) => Boolean(hdr.get('x-nf-request-id')) || /netlify/i.test(hdr.get('server') || '') },
  { name: 'Nginx', category: 'Web Server', test: (_, hdr) => /nginx/i.test(hdr.get('server') || '') },
  { name: 'Apache', category: 'Web Server', test: (_, hdr) => /apache/i.test(hdr.get('server') || '') },
  { name: 'Google Analytics / GTM', category: 'Analytics', test: (h) => /googletagmanager\.com|gtag\(|google-analytics\.com/i.test(h) },
  { name: 'Cloudflare Web Analytics', category: 'Analytics', test: (h) => /static\.cloudflareinsights\.com/i.test(h) },
  { name: 'Microsoft Clarity', category: 'Analytics', test: (h) => /clarity\.ms\/tag/i.test(h) },
  { name: 'Plausible / Umami', category: 'Analytics', test: (h) => /plausible\.io|umami\.is/i.test(h) },
  { name: 'Midtrans / Xendit / Stripe', category: 'Payment', test: (h) => /app\.midtrans\.com|js\.stripe\.com|xendit\.co/i.test(h) },
];

const LIB_VERSION_PATTERNS = [
  { pkg: 'jquery', re: /jquery[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'bootstrap', re: /bootstrap[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'react', re: /react[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'vue', re: /vue[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'lodash', re: /lodash[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'moment', re: /moment[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'axios', re: /axios[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'echarts', re: /echarts[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'chart.js', re: /chart\.js[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'alpinejs', re: /alpinejs[-/.@](\d+\.\d+\.\d+)/i },
  { pkg: 'dompurify', re: /dompurify[-/.@](\d+\.\d+\.\d+)/i },
];

async function queryOsv(pkg, version) {
  try {
    const res = await fetch('https://api.osv.dev/v1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ package: { name: pkg, ecosystem: 'npm' }, version }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const d = await res.json();
    return (d.vulns || []).slice(0, 5).map((v) => ({
      id: v.id,
      summary: (v.summary || v.details || '').slice(0, 120),
    }));
  } catch {
    return [];
  }
}

export async function onRequestGet(context) {
  const incoming = new URL(context.request.url);
  const check = normalizeAndValidateUrl(incoming.searchParams.get('url'));
  if (!check.ok) {
    return Response.json({ ok: false, error: check.error }, { status: 400 });
  }

  const cacheKey = `https://auditweb-cache.local/v2/apps?url=${encodeURIComponent(check.url)}`;
  return withEdgeCache(context, cacheKey, 600, async () => {
    const dnsGuard = await assertPublicDns(check.host);
    if (!dnsGuard.ok) {
      return { ok: false, _httpStatus: 400, error: dnsGuard.error };
    }

    const fetchRes = await safeFetch(check.url, {
      headers: { 'User-Agent': 'AuditApps/2.0 (+https://audit.farkhanmaul.id)' },
      maxBytes: 250000,
    });
    if (!fetchRes.ok || !fetchRes.response) {
      return { ok: false, _httpStatus: 502, error: fetchRes.error || 'Gagal mengambil halaman target.' };
    }

    const html = fetchRes.body;
    const hdrs = fetchRes.response.headers;
    const finalOrigin = new URL(fetchRes.finalUrl).origin;

    // 1. Technology fingerprinting
    const technologies = TECH_SIGNATURES.filter((sig) => sig.test(html, hdrs)).map(({ name, category }) => ({ name, category }));
    const metaGen = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)["']/i)?.[1] || null;
    if (metaGen && !technologies.some((t) => metaGen.toLowerCase().includes(t.name.toLowerCase()))) {
      technologies.push({ name: metaGen.slice(0, 50), category: 'Generator' });
    }

    // 2. Extract script URLs & detect versioned libraries -> OSV.dev CVE check
    const scriptSrcs = [...html.matchAll(/<script\b[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
    const foundLibs = [];
    const seenPkg = new Set();
    for (const src of scriptSrcs) {
      for (const p of LIB_VERSION_PATTERNS) {
        const m = src.match(p.re);
        if (m && !seenPkg.has(p.pkg)) {
          seenPkg.add(p.pkg);
          foundLibs.push({ pkg: p.pkg, version: m[1], src: src.slice(0, 120) });
        }
      }
    }

    const libraries = await Promise.all(
      foundLibs.slice(0, 6).map(async (lib) => ({
        ...lib,
        vulns: await queryOsv(lib.pkg, lib.version),
      }))
    );

    // 3. PWA Manifest & Service Worker inspection
    const manifestHref =
      html.match(/<link[^>]+rel=["']manifest["'][^>]+href=["']([^"']+)["']/i)?.[1] ||
      html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']manifest["']/i)?.[1] ||
      null;
    const themeColor = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i)?.[1] || null;
    const swMentioned = /serviceWorker\.register\(/i.test(html);

    let manifestInfo = { found: false, url: null, name: null, display: null, iconsCount: 0, validJson: false };
    if (manifestHref) {
      try {
        const mUrl = new URL(manifestHref, fetchRes.finalUrl).toString();
        const mr = await fetch(mUrl, { headers: { 'User-Agent': 'AuditApps/2.0' }, signal: AbortSignal.timeout(4500) });
        if (mr.ok) {
          const mj = await mr.json().catch(() => null);
          manifestInfo = {
            found: true,
            url: mUrl,
            validJson: Boolean(mj),
            name: mj?.name || mj?.short_name || null,
            display: mj?.display || null,
            iconsCount: Array.isArray(mj?.icons) ? mj.icons.length : 0,
            startUrl: mj?.start_url || null,
          };
        }
      } catch {
        // ignore
      }
    }

    // 4. Exposure & hygiene probes: security.txt, /.env, /.git/config, and up to 2 source maps
    const jsAssets = scriptSrcs
      .map((s) => {
        try {
          return new URL(s, fetchRes.finalUrl).toString();
        } catch {
          return null;
        }
      })
      .filter((u) => u && u.startsWith(finalOrigin) && u.endsWith('.js'))
      .slice(0, 2);

    const [secTxt, envProbe, gitProbe, mapProbes] = await Promise.all([
      fetch(`${finalOrigin}/.well-known/security.txt`, { signal: AbortSignal.timeout(4000) })
        .then((r) => ({ found: r.ok, status: r.status }))
        .catch(() => ({ found: false, status: 0 })),
      fetch(`${finalOrigin}/.env`, { redirect: 'manual', signal: AbortSignal.timeout(4000) })
        .then(async (r) => {
          const txt = r.status === 200 ? (await r.text().catch(() => '')).slice(0, 500) : '';
          const exposed = r.status === 200 && /^[A-Z0-9_]{3,}=/m.test(txt) && !txt.includes('<!doctype');
          return { path: '/.env', status: r.status, exposed };
        })
        .catch(() => ({ path: '/.env', status: 0, exposed: false })),
      fetch(`${finalOrigin}/.git/config`, { redirect: 'manual', signal: AbortSignal.timeout(4000) })
        .then(async (r) => {
          const txt = r.status === 200 ? (await r.text().catch(() => '')).slice(0, 500) : '';
          const exposed = r.status === 200 && /\[core\]|\[remote\s+"/i.test(txt);
          return { path: '/.git/config', status: r.status, exposed };
        })
        .catch(() => ({ path: '/.git/config', status: 0, exposed: false })),
      Promise.all(
        jsAssets.map(async (jsUrl) => {
          const mapUrl = `${jsUrl}.map`;
          try {
            const r = await fetch(mapUrl, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(3500) });
            const ct = (r.headers.get('content-type') || '').toLowerCase();
            return { url: mapUrl, exposed: r.status === 200 && !ct.includes('text/html') };
          } catch {
            return { url: mapUrl, exposed: false };
          }
        })
      ),
    ]);

    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      finalUrl: fetchRes.finalUrl,
      host: check.host,
      technologies,
      scriptCount: scriptSrcs.length,
      libraries,
      pwa: {
        https: fetchRes.finalUrl.startsWith('https://'),
        manifest: manifestInfo,
        themeColor,
        serviceWorkerDetectedInHtml: swMentioned,
        ready: fetchRes.finalUrl.startsWith('https://') && manifestInfo.found && manifestInfo.validJson && manifestInfo.iconsCount > 0,
      },
      hygiene: {
        securityTxt: secTxt,
        exposedConfigs: [envProbe, gitProbe],
        sourceMaps: mapProbes,
        serverHeader: hdrs.get('server') || null,
        poweredBy: hdrs.get('x-powered-by') || null,
      },
    };
  });
}

import { normalizeAndValidateUrl, assertPublicDns, dohQuery, safeFetch, withEdgeCache } from './_guard.js';

const DKIM_SELECTORS = ['default', 'google', 'selector1', 'selector2', 'k1', 's1', 'mail', 'dkim', 'cf2024-1'];

function detectTechStack(html, hdrs) {
  const checks = [
    ['Astro', /astro-island|data-astro-cid|generator["'][^>]+Astro/i.test(html)],
    ['Next.js', /__NEXT_DATA__|\/_next\/static/i.test(html) || /next\.js/i.test(hdrs.get('x-powered-by') || '')],
    ['Nuxt', /__NUXT__|\/_nuxt\//i.test(html)],
    ['React', /data-reactroot|react-dom/i.test(html)],
    ['Vue.js', /data-v-[0-9a-f]{6,}|vue(?:\.runtime)?(?:\.min)?\.js/i.test(html)],
    ['WordPress', /\/wp-content\/|\/wp-includes\//i.test(html)],
    ['Tailwind CSS', /tailwindcss|--tw-ring-inset/i.test(html)],
    ['Cloudflare', Boolean(hdrs.get('cf-ray')) || /cloudflare/i.test(hdrs.get('server') || '')],
    ['Vercel', Boolean(hdrs.get('x-vercel-id'))],
    ['Netlify', Boolean(hdrs.get('x-nf-request-id'))],
    ['Nginx', /nginx/i.test(hdrs.get('server') || '')],
    ['PWA Manifest', /<link[^>]+rel=["']manifest["']/i.test(html)],
  ];
  return checks.filter(([, ok]) => ok).map(([name]) => name);
}

function detectCdn(headers) {
  if (headers.get('cf-ray')) return 'Cloudflare';
  if (headers.get('x-vercel-id')) return 'Vercel Edge';
  if (headers.get('x-nf-request-id')) return 'Netlify';
  if (headers.get('x-amz-cf-id') || headers.get('x-amz-cf-pop')) return 'AWS CloudFront';
  if (headers.get('x-served-by')?.includes('cache-')) return 'Fastly';
  if (headers.get('x-akamai-transformed')) return 'Akamai';
  const srv = (headers.get('server') || '').toLowerCase();
  if (srv.includes('cloudflare')) return 'Cloudflare';
  if (srv.includes('vercel')) return 'Vercel';
  if (srv.includes('netlify')) return 'Netlify';
  if (srv.includes('github')) return 'GitHub Pages';
  return 'Tidak terdeteksi / Direct origin';
}

function parseCookies(headers) {
  const rawList = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const fallback = headers.get('set-cookie');
  const list = rawList.length ? rawList : fallback ? [fallback] : [];
  return list.slice(0, 10).map((c) => {
    const name = c.split('=')[0]?.trim() || 'cookie';
    const lc = c.toLowerCase();
    return {
      name,
      secure: lc.includes('secure'),
      httpOnly: lc.includes('httponly'),
      sameSite: /samesite=(strict|lax|none)/i.exec(c)?.[1] || null,
    };
  });
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseHtmlSeo(html, finalUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const getMeta = (attr, val) => {
    const r1 = new RegExp(`<meta[^>]+${attr}=["']${val}["'][^>]+content=["']([^"']*)["']`, 'i');
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${val}["']`, 'i');
    return decodeEntities((html.match(r1)?.[1] || html.match(r2)?.[1] || '').trim());
  };

  const description = getMeta('name', 'description');
  const robotsMeta = getMeta('name', 'robots');
  const viewport = getMeta('name', 'viewport');
  const ogTitle = getMeta('property', 'og:title');
  const ogDesc = getMeta('property', 'og:description');
  const ogImage = getMeta('property', 'og:image');
  const twCard = getMeta('name', 'twitter:card');
  const twTitle = getMeta('name', 'twitter:title');

  const canonical =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1] ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)?.[1] ||
    '';

  const favicon =
    html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i)?.[1] || '';

  const lang = html.match(/<html[^>]+lang=["']([^"']+)["']/i)?.[1] || '';
  const hreflangCount = (html.match(/<link[^>]+hreflang=["'][^"']+["']/gi) || []).length;

  const headings = {};
  for (let i = 1; i <= 6; i++) {
    headings[`h${i}`] = (html.match(new RegExp(`<h${i}\\b`, 'gi')) || []).length;
  }
  const firstH1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  const imgMissingAlt = imgTags.filter((tag) => !/\balt\s*=/i.test(tag)).length;

  const ldScripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const jsonLdTypes = [];
  for (const m of ldScripts.slice(0, 6)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const obj of arr) {
        if (obj?.['@type']) {
          const types = Array.isArray(obj['@type']) ? obj['@type'] : [obj['@type']];
          jsonLdTypes.push(...types);
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }

  let internalLinks = 0;
  let externalLinks = 0;
  const host = new URL(finalUrl).hostname;
  const hrefs = [...html.matchAll(/<a\b[^>]+href=["']([^"'#]+)["']/gi)].map((m) => m[1]);
  for (const h of hrefs) {
    if (/^(mailto:|tel:|javascript:)/i.test(h)) continue;
    try {
      const u = new URL(h, finalUrl);
      if (u.hostname === host) internalLinks++;
      else externalLinks++;
    } catch {
      // ignore malformed href
    }
  }

  return {
    title,
    titleLength: title.length,
    description,
    descriptionLength: description.length,
    canonical,
    robotsMeta,
    lang,
    hasViewport: Boolean(viewport),
    faviconPresent: Boolean(favicon),
    headings,
    h1Count: headings.h1,
    firstH1,
    imgTotal: imgTags.length,
    imgMissingAlt,
    internalLinks,
    externalLinks,
    ogTitlePresent: Boolean(ogTitle),
    ogDescPresent: Boolean(ogDesc),
    ogImagePresent: Boolean(ogImage),
    twitterCard: twCard,
    twitterTitlePresent: Boolean(twTitle),
    hreflangCount,
    jsonLdTypes: [...new Set(jsonLdTypes)],
  };
}

export async function onRequestGet(context) {
  const incoming = new URL(context.request.url);
  const check = normalizeAndValidateUrl(incoming.searchParams.get('url'));
  if (!check.ok) {
    return Response.json({ ok: false, error: check.error }, { status: 400 });
  }

  const cacheKey = `https://auditweb-cache.local/v2/audit?url=${encodeURIComponent(check.url)}`;
  return withEdgeCache(context, cacheKey, 300, async () => {
    const tStart = Date.now();
    const dnsGuard = await assertPublicDns(check.host);
    if (!dnsGuard.ok) {
      return { ok: false, _httpStatus: 400, error: dnsGuard.error };
    }

    const fetchRes = await safeFetch(check.url, {
      headers: {
        'User-Agent': 'AuditWeb/2.0 (+https://audit.farkhanmaul.id)',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Encoding': 'br, gzip, deflate',
      },
    });

    if (!fetchRes.ok || !fetchRes.response) {
      return {
        ok: false,
        _httpStatus: 502,
        error: fetchRes.error || `Gagal menghubungi ${check.url}`,
      };
    }

    const res = fetchRes.response;
    const hdrs = res.headers;
    const finalUrl = fetchRes.finalUrl;
    const finalOrigin = new URL(finalUrl).origin;
    const ct = hdrs.get('content-type') || '';
    const html = ct.includes('text/html') ? fetchRes.body : '';

    // Security headers evaluation
    const secSpecs = [
      { key: 'strict-transport-security', label: 'HSTS (Strict-Transport-Security)', weight: 20, rec: 'Pasang max-age=31536000; includeSubDomains; preload.' },
      { key: 'content-security-policy', label: 'CSP (Content-Security-Policy)', weight: 20, rec: 'Batasi sumber script/style/connect untuk cegah XSS.' },
      { key: 'x-content-type-options', label: 'X-Content-Type-Options', weight: 12, rec: 'Set ke nosniff untuk mencegah MIME sniffing.' },
      { key: 'x-frame-options', label: 'X-Frame-Options', weight: 12, rec: 'Set DENY atau SAMEORIGIN (atau frame-ancestors di CSP).' },
      { key: 'referrer-policy', label: 'Referrer-Policy', weight: 10, rec: 'Gunakan strict-origin-when-cross-origin.' },
      { key: 'permissions-policy', label: 'Permissions-Policy', weight: 8, rec: 'Nonaktifkan fitur browser tak terpakai (camera, mic, geolocation).' },
      { key: 'cross-origin-opener-policy', label: 'COOP (Cross-Origin-Opener-Policy)', weight: 8, rec: 'Set same-origin untuk isolasi jendela browser.' },
      { key: 'cross-origin-resource-policy', label: 'CORP (Cross-Origin-Resource-Policy)', weight: 5, rec: 'Set same-origin atau same-site untuk lindungi aset.' },
      { key: 'cross-origin-embedder-policy', label: 'COEP (Cross-Origin-Embedder-Policy)', weight: 5, rec: 'Opsional: require-corp jika butuh isolasi cross-origin ketat.' },
    ];

    let secScore = 0;
    const secHeaders = secSpecs.map((s) => {
      const val = hdrs.get(s.key);
      const present = Boolean(val && val.trim());
      if (present) secScore += s.weight;
      return { key: s.key, label: s.label, present, value: val ? val.slice(0, 180) : null, weight: s.weight, rec: s.rec };
    });

    const cookies = parseCookies(hdrs);
    const serverHeader = hdrs.get('server') || '';
    const poweredBy = hdrs.get('x-powered-by') || '';
    const altSvc = hdrs.get('alt-svc') || '';
    const http3Supported = /h3(?:-|=)/i.test(altSvc);

    // Parallel DNS + robots + security.txt + DKIM probe
    const [aRec, aaaaRec, cnameRec, nsRec, soaRec, mxRec, txtApex, dmarcRec, caaRec, dsRec, robotsRes, secTxtRes, dkimResults] =
      await Promise.all([
        dohQuery(check.host, 'A'),
        dohQuery(check.host, 'AAAA'),
        dohQuery(check.host, 'CNAME'),
        dohQuery(check.apex, 'NS'),
        dohQuery(check.apex, 'SOA'),
        dohQuery(check.apex, 'MX'),
        dohQuery(check.apex, 'TXT'),
        dohQuery(`_dmarc.${check.apex}`, 'TXT'),
        dohQuery(check.apex, 'CAA'),
        dohQuery(check.apex, 'DS'),
        fetch(`${finalOrigin}/robots.txt`, { headers: { 'User-Agent': 'AuditWeb/2.0' }, signal: AbortSignal.timeout(4500) }).catch(() => null),
        fetch(`${finalOrigin}/.well-known/security.txt`, { headers: { 'User-Agent': 'AuditWeb/2.0' }, signal: AbortSignal.timeout(4500) }).catch(() => null),
        Promise.all(
          DKIM_SELECTORS.map(async (sel) => {
            const q = await dohQuery(`${sel}._domainkey.${check.apex}`, 'TXT');
            const found = (q.Answer || []).some((r) => /v=dkim1|p=/i.test(r.data || ''));
            return found ? sel : null;
          })
        ),
      ]);

    const txtValues = (txtApex.Answer || []).map((r) => String(r.data || '').replace(/^"|"$/g, ''));
    const spf = txtValues.find((v) => v.toLowerCase().startsWith('v=spf1')) || null;
    const dmarc =
      (dmarcRec.Answer || [])
        .map((r) => String(r.data || '').replace(/^"|"$/g, ''))
        .find((v) => v.toLowerCase().startsWith('v=dmarc1')) || null;
    const dkimFound = dkimResults.filter(Boolean);

    // Parse robots.txt & sitemap XML
    let robotsText = '';
    const robotsOk = Boolean(robotsRes && robotsRes.ok);
    if (robotsOk) {
      robotsText = (await robotsRes.text().catch(() => '')).slice(0, 40000);
    }
    const declaredSitemaps = [...robotsText.matchAll(/^Sitemap:\s*(\S+)/gim)].map((m) => m[1].trim());
    const sitemapTarget = declaredSitemaps[0] || `${finalOrigin}/sitemap-index.xml`;

    let sitemapInfo = { found: false, url: sitemapTarget, urlCount: 0, isIndex: false, lastmod: null, validXml: false };
    try {
      let smRes = await fetch(sitemapTarget, { headers: { 'User-Agent': 'AuditWeb/2.0' }, signal: AbortSignal.timeout(5000) });
      if (!smRes.ok && !declaredSitemaps.length) {
        const fb = `${finalOrigin}/sitemap.xml`;
        const smRes2 = await fetch(fb, { headers: { 'User-Agent': 'AuditWeb/2.0' }, signal: AbortSignal.timeout(5000) });
        if (smRes2.ok) {
          smRes = smRes2;
          sitemapInfo.url = fb;
        }
      }
      if (smRes.ok) {
        const xml = (await smRes.text().catch(() => '')).slice(0, 200000);
        const isIndex = /<sitemapindex\b/i.test(xml);
        const isUrlSet = /<urlset\b/i.test(xml);
        const locs = (xml.match(/<loc>/gi) || []).length;
        const lastmods = [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/gi)].map((m) => m[1].trim()).sort();
        sitemapInfo = {
          found: true,
          url: sitemapInfo.url,
          urlCount: locs,
          isIndex,
          validXml: isIndex || isUrlSet,
          lastmod: lastmods.length ? lastmods[lastmods.length - 1] : null,
        };
      }
    } catch {
      // ignore sitemap errors
    }

    const seo = parseHtmlSeo(html, finalUrl);
    seo.xRobotsTag = hdrs.get('x-robots-tag') || '';
    seo.robotsTxt = robotsOk;
    seo.robotsDeclaredSitemaps = declaredSitemaps;
    seo.robotsDisallowCount = (robotsText.match(/^Disallow:\s*\S+/gim) || []).length;
    seo.sitemap = sitemapInfo;

    // Build findings & recommendations
    const findings = [];
    if (!finalUrl.startsWith('https://')) {
      findings.push({ severity: 'critical', area: 'Transport', title: 'Situs tidak menggunakan HTTPS', rec: 'Aktifkan TLS/SSL dan redirect paksa HTTP → HTTPS.' });
    }
    for (const h of secHeaders) {
      if (!h.present && h.weight >= 10) {
        findings.push({ severity: h.weight >= 20 ? 'high' : 'medium', area: 'Security Headers', title: `Header ${h.label} belum terpasang`, rec: h.rec });
      }
    }
    if (poweredBy) {
      findings.push({ severity: 'low', area: 'Security Headers', title: `Header X-Powered-By terbuka (${poweredBy})`, rec: 'Hapus header X-Powered-By agar fingerprint stack tidak bocor.' });
    }
    if (!spf) findings.push({ severity: 'medium', area: 'Email/DNS', title: 'Record SPF tidak ditemukan', rec: 'Tambahkan TXT v=spf1 untuk mencegah email spoofing.' });
    if (!dmarc) findings.push({ severity: 'medium', area: 'Email/DNS', title: 'Record DMARC tidak ditemukan', rec: 'Tambahkan TXT _dmarc dengan kebijakan minimal p=quarantine atau p=reject.' });
    if (!Boolean(aRec.AD || (dsRec.Answer || []).length)) {
      findings.push({ severity: 'low', area: 'Email/DNS', title: 'DNSSEC belum aktif', rec: 'Aktifkan DNSSEC di registrar/DNS provider untuk mencegah DNS spoofing.' });
    }
    if (seo.imgMissingAlt > 0) {
      findings.push({ severity: 'low', area: 'SEO & A11y', title: `${seo.imgMissingAlt} dari ${seo.imgTotal} gambar tidak memiliki atribut alt`, rec: 'Tambahkan alt deskriptif (atau alt="" untuk dekorasi).' });
    }
    if (!seo.canonical) {
      findings.push({ severity: 'low', area: 'SEO', title: 'Link canonical belum diset', rec: 'Tambahkan <link rel="canonical"> agar tidak terjadi duplikasi indeks.' });
    }

    const ipv4 = (aRec.Answer || []).filter((r) => r.type === 1).map((r) => r.data);
    const ipv6 = (aaaaRec.Answer || []).filter((r) => r.type === 28).map((r) => r.data);

    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - tStart,
      targetUrl: check.url,
      finalUrl,
      host: check.host,
      apexDomain: check.apex,
      http: {
        status: res.status,
        https: finalUrl.startsWith('https://'),
        ttfbMs: fetchRes.ttfbMs,
        sizeBytes: fetchRes.byteLength,
        sizeKb: Math.round((fetchRes.byteLength / 1024) * 10) / 10,
        contentType: ct,
        contentEncoding: hdrs.get('content-encoding') || 'none',
        cacheControl: hdrs.get('cache-control') || null,
        http3: http3Supported,
        server: serverHeader || 'Hidden / Unknown',
        poweredBy: poweredBy || null,
        cdn: detectCdn(hdrs),
        redirectChain: fetchRes.chain,
        cookies,
      },
      security: {
        score: secScore,
        headers: secHeaders,
        securityTxt: Boolean(secTxtRes && secTxtRes.ok),
      },
      dns: {
        ipv4,
        ipv6,
        cname: (cnameRec.Answer || []).filter((r) => r.type === 5).map((r) => r.data),
        ns: (nsRec.Answer || []).filter((r) => r.type === 2).map((r) => r.data),
        soa: (soaRec.Answer || []).filter((r) => r.type === 6).map((r) => r.data)[0] || null,
        mx: (mxRec.Answer || []).filter((r) => r.type === 15).map((r) => r.data),
        caa: (caaRec.Answer || []).filter((r) => r.type === 257).map((r) => r.data),
        ipv4Count: ipv4.length,
        ipv6Count: ipv6.length,
        mxCount: (mxRec.Answer || []).filter((r) => r.type === 15).length,
        dnssec: Boolean(aRec.AD || (dsRec.Answer || []).length > 0),
        spfPresent: Boolean(spf),
        spf,
        dmarcPresent: Boolean(dmarc),
        dmarc,
        caaPresent: (caaRec.Answer || []).some((r) => r.type === 257),
        dkimSelectorsFound: dkimFound,
      },
      seo,
      stack: detectTechStack(html, hdrs),
      findings,
    };
  });
}

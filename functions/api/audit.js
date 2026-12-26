import { normalizeAndValidateUrl } from './_guard.js';

async function dohQuery(name, type) {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}&do=1`;
  const res = await fetch(url, { headers: { Accept: 'application/dns-json' } });
  if (!res.ok) return { AD: false, Answer: [] };
  return res.json().catch(() => ({ AD: false, Answer: [] }));
}

function rootDomain(host) {
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const twoLevelTlds = new Set(['co.id', 'or.id', 'go.id', 'ac.id', 'sch.id', 'web.id', 'my.id', 'biz.id', 'co.uk', 'com.au']);
  const lastTwo = parts.slice(-2).join('.');
  if (twoLevelTlds.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join('.');
  return lastTwo;
}

export async function onRequestGet(context) {
  const { request } = context;
  const incoming = new URL(request.url);
  const check = normalizeAndValidateUrl(incoming.searchParams.get('url'));
  if (!check.ok) {
    return Response.json({ ok: false, error: check.error }, { status: 400 });
  }

  const targetUrl = check.url;
  const host = check.host;
  const apex = rootDomain(host);
  const origin = new URL(targetUrl).origin;

  const t0 = Date.now();
  let pageRes;
  let html = '';
  let fetchError = null;

  try {
    pageRes = await fetch(targetUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'PantauWebAudit/1.0 (+https://pantauweb.farkhanmaul.id)' },
    });
    const ct = pageRes.headers.get('content-type') || '';
    if (ct.includes('text/html')) {
      html = (await pageRes.text()).slice(0, 200000);
    }
  } catch (err) {
    fetchError = String(err?.message || err);
  }
  const ttfbMs = Date.now() - t0;

  if (fetchError || !pageRes) {
    return Response.json(
      { ok: false, error: `Gagal menghubungi ${targetUrl}: ${fetchError || 'timeout'}` },
      { status: 502 }
    );
  }

  const hdrs = pageRes.headers;
  const secSpecs = [
    { key: 'strict-transport-security', label: 'HSTS (Strict-Transport-Security)', weight: 20 },
    { key: 'content-security-policy', label: 'CSP (Content-Security-Policy)', weight: 25 },
    { key: 'x-content-type-options', label: 'X-Content-Type-Options', weight: 15 },
    { key: 'x-frame-options', label: 'X-Frame-Options', weight: 15 },
    { key: 'referrer-policy', label: 'Referrer-Policy', weight: 15 },
    { key: 'permissions-policy', label: 'Permissions-Policy', weight: 10 },
  ];

  let secScore = 0;
  const securityHeaders = secSpecs.map((s) => {
    const val = hdrs.get(s.key);
    const present = Boolean(val);
    if (present) secScore += s.weight;
    return {
      header: s.key,
      label: s.label,
      present,
      value: val ? val.slice(0, 140) : null,
      weight: s.weight,
    };
  });

  // SEO extraction
  const matchOne = (rx) => {
    const m = html.match(rx);
    return m ? m[1].trim() : null;
  };
  const title = matchOne(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const description = matchOne(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)
    || matchOne(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
  const canonical = matchOne(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
    || matchOne(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  const ogTitle = matchOne(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const ogImage = matchOne(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  const lang = matchOne(/<html[^>]+lang=["']([^"']+)["']/i);
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;

  // Parallel checks: robots.txt, sitemap, and DNS via Cloudflare DoH
  const [robotsOk, sitemapIdxOk, sitemapXmlOk, dnsA, dnsAAAA, dnsMX, dnsTXT, dnsDMARC, dnsCAA] = await Promise.all([
    fetch(`${origin}/robots.txt`, { method: 'GET' }).then((r) => r.ok).catch(() => false),
    fetch(`${origin}/sitemap-index.xml`, { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
    fetch(`${origin}/sitemap.xml`, { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
    dohQuery(host, 'A'),
    dohQuery(host, 'AAAA'),
    dohQuery(apex, 'MX'),
    dohQuery(apex, 'TXT'),
    dohQuery(`_dmarc.${apex}`, 'TXT'),
    dohQuery(apex, 'CAA'),
  ]);

  const txtRecords = (dnsTXT.Answer || []).map((a) => String(a.data || '').replace(/^"|"$/g, ''));
  const dmarcRecords = (dnsDMARC.Answer || []).map((a) => String(a.data || '').replace(/^"|"$/g, ''));
  const spf = txtRecords.find((t) => t.toLowerCase().includes('v=spf1')) || null;
  const dmarc = dmarcRecords.find((t) => t.toLowerCase().includes('v=dmarc1')) || null;
  const caa = (dnsCAA.Answer || []).map((a) => String(a.data || ''));

  const result = {
    ok: true,
    checkedAt: new Date().toISOString(),
    targetUrl,
    finalUrl: pageRes.url,
    host,
    apexDomain: apex,
    http: {
      status: pageRes.status,
      https: pageRes.url.startsWith('https://'),
      ttfbMs,
      server: hdrs.get('server') || 'Tidak diumumkan',
      cacheControl: hdrs.get('cache-control') || 'Tidak diset',
      contentEncoding: hdrs.get('content-encoding') || 'none',
    },
    security: {
      score: secScore,
      headers: securityHeaders,
    },
    dns: {
      dnssec: Boolean(dnsA.AD),
      ipv4Count: (dnsA.Answer || []).filter((a) => a.type === 1).length,
      ipv6Count: (dnsAAAA.Answer || []).filter((a) => a.type === 28).length,
      mxCount: (dnsMX.Answer || []).filter((a) => a.type === 15).length,
      spfPresent: Boolean(spf),
      spf: spf ? spf.slice(0, 120) : null,
      dmarcPresent: Boolean(dmarc),
      dmarc: dmarc ? dmarc.slice(0, 120) : null,
      caaPresent: caa.length > 0,
    },
    seo: {
      title,
      titleLength: title ? title.length : 0,
      description,
      descriptionLength: description ? description.length : 0,
      canonical,
      ogTitlePresent: Boolean(ogTitle),
      ogImagePresent: Boolean(ogImage),
      lang,
      hasViewport,
      h1Count,
      robotsTxt: robotsOk,
      sitemap: sitemapIdxOk || sitemapXmlOk,
    },
  };

  return Response.json(result, {
    headers: {
      'Cache-Control': 'public, max-age=120, s-maxage=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

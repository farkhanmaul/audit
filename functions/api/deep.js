import { normalizeAndValidateUrl, assertPublicDns, withEdgeCache } from './_guard.js';

async function fetchRdap(apex) {
  const urls = apex.endsWith('.id')
    ? [`https://rdap.pandi.id/rdap/domain/${encodeURIComponent(apex)}`, `https://rdap.org/domain/${encodeURIComponent(apex)}`]
    : [`https://rdap.org/domain/${encodeURIComponent(apex)}`];
  for (const url of urls) {
    const src = url.includes('pandi.id') ? 'PANDI RDAP' : 'rdap.org';
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: { Accept: 'application/rdap+json, application/json', 'User-Agent': 'Mozilla/5.0 (compatible; AuditWeb/2.0; +https://audit.farkhanmaul.id)' },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const d = await res.json();
      const events = d.events || [];
      const findEv = (act) => events.find((e) => e.eventAction === act)?.eventDate || null;
      const regDate = findEv('registration');
      const expDate = findEv('expiration');
      const updDate = findEv('last changed') || findEv('last update of RDAP database');

      let registrar = null;
      for (const ent of d.entities || []) {
        if ((ent.roles || []).includes('registrar')) {
          const vcard = ent.vcardArray?.[1] || [];
          const fn = vcard.find((row) => row[0] === 'fn');
          registrar = fn?.[3] || ent.handle || null;
          break;
        }
      }

      const daysToExpiry = expDate ? Math.ceil((new Date(expDate).getTime() - Date.now()) / 86400000) : null;
      return {
        available: true,
        source: src,
        domain: d.ldhName || apex,
        registrar,
        registeredAt: regDate,
        expiresAt: expDate,
        updatedAt: updDate,
        daysToExpiry,
        status: (d.status || []).slice(0, 6),
        nameservers: (d.nameservers || []).map((n) => n.ldhName).filter(Boolean).slice(0, 6),
      };
    } catch {
      // try next fallback
    }
  }
  return { available: false, source: apex.endsWith('.id') ? 'PANDI RDAP' : 'rdap.org' };
}

async function fetchCrtSh(apex) {
  // Primary: SSLMate CertSpotter (fast, edge-friendly JSON CT API) -> fallback: crt.sh
  try {
    const cs = await fetch(
      `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(apex)}&include_subdomains=true&expand=dns_names&expand=issuer`,
      { headers: { 'User-Agent': 'AuditWeb/2.0' }, signal: AbortSignal.timeout(7000) }
    );
    if (cs.ok) {
      const list = await cs.json();
      if (Array.isArray(list) && list.length) {
        const now = Date.now();
        const sorted = list
          .filter((c) => c.not_after)
          .sort((a, b) => new Date(b.not_before || 0).getTime() - new Date(a.not_before || 0).getTime());
        const active = sorted.find((c) => new Date(c.not_after).getTime() > now) || sorted[0];
        const subs = new Set();
        for (const c of list) {
          for (const n of c.dns_names || []) {
            const clean = String(n).trim().toLowerCase().replace(/^\*\./, '');
            if (clean && clean.endsWith(apex) && !clean.includes(' ')) subs.add(clean);
          }
        }
        const daysLeft = active?.not_after
          ? Math.ceil((new Date(active.not_after).getTime() - now) / 86400000)
          : null;
        return {
          available: true,
          source: 'CertSpotter CT',
          totalCertsSeen: list.length,
          latestCert: active
            ? {
                issuer: active.issuer?.friendly_name || active.issuer?.name || 'Unknown',
                commonName: active.dns_names?.[0] || apex,
                notBefore: active.not_before,
                notAfter: active.not_after,
                daysRemaining: daysLeft,
              }
            : null,
          subdomainsCount: subs.size,
          subdomains: [...subs].sort().slice(0, 25),
        };
      }
    }
  } catch {
    // fallback to crt.sh
  }

  try {
    const res = await fetch(`https://crt.sh/?q=${encodeURIComponent(apex)}&output=json`, {
      headers: { 'User-Agent': 'AuditWeb/2.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { available: false };
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) return { available: false };

    const now = Date.now();
    const sorted = list
      .filter((c) => c.not_after)
      .sort((a, b) => new Date(b.not_before || 0).getTime() - new Date(a.not_before || 0).getTime());

    const active = sorted.find((c) => new Date(c.not_after).getTime() > now) || sorted[0];
    const subs = new Set();
    for (const c of list.slice(0, 250)) {
      const names = String(c.name_value || '').split('\n');
      for (const n of names) {
        const clean = n.trim().toLowerCase().replace(/^\*\./, '');
        if (clean && clean.endsWith(apex) && !clean.includes(' ')) subs.add(clean);
      }
    }

    const daysLeft = active?.not_after
      ? Math.ceil((new Date(active.not_after).getTime() - now) / 86400000)
      : null;

    return {
      available: true,
      source: 'crt.sh',
      totalCertsSeen: list.length,
      latestCert: active
        ? {
            issuer: (active.issuer_name || '').match(/O=([^,]+)/)?.[1] || active.issuer_name || 'Unknown',
            commonName: active.common_name || apex,
            notBefore: active.not_before,
            notAfter: active.not_after,
            daysRemaining: daysLeft,
          }
        : null,
      subdomainsCount: subs.size,
      subdomains: [...subs].sort().slice(0, 25),
    };
  } catch {
    return { available: false };
  }
}

async function fetchMozillaObservatory(host) {
  try {
    const res = await fetch(`https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${encodeURIComponent(host)}`, {
      method: 'POST',
      headers: { 'User-Agent': 'AuditWeb/2.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { available: false };
    const d = await res.json();
    if (!d?.grade) return { available: false };
    return {
      available: true,
      grade: d.grade,
      score: d.score,
      testsPassed: d.tests_passed,
      testsQuantity: d.tests_quantity,
      detailsUrl: d.details_url || `https://developer.mozilla.org/en-US/observatory/analyze?host=${encodeURIComponent(host)}`,
    };
  } catch {
    return { available: false };
  }
}

async function fetchW3cValidator(targetUrl) {
  try {
    const pageRes = await fetch(targetUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'AuditWeb/2.0 (+https://audit.farkhanmaul.id)' },
      signal: AbortSignal.timeout(5000),
    });
    if (!pageRes.ok) return { available: false };
    const html = (await pageRes.text()).slice(0, 200000);
    const res = await fetch('https://validator.w3.org/nu/?out=json', {
      method: 'POST',
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'User-Agent': 'Mozilla/5.0 (compatible; AuditWeb/2.0; +https://audit.farkhanmaul.id)',
      },
      body: html,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { available: false };
    const d = await res.json();
    const msgs = d.messages || [];
    const errors = msgs.filter((m) => m.type === 'error');
    const warnings = msgs.filter((m) => m.type === 'info' && m.subType === 'warning');
    return {
      available: true,
      errorCount: errors.length,
      warningCount: warnings.length,
      samples: [...errors.slice(0, 4), ...warnings.slice(0, 2)].map((m) => ({
        type: m.type === 'error' ? 'error' : 'warning',
        line: m.lastLine || null,
        message: String(m.message || '').slice(0, 140),
      })),
    };
  } catch {
    return { available: false };
  }
}

async function fetchNetworkIntel(ip, env) {
  if (!ip) return { available: false };
  const [ripeRes, shodanRes, ipinfoRes] = await Promise.all([
    fetch(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`https://internetdb.shodan.io/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    env.IPINFO_TOKEN
      ? fetch(`https://api.ipinfo.io/lite/${encodeURIComponent(ip)}?token=${encodeURIComponent(env.IPINFO_TOKEN)}`, {
          signal: AbortSignal.timeout(5000),
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const asnObj = ripeRes?.data?.asns?.[0] || null;
  return {
    available: true,
    ip,
    asn: ipinfoRes?.asn || (asnObj ? `AS${asnObj.asn}` : null),
    org: ipinfoRes?.as_name || asnObj?.holder || null,
    country: ipinfoRes?.country || null,
    prefix: ripeRes?.data?.resource || null,
    openPorts: Array.isArray(shodanRes?.ports) ? shodanRes.ports : [],
    cpes: Array.isArray(shodanRes?.cpes) ? shodanRes.cpes.slice(0, 6) : [],
    vulns: Array.isArray(shodanRes?.vulns) ? shodanRes.vulns.slice(0, 8) : [],
    tags: Array.isArray(shodanRes?.tags) ? shodanRes.tags.slice(0, 6) : [],
  };
}

async function fetchReputation(host, apex, targetUrl, env) {
  const [greenRes, urlhausRes, safeRes, vtRes] = await Promise.all([
    fetch(`https://api.thegreenwebfoundation.org/api/v3/greencheck/${encodeURIComponent(host)}`, {
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch('https://urlhaus-api.abuse.ch/v1/host/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `host=${encodeURIComponent(host)}`,
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    env.PAGESPEED_API_KEY
      ? fetch(`https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(env.PAGESPEED_API_KEY)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client: { clientId: 'auditweb', clientVersion: '2.0' },
            threatInfo: {
              threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
              platformTypes: ['ANY_PLATFORM'],
              threatEntryTypes: ['URL'],
              threatEntries: [{ url: targetUrl }],
            },
          }),
          signal: AbortSignal.timeout(5000),
        })
          .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }))
          .catch(() => null)
      : Promise.resolve(null),
    env.VIRUSTOTAL_API_KEY
      ? fetch(`https://www.virustotal.com/api/v3/domains/${encodeURIComponent(apex)}`, {
          headers: { 'x-apikey': env.VIRUSTOTAL_API_KEY },
          signal: AbortSignal.timeout(5000),
        })
          .then(async (r) => (r.ok ? await r.json().catch(() => null) : null))
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  let safeBrowsing = { status: 'not_configured', matches: [] };
  if (safeRes?.status === 200) {
    safeBrowsing = {
      status: safeRes.data?.matches?.length ? 'unsafe' : 'clean',
      matches: (safeRes.data?.matches || []).map((m) => m.threatType),
    };
  } else if (safeRes?.status === 403) {
    safeBrowsing = { status: 'api_disabled_in_gcp', matches: [] };
  }

  let virustotal = { status: env.VIRUSTOTAL_API_KEY ? 'unavailable' : 'not_configured' };
  const vtStats = vtRes?.data?.attributes?.last_analysis_stats;
  if (vtStats) {
    const malicious = Number(vtStats.malicious || 0);
    const suspicious = Number(vtStats.suspicious || 0);
    const harmless = Number(vtStats.harmless || 0);
    const undetected = Number(vtStats.undetected || 0);
    virustotal = {
      status: malicious > 0 ? 'malicious' : suspicious > 0 ? 'suspicious' : 'clean',
      malicious,
      suspicious,
      harmless,
      totalEngines: malicious + suspicious + harmless + undetected,
      reputation: vtRes?.data?.attributes?.reputation ?? 0,
    };
  }

  return {
    greenHosting: greenRes ? { green: Boolean(greenRes.green), hostedBy: greenRes.hosted_by || null } : null,
    urlhaus: urlhausRes
      ? {
          status: urlhausRes.query_status === 'ok' ? 'listed' : 'clean',
          urlsCount: Number(urlhausRes.url_count || 0),
        }
      : { status: 'unavailable', urlsCount: 0 },
    safeBrowsing,
    virustotal,
  };
}

async function fetchCrux(origin, env) {
  if (!env.PAGESPEED_API_KEY) return { status: 'not_configured' };
  try {
    const res = await fetch(`https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(env.PAGESPEED_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin }),
      signal: AbortSignal.timeout(5000),
    });
    const d = await res.json().catch(() => null);
    if (res.status === 403) return { status: 'api_disabled_in_gcp' };
    if (res.status === 404 || !d?.record) return { status: 'no_field_data' };
    const m = d.record.metrics || {};
    return {
      status: 'ok',
      lcpMs: m.largest_contentful_paint?.percentiles?.p75 ?? null,
      inpMs: m.interaction_to_next_paint?.percentiles?.p75 ?? null,
      cls: m.cumulative_layout_shift?.percentiles?.p75 ?? null,
      fcpMs: m.first_contentful_paint?.percentiles?.p75 ?? null,
    };
  } catch {
    return { status: 'unavailable' };
  }
}

async function fetchSslLabsCached(host) {
  try {
    const res = await fetch(
      `https://api.ssllabs.com/api/v3/analyze?host=${encodeURIComponent(host)}&fromCache=on&maxAge=72&all=done`,
      { headers: { 'User-Agent': 'AuditWeb/2.0' }, signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return { status: 'unavailable' };
    const d = await res.json();
    const ep = d.endpoints?.[0];
    if (d.status === 'READY' && ep?.grade) {
      return {
        status: 'ready',
        grade: ep.grade,
        hasWarnings: Boolean(ep.hasWarnings),
        protocols: (ep.details?.protocols || []).map((p) => `${p.name} ${p.version}`),
        reportUrl: `https://www.ssllabs.com/ssltest/analyze.html?d=${encodeURIComponent(host)}`,
      };
    }
    return {
      status: 'not_cached',
      reportUrl: `https://www.ssllabs.com/ssltest/analyze.html?d=${encodeURIComponent(host)}`,
    };
  } catch {
    return {
      status: 'unavailable',
      reportUrl: `https://www.ssllabs.com/ssltest/analyze.html?d=${encodeURIComponent(host)}`,
    };
  }
}

export async function onRequestGet(context) {
  const incoming = new URL(context.request.url);
  const check = normalizeAndValidateUrl(incoming.searchParams.get('url'));
  if (!check.ok) {
    return Response.json({ ok: false, error: check.error }, { status: 400 });
  }

  const cacheKey = `https://auditweb-cache.local/v5/deep?url=${encodeURIComponent(check.url)}`;
  return withEdgeCache(context, cacheKey, 1800, async () => {
    const dnsGuard = await assertPublicDns(check.host);
    if (!dnsGuard.ok) {
      return { ok: false, _httpStatus: 400, error: dnsGuard.error };
    }
    const primaryIp = dnsGuard.ips[0] || null;

    // Respect Cloudflare Workers 6-simultaneous-outbound-connections limit via 2 waves
    const [rdap, ct, observatory, w3c] = await Promise.all([
      fetchRdap(check.apex),
      fetchCrtSh(check.apex),
      fetchMozillaObservatory(check.host),
      fetchW3cValidator(check.url),
    ]);

    const [network, reputation, crux, ssllabs] = await Promise.all([
      fetchNetworkIntel(primaryIp, context.env),
      fetchReputation(check.host, check.apex, check.url, context.env),
      fetchCrux(check.origin, context.env),
      fetchSslLabsCached(check.host),
    ]);

    return {
      ok: true,
      host: check.host,
      apex: check.apex,
      rdap,
      ct,
      observatory,
      w3c,
      network,
      reputation,
      crux,
      ssllabs,
    };
  });
}

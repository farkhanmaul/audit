const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const TWO_LEVEL_TLDS = new Set([
  'co.id', 'or.id', 'go.id', 'ac.id', 'sch.id', 'web.id', 'my.id', 'biz.id', 'net.id',
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.jp', 'com.sg', 'com.my', 'co.nz',
]);

export function isPrivateIp(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return true;
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function normalizeAndValidateUrl(raw) {
  if (!raw || typeof raw !== 'string') {
    return { ok: false, error: 'URL atau domain wajib diisi.' };
  }
  let trimmed = raw.trim();
  if (trimmed.length > 512) {
    return { ok: false, error: 'URL terlalu panjang (maksimal 512 karakter).' };
  }
  if (!/^https?:\/\//i.test(trimmed)) trimmed = `https://${trimmed}`;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Format URL tidak valid.' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, error: 'Hanya protokol http/https yang diizinkan.' };
  }
  if (u.username || u.password) {
    return { ok: false, error: 'URL tidak boleh menyertakan kredensial (user:pass).' };
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !host ||
    !host.includes('.') ||
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.arpa') ||
    host.endsWith('.lan') ||
    host.includes(':') ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
    /^[0-9]+$/.test(host) ||
    !/^[a-z0-9.-]+$/.test(host)
  ) {
    return { ok: false, error: 'Hanya domain publik yang diizinkan (IP/localhost/metadata diblokir demi keamanan SSRF).' };
  }
  return { ok: true, url: u.toString(), host, origin: u.origin, apex: rootDomain(host) };
}

export function rootDomain(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  if (TWO_LEVEL_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export async function dohQuery(name, type) {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}&do=1`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { AD: false, Answer: [] };
    return await res.json();
  } catch {
    return { AD: false, Answer: [] };
  }
}

export async function assertPublicDns(host) {
  const aRec = await dohQuery(host, 'A');
  const ips = (aRec.Answer || []).filter((r) => r.type === 1).map((r) => r.data);
  if (ips.some((ip) => isPrivateIp(ip))) {
    return { ok: false, ips, error: 'Domain mengarah ke alamat IP privat/internal (diblokir proteksi DNS rebinding).' };
  }
  return { ok: true, ips };
}

export async function safeFetch(startUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    maxRedirects = 5,
    timeoutMs = 8000,
    maxBytes = 250000,
    readBody = true,
  } = options;

  let current = startUrl;
  const chain = [];
  const t0 = Date.now();
  let lastRes = null;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = normalizeAndValidateUrl(current);
    if (!check.ok) {
      return { ok: false, error: check.error, chain, ttfbMs: Date.now() - t0 };
    }
    const res = await fetch(check.url, {
      method,
      redirect: 'manual',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    chain.push({ status: res.status, url: check.url });
    lastRes = res;

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) break;
      try {
        current = new URL(loc, check.url).toString();
      } catch {
        break;
      }
      continue;
    }
    break;
  }

  const ttfbMs = Date.now() - t0;
  let body = '';
  let byteLength = 0;

  if (readBody && lastRes) {
    try {
      const buf = await lastRes.arrayBuffer();
      byteLength = buf.byteLength;
      const slice = buf.byteLength > maxBytes ? buf.slice(0, maxBytes) : buf;
      body = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    } catch {
      body = '';
    }
  }

  return {
    ok: Boolean(lastRes),
    response: lastRes,
    finalUrl: chain[chain.length - 1]?.url || startUrl,
    chain,
    ttfbMs,
    body,
    byteLength,
  };
}

export async function withEdgeCache(context, cacheKeyUrl, ttlSeconds, fetcher) {
  const cache = caches.default;
  const key = new Request(cacheKeyUrl);
  const hit = await cache.match(key);
  if (hit) {
    const r = new Response(hit.body, hit);
    r.headers.set('X-Cache', 'HIT');
    return r;
  }

  const data = await fetcher();
  const status = data?._httpStatus || 200;
  if (data && '_httpStatus' in data) delete data._httpStatus;

  const res = Response.json(data, {
    status,
    headers: {
      'Cache-Control': status === 200 ? `public, max-age=120, s-maxage=${ttlSeconds}` : 'no-store',
      'X-Cache': 'MISS',
      'X-Content-Type-Options': 'nosniff',
    },
  });

  if (status === 200 && data?.ok) {
    context.waitUntil(cache.put(key, res.clone()));
  }
  return res;
}

import { normalizeAndValidateUrl, assertPublicDns, safeFetch, withEdgeCache } from './_guard.js';

const AI_AND_SEARCH_BOTS = [
  { name: 'Googlebot', category: 'Search', ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
  { name: 'Bingbot', category: 'Search', ua: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' },
  { name: 'GPTBot', category: 'AI Crawler', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' },
  { name: 'OAI-SearchBot', category: 'AI Search', ua: 'OAI-SearchBot/1.0; +https://openai.com/searchbot' },
  { name: 'ClaudeBot', category: 'AI Crawler', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)' },
  { name: 'Claude-SearchBot', category: 'AI Search', ua: 'Claude-SearchBot/1.0' },
  { name: 'PerplexityBot', category: 'AI Search', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0)' },
  { name: 'Google-Extended', category: 'AI Training', ua: 'Google-Extended' },
  { name: 'Bytespider', category: 'AI Crawler', ua: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider)' },
  { name: 'Amazonbot', category: 'AI Crawler', ua: 'Mozilla/5.0 (compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)' },
];

function parseRobotsForBots(robotsText) {
  const groups = [];
  let current = null;
  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(val.toLowerCase());
    } else if ((key === 'disallow' || key === 'allow') && current) {
      current.rules.push({ type: key, path: val });
    }
  }

  return AI_AND_SEARCH_BOTS.map((bot) => {
    const botLc = bot.name.toLowerCase();
    const exact = groups.filter((g) => g.agents.includes(botLc));
    const wild = groups.filter((g) => g.agents.includes('*'));
    const chosen = exact.length ? exact : wild;
    const rules = chosen.flatMap((g) => g.rules);

    const rootDisallow = rules.some((r) => r.type === 'disallow' && r.path === '/');
    const rootAllow = rules.some((r) => r.type === 'allow' && r.path === '/');
    const partialDisallows = rules.filter((r) => r.type === 'disallow' && r.path && r.path !== '/').map((r) => r.path);

    let verdict = 'allowed';
    if (rootDisallow && !rootAllow) verdict = 'blocked';
    else if (partialDisallows.length > 0) verdict = 'partial';

    return {
      bot: bot.name,
      category: bot.category,
      matchedGroup: exact.length ? bot.name : wild.length ? '*' : 'none',
      verdict,
      partialDisallows: partialDisallows.slice(0, 5),
    };
  });
}

async function probeBotUa(url, name, ua) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': ua, Accept: 'text/html,application/json,*/*;q=0.8' },
      signal: AbortSignal.timeout(6000),
    });
    return {
      bot: name,
      status: res.status,
      latencyMs: Date.now() - t0,
      blocked: res.status === 401 || res.status === 403 || res.status === 429 || res.status === 451,
      server: res.headers.get('server') || null,
      cfMitigated: res.headers.get('cf-mitigated') || null,
    };
  } catch (err) {
    return { bot: name, status: 0, latencyMs: Date.now() - t0, blocked: false, error: String(err?.message || 'timeout') };
  }
}

export async function onRequestGet(context) {
  const incoming = new URL(context.request.url);
  const check = normalizeAndValidateUrl(incoming.searchParams.get('url'));
  if (!check.ok) {
    return Response.json({ ok: false, error: check.error }, { status: 400 });
  }

  const mode = incoming.searchParams.get('mode') === 'endpoint' ? 'endpoint' : 'crawler';
  const cacheKey = `https://auditweb-cache.local/v2/bot?mode=${mode}&url=${encodeURIComponent(check.url)}`;

  return withEdgeCache(context, cacheKey, 300, async () => {
    const dnsGuard = await assertPublicDns(check.host);
    if (!dnsGuard.ok) {
      return { ok: false, _httpStatus: 400, error: dnsGuard.error };
    }

    // 1. robots.txt matrix
    let robotsFound = false;
    let robotsText = '';
    try {
      const r = await fetch(`${check.origin}/robots.txt`, {
        headers: { 'User-Agent': 'AuditBot/2.0 (+https://audit.farkhanmaul.id)' },
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        robotsFound = true;
        robotsText = (await r.text()).slice(0, 40000);
      }
    } catch {
      // ignore
    }
    const robotsMatrix = parseRobotsForBots(robotsText);

    // 2. Live bot simulation (Human vs Googlebot, GPTBot, ClaudeBot, Bytespider)
    const simTargets = [
      { name: 'Browser (Baseline)', ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
      AI_AND_SEARCH_BOTS[0], // Googlebot
      AI_AND_SEARCH_BOTS[2], // GPTBot
      AI_AND_SEARCH_BOTS[4], // ClaudeBot
      AI_AND_SEARCH_BOTS[8], // Bytespider
    ];
    const simulations = await Promise.all(simTargets.map((b) => probeBotUa(check.url, b.name, b.ua)));

    // 3. API / Webhook endpoint inspection (GET + OPTIONS CORS + Rate-limit + OpenAPI/GraphQL discovery)
    const [getProbe, optProbe, openapiChecks] = await Promise.all([
      safeFetch(check.url, {
        method: 'GET',
        headers: { 'User-Agent': 'AuditBot/2.0 (+https://audit.farkhanmaul.id)', Accept: 'application/json, */*;q=0.5' },
        maxBytes: 120000,
      }),
      fetch(check.url, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://audit.farkhanmaul.id',
          'Access-Control-Request-Method': 'POST',
          'User-Agent': 'AuditBot/2.0',
        },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null),
      Promise.all(
        ['/openapi.json', '/swagger.json', '/api/openapi.json', '/docs', '/graphql'].map(async (p) => {
          try {
            const r = await fetch(`${check.origin}${p}`, {
              method: 'GET',
              redirect: 'manual',
              headers: { 'User-Agent': 'AuditBot/2.0' },
              signal: AbortSignal.timeout(4000),
            });
            const ct = (r.headers.get('content-type') || '').toLowerCase();
            const exists = r.status === 200 || (p === '/graphql' && (r.status === 400 || r.status === 405));
            return { path: p, status: r.status, contentType: ct.split(';')[0] || null, detected: exists };
          } catch {
            return { path: p, status: 0, contentType: null, detected: false };
          }
        })
      ),
    ]);

    const resHdrs = getProbe.response?.headers;
    const optHdrs = optProbe?.headers;
    const ct = resHdrs?.get('content-type') || '';
    let jsonValid = null;
    let jsonTopKeys = [];
    if (ct.includes('json') || getProbe.body.trim().startsWith('{') || getProbe.body.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(getProbe.body);
        jsonValid = true;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          jsonTopKeys = Object.keys(parsed).slice(0, 12);
        }
      } catch {
        jsonValid = false;
      }
    }

    const rateLimitHeaders = {};
    if (resHdrs) {
      for (const k of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'ratelimit-limit', 'ratelimit-remaining', 'retry-after']) {
        const v = resHdrs.get(k);
        if (v) rateLimitHeaders[k] = v;
      }
    }

    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      targetUrl: check.url,
      origin: check.origin,
      robots: {
        found: robotsFound,
        matrix: robotsMatrix,
      },
      simulations,
      endpoint: {
        status: getProbe.response?.status || 0,
        latencyMs: getProbe.ttfbMs,
        contentType: ct.split(';')[0] || 'unknown',
        jsonValid,
        jsonTopKeys,
        cors: {
          optionsStatus: optProbe?.status || 0,
          allowOrigin: optHdrs?.get('access-control-allow-origin') || resHdrs?.get('access-control-allow-origin') || null,
          allowMethods: optHdrs?.get('access-control-allow-methods') || resHdrs?.get('allow') || null,
          allowCredentials: optHdrs?.get('access-control-allow-credentials') || null,
        },
        authHeader: resHdrs?.get('www-authenticate') || null,
        rateLimitHeaders,
        discovery: openapiChecks,
      },
    };
  });
}

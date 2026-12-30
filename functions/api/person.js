import { normalizeAndValidateUrl, assertPublicDns, dohQuery, safeFetch, withEdgeCache } from './_guard.js';

async function fetchGithubProfile(username) {
  if (!username || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(username)) {
    return { checked: false };
  }
  const hdrs = { 'User-Agent': 'AuditPerson/2.0 (+https://audit.farkhanmaul.id)', Accept: 'application/vnd.github+json' };
  try {
    const [uRes, rRes] = await Promise.all([
      fetch(`https://api.github.com/users/${encodeURIComponent(username)}`, { headers: hdrs, signal: AbortSignal.timeout(6000) }),
      fetch(`https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=10`, { headers: hdrs, signal: AbortSignal.timeout(6000) }),
    ]);
    if (!uRes.ok) return { checked: true, found: false, status: uRes.status };
    const u = await uRes.json();
    const repos = rRes.ok ? await rRes.json() : [];
    const ownRepos = Array.isArray(repos) ? repos.filter((r) => !r.fork) : [];
    const totalStars = ownRepos.reduce((s, r) => s + (r.stargazers_count || 0), 0);
    const withLicense = ownRepos.filter((r) => r.license?.spdx_id && r.license.spdx_id !== 'NOASSERTION').length;
    const withDesc = ownRepos.filter((r) => Boolean(r.description)).length;

    return {
      checked: true,
      found: true,
      login: u.login,
      name: u.name,
      bio: u.bio,
      blog: u.blog || null,
      location: u.location || null,
      company: u.company || null,
      publicRepos: u.public_repos,
      followers: u.followers,
      createdAt: u.created_at,
      profileUrl: u.html_url,
      hygiene: {
        sampledRepos: ownRepos.length,
        totalStars,
        withLicense,
        withDescription: withDesc,
      },
    };
  } catch {
    return { checked: true, found: false, error: 'GitHub API tidak merespons' };
  }
}

async function fetchGravatar(emailHash, env) {
  if (!emailHash || !/^[a-f0-9]{64}$/i.test(emailHash)) return { checked: false };
  const hdrs = { 'User-Agent': 'AuditPerson/2.0' };
  if (env.GRAVATAR_API_KEY) hdrs.Authorization = `Bearer ${env.GRAVATAR_API_KEY}`;
  try {
    const res = await fetch(`https://api.gravatar.com/v3/profiles/${emailHash.toLowerCase()}`, {
      headers: hdrs,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { checked: true, found: false };
    const d = await res.json();
    return {
      checked: true,
      found: true,
      displayName: d.display_name || null,
      jobTitle: d.job_title || null,
      location: d.location || null,
      profileUrl: d.profile_url || null,
      verifiedAccounts: (d.verified_accounts || []).map((a) => ({ service: a.service_label, url: a.url })).slice(0, 8),
    };
  } catch {
    return { checked: true, found: false };
  }
}

async function fetchKnowledgeGraph(query, env) {
  if (!query || !env.GOOGLE_KG_API_KEY) return { checked: false };
  try {
    const url = `https://kgsearch.googleapis.com/v1/entities:search?query=${encodeURIComponent(query)}&limit=3&key=${encodeURIComponent(env.GOOGLE_KG_API_KEY)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { checked: true, found: false };
    const d = await res.json();
    const items = (d.itemListElement || []).map((el) => ({
      name: el.result?.name,
      types: el.result?.['@type'] || [],
      description: el.result?.description || null,
      score: Math.round(el.resultScore || 0),
    }));
    return { checked: true, found: items.length > 0, entities: items };
  } catch {
    return { checked: true, found: false };
  }
}

async function fetchSiteFootprint(rawUrl) {
  const check = normalizeAndValidateUrl(rawUrl);
  if (!check.ok) return { checked: false, error: check.error };
  const dnsGuard = await assertPublicDns(check.host);
  if (!dnsGuard.ok) return { checked: true, ok: false, error: dnsGuard.error };

  const [siteRes, txtApex, dmarcRec, crtRes] = await Promise.all([
    safeFetch(check.url, { headers: { 'User-Agent': 'AuditPerson/2.0 (+https://audit.farkhanmaul.id)' }, maxBytes: 200000 }),
    dohQuery(check.apex, 'TXT'),
    dohQuery(`_dmarc.${check.apex}`, 'TXT'),
    fetch(`https://crt.sh/?q=%25.${encodeURIComponent(check.apex)}&output=json`, { signal: AbortSignal.timeout(7000) })
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []),
  ]);

  const html = siteRes.body || '';
  const hasPersonSchema = /"@type"\s*:\s*"Person"/i.test(html);
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
  const relMeLinks = [...html.matchAll(/<a\b[^>]+rel=["'][^"']*\bme\b[^"']*["'][^>]+href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const socialLinks = [...new Set([...html.matchAll(/https?:\/\/(?:www\.)?(?:github\.com|linkedin\.com|x\.com|twitter\.com|instagram\.com|dev\.to|hashnode\.dev)\/[a-zA-Z0-9._/-]+/gi)].map((m) => m[0]))].slice(0, 12);

  const txtVals = (txtApex.Answer || []).map((r) => String(r.data || '').replace(/^"|"$/g, ''));
  const spf = txtVals.some((v) => v.toLowerCase().startsWith('v=spf1'));
  const dmarc = (dmarcRec.Answer || []).some((r) => String(r.data || '').toLowerCase().includes('v=dmarc1'));

  const subs = new Set();
  if (Array.isArray(crtRes)) {
    for (const c of crtRes.slice(0, 200)) {
      for (const n of String(c.name_value || '').split('\n')) {
        const clean = n.trim().toLowerCase().replace(/^\*\./, '');
        if (clean && clean.endsWith(check.apex) && !clean.includes(' ')) subs.add(clean);
      }
    }
  }

  return {
    checked: true,
    ok: siteRes.ok,
    finalUrl: siteRes.finalUrl,
    apex: check.apex,
    title,
    https: (siteRes.finalUrl || '').startsWith('https://'),
    hasPersonSchema,
    relMeLinks: [...new Set(relMeLinks)].slice(0, 8),
    socialLinks,
    emailSecurity: { spf, dmarc },
    subdomainsCount: subs.size,
    subdomains: [...subs].sort().slice(0, 15),
  };
}

export async function onRequestGet(context) {
  const u = new URL(context.request.url);
  const github = (u.searchParams.get('github') || '').trim().replace(/^@/, '');
  const website = (u.searchParams.get('url') || '').trim();
  const emailHash = (u.searchParams.get('emailHash') || '').trim();

  if (!github && !website && !emailHash) {
    return Response.json(
      { ok: false, error: 'Masukkan minimal satu target publik: username GitHub, URL situs pribadi, atau email.' },
      { status: 400 }
    );
  }

  const cacheKey = `https://auditweb-cache.local/v2/person?g=${encodeURIComponent(github)}&u=${encodeURIComponent(website)}&h=${encodeURIComponent(emailHash)}`;
  return withEdgeCache(context, cacheKey, 600, async () => {
    const [ghData, siteData, gravatarData] = await Promise.all([
      fetchGithubProfile(github),
      website ? fetchSiteFootprint(website) : Promise.resolve({ checked: false }),
      fetchGravatar(emailHash, context.env),
    ]);

    const kgQuery = ghData.name || (siteData.title ? siteData.title.split(/[—–|-]/)[0].trim() : '');
    const kgData = kgQuery ? await fetchKnowledgeGraph(kgQuery, context.env) : { checked: false };

    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      privacyNote: 'Hanya memeriksa metadata publik resmi (GitHub API, HTML publik, DNS, crt.sh, Gravatar). Tanpa scraping data sensitif/privat.',
      github: ghData,
      website: siteData,
      gravatar: gravatarData,
      knowledgeGraph: kgData,
    };
  });
}

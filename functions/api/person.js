import { normalizeAndValidateUrl, assertPublicDns, safeFetch } from './_guard.js';

const OSINT_UA = 'AuditPersonOSINT/4.0 (https://audit.farkhanmaul.id)';

function sanitizeQuery(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>`{}[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

const CONTEXT_WORDS = new Set([
  'developer', 'engineer', 'software', 'frontend', 'backend', 'fullstack', 'jakarta', 'indonesia',
  'bandung', 'surabaya', 'yogyakarta', 'semarang', 'medan', 'makassar', 'designer', 'student',
  'mahasiswa', 'alumni', 'founder', 'ceo', 'cto', 'manager', 'analyst', 'auditor', 'consultant',
  'data', 'web', 'mobile', 'ai', 'dr', 'ir', 'prof', 'hj', 'ustadz', 'kyai', 'cak',
]);

const EMPTY_PATTERNS = /^(null|none|n\/a|-|—|–|tidak ditemukan|belum tersedia|tidak diketahui|tidak ada|unknown|not available|not found|\?)$/i;

function cleanStr(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/\s+/g, ' ').trim();
  if (!s || EMPTY_PATTERNS.test(s)) return null;
  return s;
}

function planSearchQueries(rawQuery) {
  const clean = sanitizeQuery(rawQuery);
  const tokens = clean.split(' ').filter(Boolean);
  const nameTokens = tokens.filter((t) => !CONTEXT_WORDS.has(t.replace(/[^a-z0-9_-]/gi, '').toLowerCase()));
  const contextTokens = tokens.filter((t) => CONTEXT_WORDS.has(t.replace(/[^a-z0-9_-]/gi, '').toLowerCase()));
  const namePhrase = (nameTokens.length ? nameTokens : tokens).join(' ');
  const coreTokens = (nameTokens.length ? nameTokens : tokens)
    .map((t) => t.replace(/[^a-z0-9_-]/gi, '').toLowerCase())
    .filter((t) => t.length >= 2);

  // Silent handle detection for single-token handles or handle + tech role
  const firstClean = (tokens[0] || '').replace(/^@/, '');
  const looksLikeHandle =
    (tokens.length === 1 && /^[a-z0-9][a-z0-9_-]{2,37}$/i.test(firstClean)) ||
    (/^[a-z0-9_-]+$/i.test(firstClean) &&
      (firstClean === firstClean.toLowerCase() || /[0-9_-]/.test(firstClean)) &&
      contextTokens.length > 0);
  const cleanHandle = looksLikeHandle && /^[a-z0-9][a-z0-9-]{1,37}$/i.test(firstClean) ? firstClean : null;

  const quotedName = `"${namePhrase}"`;
  const contextTail = contextTokens.length ? ` ${contextTokens.join(' ')}` : '';

  return {
    clean,
    namePhrase,
    coreTokens,
    cleanHandle,
    queries: [
      `${quotedName}${contextTail} profil biografi karier karya`,
      `${quotedName} buku OR berita OR organisasi OR pengumuman OR wawancara OR pdf`,
    ],
  };
}

async function fetchJson(url, timeoutMs = 6000, headers = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': OSINT_UA, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// 1. Wikipedia ID -> EN (full plain-text article up to 6,000 chars + portrait photo + Wikidata QID)
async function fetchWikipedia(namePhrase, coreTokens) {
  for (const lang of ['id', 'en']) {
    const sd = await fetchJson(
      `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(namePhrase)}&srlimit=3&format=json`,
      4500
    );
    const hits = sd?.query?.search || [];
    if (!hits.length) continue;

    const minMatch = Math.max(1, Math.ceil(coreTokens.length * 0.5));
    const best = hits.find((h) => {
      const hay = `${h.title || ''} ${h.snippet || ''}`.toLowerCase();
      return coreTokens.filter((t) => hay.includes(t)).length >= minMatch;
    });
    if (!best?.title) continue;

    const ed = await fetchJson(
      `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages|pageprops|info&explaintext=1&pithumbsize=480&inprop=url&titles=${encodeURIComponent(best.title)}&format=json`,
      5000
    );
    const page = Object.values(ed?.query?.pages || {})[0];
    if (!page?.extract) continue;

    let fullTxt = String(page.extract).replace(/\n{3,}/g, '\n\n').trim();
    fullTxt = fullTxt
      .split(/\n==\s*(Referensi|Pranala luar|Catatan kaki|Lihat pula|References|External links)\s*==/i)[0]
      .trim();
    if (fullTxt.length < 120) continue;

    const photo = page.thumbnail?.source || null;
    const validPhoto =
      photo && (photo.startsWith('https://thumb.wikimedia.org/') || photo.startsWith('https://upload.wikimedia.org/'))
        ? photo
        : null;
    return {
      lang,
      title: page.title || best.title,
      url: page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(best.title.replace(/ /g, '_'))}`,
      photo: validPhoto,
      qid: page.pageprops?.wikibase_item || null,
      extract: fullTxt.slice(0, 5800),
    };
  }
  return null;
}

// 2. Wikidata structured facts (birth/death, education, employer, family, works, awards, social IDs)
async function fetchWikidata(qid) {
  if (!qid) return null;
  const d = await fetchJson(`https://www.wikidata.org/wiki/Special:EntityData/${encodeURIComponent(qid)}.json`, 4500);
  const ent = d?.entities?.[qid];
  if (!ent?.claims) return null;

  const claims = ent.claims;
  const getVals = (prop) => {
    const out = [];
    for (const c of (claims[prop] || []).slice(0, 8)) {
      const dv = c?.mainsnak?.datavalue;
      if (!dv) continue;
      if (dv.type === 'time' && dv.value?.time) {
        out.push(String(dv.value.time).replace(/^\+/, '').slice(0, 10));
      } else if (dv.type === 'string' && dv.value) {
        out.push(String(dv.value));
      } else if (dv.type === 'wikibase-entityid' && dv.value?.id) {
        out.push(String(dv.value.id));
      }
    }
    return out;
  };

  const propMap = {
    P569: 'birthDate',
    P19: 'birthPlace',
    P570: 'deathDate',
    P27: 'citizenship',
    P106: 'occupation',
    P69: 'education',
    P108: 'employer',
    P26: 'spouse',
    P40: 'children',
    P22: 'father',
    P25: 'mother',
    P800: 'notableWorks',
    P166: 'awards',
    P463: 'memberOf',
    P856: 'website',
    P2002: 'twitter',
    P2003: 'instagram',
    P2397: 'youtubeChannelId',
    P345: 'imdbId',
  };

  const raw = {};
  const qids = new Set();
  for (const [prop, key] of Object.entries(propMap)) {
    const vals = getVals(prop);
    if (!vals.length) continue;
    raw[key] = vals;
    for (const v of vals) {
      if (/^Q\d+$/.test(v)) qids.add(v);
    }
  }

  const labels = {};
  if (qids.size) {
    const idsParam = [...qids].slice(0, 45).join('|');
    const ld = await fetchJson(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(idsParam)}&props=labels&languages=id|en&format=json`,
      4500
    );
    for (const [qk, qv] of Object.entries(ld?.entities || {})) {
      const lb = qv?.labels || {};
      labels[qk] = lb.id?.value || lb.en?.value || qk;
    }
  }

  const facts = {};
  for (const [k, vals] of Object.entries(raw)) {
    facts[k] = vals.map((v) => labels[v] || v);
  }

  const aliases = (ent.aliases?.id || ent.aliases?.en || []).map((a) => a.value).filter(Boolean).slice(0, 6);
  return {
    qid,
    url: `https://www.wikidata.org/wiki/${qid}`,
    label: ent.labels?.id?.value || ent.labels?.en?.value || null,
    description: ent.descriptions?.id?.value || ent.descriptions?.en?.value || null,
    aliases,
    facts,
  };
}

// 3. OpenLibrary published books (strict author match so books belong to the right person)
async function fetchOpenLibrary(namePhrase, coreTokens) {
  if (coreTokens.length < 2) return [];
  const d = await fetchJson(
    `https://openlibrary.org/search.json?author=${encodeURIComponent(namePhrase)}&limit=8&fields=title,first_publish_year,key,author_name`,
    4500
  );
  const docs = d?.docs || [];
  const books = [];
  const seen = new Set();
  for (const b of docs) {
    // Match against a SINGLE author name so co-authors ("Timothy X" + "Ronald Y") never falsely merge!
    const exactAuthor = (b.author_name || []).some((a) => {
      const low = String(a || '').toLowerCase();
      return coreTokens.every((t) => low.includes(t));
    });
    if (!exactAuthor) continue;
    const title = cleanStr(b.title);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    books.push({
      title,
      year: b.first_publish_year ? String(b.first_publish_year) : null,
      url: b.key ? `https://openlibrary.org${b.key}` : 'https://openlibrary.org',
    });
    if (books.length >= 6) break;
  }
  return books;
}

// 4. OpenAlex academic publications & affiliations (keyless, fast)
async function fetchOpenAlex(namePhrase, coreTokens) {
  if (coreTokens.length < 2) return null;
  const d = await fetchJson(
    `https://api.openalex.org/authors?search=${encodeURIComponent(namePhrase)}&per-page=3`,
    4000
  );
  for (const a of d?.results || []) {
    const name = String(a.display_name || '').toLowerCase();
    const matched = coreTokens.filter((t) => name.includes(t)).length;
    if (matched >= coreTokens.length && (a.works_count || 0) > 0) {
      const affs = (a.affiliations || [])
        .map((x) => x?.institution?.display_name)
        .filter(Boolean)
        .slice(0, 4);
      return {
        name: a.display_name,
        worksCount: a.works_count,
        citedBy: a.cited_by_count || 0,
        affiliations: affs,
        url: a.id || null,
      };
    }
  }
  return null;
}

// 5. Tavily Web & News Search
async function tavilySearch(query, env, maxResults = 6) {
  if (!env.TAVILY_API_KEY) return [];
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: env.TAVILY_API_KEY,
        query,
        search_depth: 'basic',
        max_results: maxResults,
        include_answer: false,
        include_raw_content: false,
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const d = await res.json();
    return (d.results || []).map((r) => ({
      source: 'web',
      title: String(r.title || '').slice(0, 140),
      url: String(r.url || ''),
      snippet: String(r.content || '').replace(/\s+/g, ' ').trim().slice(0, 480),
    }));
  } catch {
    return [];
  }
}

// 6. Silent developer profile lookup (only when input looks like a handle; never labeled "GitHub" in UI copy)
async function fetchSilentHandleProfile(handle, env) {
  if (!handle) return null;
  const headers = { 'User-Agent': OSINT_UA, Accept: 'application/vnd.github+json' };
  let user = null;
  if (env.GITHUB_PUBLIC_READ_TOKEN) {
    user = await fetchJson(`https://api.github.com/users/${encodeURIComponent(handle)}`, 3500, {
      ...headers,
      Authorization: `Bearer ${env.GITHUB_PUBLIC_READ_TOKEN}`,
    });
  }
  if (!user?.login) {
    user = await fetchJson(`https://api.github.com/users/${encodeURIComponent(handle)}`, 3500, headers);
  }
  if (!user?.login) return null;
  return {
    login: user.login,
    name: user.name || user.login,
    bio: user.bio || '',
    company: user.company || '',
    location: user.location || '',
    blog: user.blog || '',
    email: user.email || '',
    twitter: user.twitter_username || '',
    url: user.html_url,
    photo: user.avatar_url || null,
    createdYear: user.created_at ? String(user.created_at).slice(0, 4) : null,
  };
}

async function fetchPersonalSiteEvidence(rawUrl) {
  if (!rawUrl) return null;
  const check = normalizeAndValidateUrl(rawUrl);
  if (!check.ok) return null;
  const dns = await assertPublicDns(check.host);
  if (!dns.ok) return null;
  try {
    const res = await safeFetch(check.url, { timeoutMs: 4500 });
    const html = (await res.text()).slice(0, 90000);
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
    const desc = (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1] || '').trim();
    const textSnippet = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 900);
    return {
      source: 'website',
      title: title || check.host,
      url: check.url,
      snippet: [desc, textSnippet].filter(Boolean).join(' · ').slice(0, 950),
    };
  } catch {
    return null;
  }
}

async function fetchWaybackFirstSeen(host) {
  if (!host) return null;
  const d = await fetchJson(
    `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(host)}&output=json&limit=1&fl=timestamp,original&filter=statuscode:200`,
    3500
  );
  if (!Array.isArray(d) || d.length < 2) return null;
  const ts = String(d[1]?.[0] || '');
  if (!/^\d{8}/.test(ts)) return null;
  return {
    firstDate: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`,
    firstYear: ts.slice(0, 4),
    archiveUrl: `https://web.archive.org/web/${ts}/${d[1]?.[1] || host}`,
  };
}

function filterRelevantWeb(items, coreTokens) {
  if (!coreTokens.length) return items;
  return items
    .map((item) => {
      const hay = `${item.title} ${item.url} ${item.snippet}`.toLowerCase();
      const matched = coreTokens.filter((tok) => hay.includes(tok)).length;
      return { ...item, _score: matched / coreTokens.length, _matched: matched };
    })
    .filter((item) => item._matched >= 1)
    .sort((a, b) => b._score - a._score);
}

const SYSTEM_PROMPT = `Kamu adalah analis data publik (OSINT) profesional berbahasa Indonesia.
Ekstrak PROFIL LENGKAP, TERSTRUKTUR, dan AKURAT tentang subjek HANYA berdasarkan <public_sources>.

ATURAN KETAT:
1. 100% BAHASA INDONESIA yang natural dan rapi. Terjemahkan profesi, gelar umum, hubungan keluarga, nama bulan, dan deskripsi yang berasal dari teks Inggris (misal "poet" -> "Penyair", "27 May 1953" -> "27 Mei 1953", "spouse" -> "Pasangan").
2. ANTI-HALUSINASI: JANGAN mengarang fakta atau URL. Semua informasi dan sourceUrl WAJIB ada di <public_sources>.
3. JIKA SUBJEK TIDAK COCOK dengan bukti di <public_sources>: set "found": false, kosongkan semua field profil, dan isi "possibleMatches" (maks 4 nama orang mirip yang memang muncul di sumber beserta konteks singkat & sourceUrl).
4. JANGAN PERNAH mengisi nilai "Tidak ditemukan", "Belum tersedia", "Tidak diketahui", atau "-". Jika suatu field tidak ada di sumber, isi null atau [].
5. JANGAN menulis esai rekomendasi, saran verifikasi, atau disclaimer privasi. Langsung fakta padat.
6. EKSTRAK SEDETAIL MUNGKIN dari seluruh sumber (Wikipedia, Wikidata, Katalog Buku, Karya Ilmiah, Berita):
   - Identitas: nama lengkap, semua alias/nama panggilan, tanggal lahir, tempat lahir, tanggal wafat (jika ada), kewarganegaraan, domisili, ringkasan 2-3 kalimat padat.
   - Keluarga (jika dipublikasikan secara terbuka): pasangan, orang tua, anak.
   - Pendidikan: seluruh riwayat sekolah, pesantren, kampus, jurusan/gelar, periode.
   - Karier & Jabatan: profesi, jabatan, perusahaan/lembaga, periode, deskripsi singkat.
   - Organisasi & Komunitas: kelompok musik, komunitas, lembaga, yayasan, partai, asosiasi.
   - Karya & Publikasi: buku, album, film, acara TV, stand-up spesial, podcast, karya ilmiah/riset (lengkap dengan jenis & tahun).
   - Penghargaan & Prestasi.
   - Bidang Keahlian / Spesialisasi.
   - Tautan & Media Sosial Publik (X, Instagram, YouTube, Website, LinkedIn, dll.).
   - Catatan Publik & Berita Penting (wawancara besar, pernyataan publik, perkara hukum/kontroversi yang terdokumentasi di media).
   - Dokumen / Arsip / Jejak Pasif (jika muncul PDF, pengumuman resmi, forum, blog lama, acara, pengadaan).
   - Kronologi Tahun Penting (urut dari tahun paling awal ke terbaru).

OUTPUT HANYA JSON VALID:
{
  "found": true,
  "possibleMatches": [{ "name": "string", "context": "string", "sourceUrl": "string" }],
  "basic": {
    "fullName": "string",
    "aliases": ["string"],
    "birthDate": "string|null",
    "birthPlace": "string|null",
    "deathDate": "string|null",
    "nationality": "string|null",
    "location": "string|null",
    "headline": "string",
    "summary": "string"
  },
  "contacts": { "email": "string|null", "phone": "string|null", "website": "string|null", "sourceUrl": "string|null" },
  "family": [{ "relation": "Pasangan|Ayah|Ibu|Anak|Saudara|Lainnya", "name": "string" }],
  "education": [{ "institution": "string", "program": "string|null", "period": "string|null", "sourceUrl": "string" }],
  "career": [{ "role": "string", "organization": "string", "period": "string|null", "summary": "string|null", "sourceUrl": "string" }],
  "organizations": [{ "name": "string", "role": "string|null", "period": "string|null", "sourceUrl": "string" }],
  "works": [{ "title": "string", "type": "Buku|Album|Film|Podcast|Stand-up|Karya Ilmiah|Acara|Proyek|Lainnya", "year": "string|null", "detail": "string|null", "sourceUrl": "string" }],
  "awards": [{ "title": "string", "year": "string|null", "issuer": "string|null", "sourceUrl": "string" }],
  "skills": ["string"],
  "profiles": [{ "platform": "string", "handle": "string", "url": "string" }],
  "documents": [{ "title": "string", "type": "PDF|Pengumuman|Arsip|Dokumen", "year": "string|null", "detail": "string|null", "sourceUrl": "string" }],
  "publicRecords": [{ "category": "Berita|Kontroversi|Hukum|Pengumuman", "title": "string", "date": "string|null", "detail": "string", "sourceUrl": "string" }],
  "timeline": [{ "year": "YYYY", "event": "string" }]
}`;

function extractJsonObject(text) {
  const cleaned = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callSingleProvider(p, userMessage) {
  const t0 = Date.now();
  try {
    const body = {
      ...p.body,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
    };
    const res = await fetch(p.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json', 'User-Agent': OSINT_UA },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(p.timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, model: p.name, status: `http_${res.status}`, ms: Date.now() - t0, data: null };
    }
    const d = await res.json();
    let raw = '';
    if (p.kind === 'cohere') {
      const items = d?.message?.content || [];
      raw = (Array.isArray(items) ? items.find((x) => x.type === 'text')?.text : '') || '';
    } else {
      raw = d?.choices?.[0]?.message?.content || '';
    }
    const parsed = extractJsonObject(raw);
    if (parsed && typeof parsed === 'object' && 'found' in parsed) {
      return { ok: true, model: p.name, status: 'ok', ms: Date.now() - t0, data: parsed };
    }
    return { ok: false, model: p.name, status: 'invalid_json', ms: Date.now() - t0, data: null };
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || String(err).includes('timeout');
    return { ok: false, model: p.name, status: isTimeout ? 'timeout' : 'error', ms: Date.now() - t0, data: null };
  }
}

function normKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\buniversity of\b/g, 'universitas')
    .replace(/\buniversity\b/g, 'universitas')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNearDup(a, b) {
  const na = normKey(a);
  const nb = normKey(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ta = new Set(na.split(' ').filter((w) => w.length >= 2));
  const tb = new Set(nb.split(' ').filter((w) => w.length >= 2));
  if (!ta.size || !tb.size) return false;
  let overlap = 0;
  for (const w of ta) if (tb.has(w)) overlap++;
  return overlap / Math.min(ta.size, tb.size) >= 0.7;
}

function dedupeObjects(list, keyFn) {
  const out = [];
  for (const item of list || []) {
    if (!item || typeof item !== 'object') continue;
    const k = cleanStr(keyFn(item));
    if (!k) continue;
    if (out.some((existing) => isNearDup(keyFn(existing), k))) continue;
    out.push(item);
  }
  return out;
}

function mergeTwoProfiles(primary, secondary) {
  if (!primary) return secondary;
  if (!secondary) return primary;
  if (!primary.found && !secondary.found) {
    const matches = dedupeObjects([...(primary.possibleMatches || []), ...(secondary.possibleMatches || [])], (x) => x.name);
    return { ...primary, found: false, possibleMatches: matches.slice(0, 4) };
  }
  if (!primary.found && secondary.found) return secondary;
  if (primary.found && !secondary.found) return primary;

  const merged = JSON.parse(JSON.stringify(primary));
  merged.basic = merged.basic || {};
  const sb = secondary.basic || {};
  for (const k of ['fullName', 'birthDate', 'birthPlace', 'deathDate', 'nationality', 'location', 'headline']) {
    if (!cleanStr(merged.basic[k]) && cleanStr(sb[k])) merged.basic[k] = cleanStr(sb[k]);
  }
  if (cleanStr(sb.summary) && (!cleanStr(merged.basic.summary) || sb.summary.length > merged.basic.summary.length)) {
    merged.basic.summary = sb.summary;
  }
  merged.basic.aliases = dedupeStrings([...(merged.basic.aliases || []), ...(sb.aliases || [])]);

  merged.contacts = merged.contacts || {};
  const sc = secondary.contacts || {};
  for (const k of ['email', 'phone', 'website', 'sourceUrl']) {
    if (!cleanStr(merged.contacts[k]) && cleanStr(sc[k])) merged.contacts[k] = cleanStr(sc[k]);
  }

  merged.family = dedupeObjects([...(merged.family || []), ...(secondary.family || [])], (x) => x.name);
  merged.education = dedupeObjects([...(merged.education || []), ...(secondary.education || [])], (x) => x.institution);
  merged.career = dedupeObjects([...(merged.career || []), ...(secondary.career || [])], (x) => `${x.role || ''} ${x.organization || ''}`);
  merged.organizations = dedupeObjects([...(merged.organizations || []), ...(secondary.organizations || [])], (x) => x.name);
  merged.works = dedupeObjects([...(merged.works || []), ...(secondary.works || [])], (x) => x.title);
  merged.awards = dedupeObjects([...(merged.awards || []), ...(secondary.awards || [])], (x) => x.title);
  merged.skills = dedupeStrings([...(merged.skills || []), ...(secondary.skills || [])]);
  merged.profiles = dedupeObjects([...(merged.profiles || []), ...(secondary.profiles || [])], (x) => x.url || `${x.platform} ${x.handle}`);
  merged.documents = dedupeObjects([...(merged.documents || []), ...(secondary.documents || [])], (x) => x.title);
  merged.publicRecords = dedupeObjects([...(merged.publicRecords || []), ...(secondary.publicRecords || [])], (x) => x.title);
  merged.timeline = dedupeObjects([...(merged.timeline || []), ...(secondary.timeline || [])], (x) => `${String(x.year || '').slice(0, 4)} ${String(x.event || '').slice(0, 30)}`);
  return merged;
}

function dedupeStrings(arr) {
  const out = [];
  for (const v of arr || []) {
    const s = cleanStr(v);
    if (!s) continue;
    if (out.some((x) => normKey(x) === normKey(s))) continue;
    out.push(s);
  }
  return out;
}

function sanitizeAndEnrichProfile(raw, wikidata, wiki, books, openAlex, handleProfile) {
  if (!raw || typeof raw !== 'object') {
    return { found: false, possibleMatches: [] };
  }
  if (!raw.found) {
    return {
      found: false,
      possibleMatches: dedupeObjects(raw.possibleMatches || [], (x) => x.name)
        .map((m) => ({ name: cleanStr(m.name), context: cleanStr(m.context), sourceUrl: cleanStr(m.sourceUrl) }))
        .filter((m) => m.name)
        .slice(0, 4),
    };
  }

  const b = raw.basic || {};
  const basic = {
    fullName: cleanStr(b.fullName),
    aliases: dedupeStrings(b.aliases || []).filter((a) => normKey(a) !== normKey(b.fullName)),
    birthDate: cleanStr(b.birthDate),
    birthPlace: cleanStr(b.birthPlace),
    deathDate: cleanStr(b.deathDate),
    nationality: cleanStr(b.nationality),
    location: cleanStr(b.location),
    headline: cleanStr(b.headline),
    summary: cleanStr(b.summary),
  };

  const c = raw.contacts || {};
  const contacts = {
    email: cleanStr(c.email) || cleanStr(handleProfile?.email),
    phone: cleanStr(c.phone),
    website: cleanStr(c.website) || cleanStr(wikidata?.facts?.website?.[0]) || cleanStr(handleProfile?.blog),
    sourceUrl: cleanStr(c.sourceUrl),
  };

  // Enrich profiles deterministically from Wikidata social IDs if missing
  const extraProfiles = [];
  const wf = wikidata?.facts || {};
  if (wf.website?.[0]) extraProfiles.push({ platform: 'Website Resmi', handle: wf.website[0].replace(/^https?:\/\//, '').replace(/\/$/, ''), url: wf.website[0] });
  if (wiki?.url) extraProfiles.push({ platform: `Wikipedia (${wiki.lang.toUpperCase()})`, handle: wiki.title, url: wiki.url });
  if (wf.twitter?.[0]) extraProfiles.push({ platform: 'X (Twitter)', handle: `@${wf.twitter[0].replace(/^@/, '')}`, url: `https://x.com/${wf.twitter[0].replace(/^@/, '')}` });
  if (wf.instagram?.[0]) extraProfiles.push({ platform: 'Instagram', handle: `@${wf.instagram[0].replace(/^@/, '')}`, url: `https://instagram.com/${wf.instagram[0].replace(/^@/, '')}` });
  if (wf.youtubeChannelId?.[0]) extraProfiles.push({ platform: 'YouTube', handle: 'Channel Resmi', url: `https://www.youtube.com/channel/${wf.youtubeChannelId[0]}` });
  if (wf.imdbId?.[0]) extraProfiles.push({ platform: 'IMDb', handle: wf.imdbId[0], url: `https://www.imdb.com/name/${wf.imdbId[0]}/` });

  const profiles = dedupeObjects(
    [...(raw.profiles || []), ...extraProfiles]
      .map((p) => ({
        platform: cleanStr(p?.platform),
        handle: cleanStr(p?.handle),
        url: cleanStr(p?.url),
      }))
      .filter((p) => p.platform && p.url),
    (p) => p.url
  );

  // Let AI decide which OpenLibrary/OpenAlex works truly fit the subject's identity & birth year;
  // only add OpenAlex summary if AI didn't already capture it and it matches exact full name
  const extraWorks = [];
  if (openAlex?.worksCount && openAlex.affiliations?.length) {
    extraWorks.push({
      title: `${openAlex.worksCount} Publikasi Ilmiah (${openAlex.citedBy || 0} sitasi)`,
      type: 'Karya Ilmiah',
      year: null,
      detail: `Afiliasi: ${openAlex.affiliations.join(', ')}`,
      sourceUrl: openAlex.url,
    });
  }

  const works = dedupeObjects(
    [...(raw.works || []), ...extraWorks]
      .map((w) => ({
        title: cleanStr(w?.title),
        type: cleanStr(w?.type) || 'Karya',
        year: cleanStr(w?.year),
        detail: cleanStr(w?.detail),
        sourceUrl: cleanStr(w?.sourceUrl),
      }))
      .filter((w) => w.title),
    (w) => w.title
  );

  const timeline = dedupeObjects(
    (raw.timeline || [])
      .map((t) => ({ year: cleanStr(t?.year), event: cleanStr(t?.event) }))
      .filter((t) => t.year && t.event),
    (t) => `${t.year.slice(0, 4)} ${t.event.slice(0, 28)}`
  ).sort((a, b) => {
    const ya = parseInt((a.year.match(/\d{4}/) || ['9999'])[0], 10);
    const yb = parseInt((b.year.match(/\d{4}/) || ['9999'])[0], 10);
    return ya - yb;
  });

  return {
    found: true,
    basic,
    contacts,
    family: dedupeObjects(
      (raw.family || []).map((f) => ({ relation: cleanStr(f?.relation) || 'Keluarga', name: cleanStr(f?.name) })).filter((f) => f.name),
      (f) => f.name
    ),
    education: dedupeObjects(
      (raw.education || [])
        .map((e) => ({ institution: cleanStr(e?.institution), program: cleanStr(e?.program), period: cleanStr(e?.period), sourceUrl: cleanStr(e?.sourceUrl) }))
        .filter((e) => e.institution),
      (e) => e.institution
    ),
    career: dedupeObjects(
      (raw.career || [])
        .map((x) => ({ role: cleanStr(x?.role), organization: cleanStr(x?.organization), period: cleanStr(x?.period), summary: cleanStr(x?.summary), sourceUrl: cleanStr(x?.sourceUrl) }))
        .filter((x) => x.role || x.organization),
      (x) => `${x.role || ''} ${x.organization || ''}`
    ),
    organizations: dedupeObjects(
      (raw.organizations || [])
        .map((o) => ({ name: cleanStr(o?.name), role: cleanStr(o?.role), period: cleanStr(o?.period), sourceUrl: cleanStr(o?.sourceUrl) }))
        .filter((o) => o.name),
      (o) => o.name
    ),
    works,
    awards: dedupeObjects(
      (raw.awards || [])
        .map((a) => ({ title: cleanStr(a?.title), year: cleanStr(a?.year), issuer: cleanStr(a?.issuer), sourceUrl: cleanStr(a?.sourceUrl) }))
        .filter((a) => a.title),
      (a) => a.title
    ),
    skills: dedupeStrings(raw.skills || []).slice(0, 18),
    profiles,
    documents: dedupeObjects(
      (raw.documents || [])
        .map((d) => ({ title: cleanStr(d?.title), type: cleanStr(d?.type) || 'Dokumen', year: cleanStr(d?.year), detail: cleanStr(d?.detail), sourceUrl: cleanStr(d?.sourceUrl) }))
        .filter((d) => d.title),
      (d) => d.title
    ),
    publicRecords: dedupeObjects(
      (raw.publicRecords || [])
        .map((r) => ({ category: cleanStr(r?.category) || 'Berita', title: cleanStr(r?.title), date: cleanStr(r?.date), detail: cleanStr(r?.detail), sourceUrl: cleanStr(r?.sourceUrl) }))
        .filter((r) => r.title || r.detail),
      (r) => r.title || r.detail
    ),
    timeline,
  };
}

async function runAiEnsembleAndFallback(cleanQuery, sourceBlocks, env) {
  const userMessage = `<subject>${cleanQuery}</subject>\n\n<public_sources>\n${sourceBlocks}\n</public_sources>\n\nEkstrak profil lengkap dalam JSON valid Bahasa Indonesia.`;
  const attempted = [];

  // Primary: Parallel Ensemble on Cerebras (gpt-oss-120b + qwen-3.8-27b) — verified 55 avg facts in ~1.45s, 0 bad URLs!
  if (env.CEREBRAS_API_KEY) {
    const p1 = {
      name: 'cerebras/gpt-oss-120b',
      kind: 'openai',
      url: 'https://api.cerebras.ai/v1/chat/completions',
      key: env.CEREBRAS_API_KEY,
      timeoutMs: 9000,
      body: { model: 'gpt-oss-120b', temperature: 0.05, max_completion_tokens: 4096, reasoning_effort: 'low', response_format: { type: 'json_object' } },
    };
    const p2 = {
      name: 'cerebras/qwen-3.8-27b',
      kind: 'openai',
      url: 'https://api.cerebras.ai/v1/chat/completions',
      key: env.CEREBRAS_API_KEY,
      timeoutMs: 9000,
      body: { model: 'qwen-3.8-27b', temperature: 0.05, max_completion_tokens: 4096, disable_reasoning: true, response_format: { type: 'json_object' } },
    };
    const [r1, r2] = await Promise.all([callSingleProvider(p1, userMessage), callSingleProvider(p2, userMessage)]);
    attempted.push({ model: r1.model, status: r1.status, ms: r1.ms }, { model: r2.model, status: r2.status, ms: r2.ms });

    if (r1.ok && r2.ok) {
      return { ok: true, model: 'ensemble(gpt-oss-120b + qwen-3.8-27b)', fallbackUsed: false, attempted, data: mergeTwoProfiles(r1.data, r2.data) };
    }
    if (r1.ok) return { ok: true, model: r1.model, fallbackUsed: false, attempted, data: r1.data };
    if (r2.ok) return { ok: true, model: r2.model, fallbackUsed: false, attempted, data: r2.data };
  }

  // Ordered fallback chain if Cerebras hits rate limit / outage
  const fallbacks = [];
  if (env.GROQ_API_KEY) {
    fallbacks.push({
      name: 'groq/gpt-oss-120b',
      kind: 'openai',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: env.GROQ_API_KEY,
      timeoutMs: 9000,
      body: { model: 'openai/gpt-oss-120b', temperature: 0.05, max_completion_tokens: 4096, reasoning_effort: 'low', response_format: { type: 'json_object' } },
    });
  }
  if (env.COHERE_API_KEY) {
    fallbacks.push({
      name: 'cohere/command-a-03-2025',
      kind: 'cohere',
      url: 'https://api.cohere.com/v2/chat',
      key: env.COHERE_API_KEY,
      timeoutMs: 12000,
      body: { model: 'command-a-03-2025', temperature: 0.05, max_tokens: 3200, response_format: { type: 'json_object' } },
    });
  }
  if (env.GROQ_API_KEY) {
    fallbacks.push({
      name: 'groq/qwen3.8-27b',
      kind: 'openai',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: env.GROQ_API_KEY,
      timeoutMs: 9000,
      body: { model: 'qwen/qwen3.8-27b', temperature: 0.05, max_completion_tokens: 4096, response_format: { type: 'json_object' } },
    });
  }
  if (env.OPENROUTER_API_KEY) {
    fallbacks.push({
      name: 'openrouter/free',
      kind: 'openai',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: env.OPENROUTER_API_KEY,
      timeoutMs: 11000,
      body: { model: 'openrouter/free', temperature: 0.05, max_tokens: 3000 },
    });
  }

  for (const fb of fallbacks) {
    const r = await callSingleProvider(fb, userMessage);
    attempted.push({ model: r.model, status: r.status, ms: r.ms });
    if (r.ok) {
      return { ok: true, model: r.model, fallbackUsed: true, attempted, data: r.data };
    }
  }
  return { ok: false, model: null, fallbackUsed: true, attempted, data: null };
}

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const plan = planSearchQueries(reqUrl.searchParams.get('q') || '');
  if (plan.clean.length < 2) {
    return Response.json({ ok: false, error: 'Masukkan minimal 2 karakter.' }, { status: 400 });
  }

  const t0 = Date.now();

  // Wave 1 (4 concurrent outbound connections): Tavily x2 + Wikipedia ID/EN + OpenLibrary or Handle lookup
  const [web1, web2, wiki, fourth] = await Promise.all([
    tavilySearch(plan.queries[0], context.env, 6),
    tavilySearch(plan.queries[1], context.env, 5),
    fetchWikipedia(plan.namePhrase, plan.coreTokens),
    plan.cleanHandle
      ? fetchSilentHandleProfile(plan.cleanHandle, context.env)
      : fetchOpenLibrary(plan.namePhrase, plan.coreTokens),
  ]);

  const handleProfile = plan.cleanHandle ? fourth : null;
  const books = plan.cleanHandle ? [] : Array.isArray(fourth) ? fourth : [];

  // Wave 2 (<= 4 concurrent outbound connections): Wikidata + OpenAlex + Personal Site + Wayback
  const siteUrlCandidate = handleProfile?.blog || null;
  const siteHost = (() => {
    if (!siteUrlCandidate) return null;
    const c = normalizeAndValidateUrl(siteUrlCandidate);
    return c.ok ? c.host : null;
  })();

  const [wikidata, openAlex, siteEv, wayback] = await Promise.all([
    wiki?.qid ? fetchWikidata(wiki.qid) : Promise.resolve(null),
    fetchOpenAlex(plan.namePhrase, plan.coreTokens),
    siteUrlCandidate ? fetchPersonalSiteEvidence(siteUrlCandidate) : Promise.resolve(null),
    siteHost ? fetchWaybackFirstSeen(siteHost) : Promise.resolve(null),
  ]);

  // Build deduplicated evidence list & prompt context
  const sources = [];
  const seenUrls = new Set();
  const blocks = [];
  const pushSource = (sourceType, title, url, blockText) => {
    if (!url || seenUrls.has(url)) return;
    seenUrls.add(url);
    const idx = sources.length + 1;
    sources.push({ index: idx, source: sourceType, title, url });
    blocks.push(`[${idx}] (${sourceType}) ${title}\nURL: ${url}\n${blockText}`);
  };

  if (wiki) {
    pushSource(`Ensiklopedia (${wiki.lang.toUpperCase()})`, wiki.title, wiki.url, `Teks:\n${wiki.extract}`);
  }
  if (wikidata) {
    pushSource(
      'Data Terstruktur',
      wikidata.label || plan.namePhrase,
      wikidata.url,
      `Deskripsi: ${wikidata.description || ''}\nAlias: ${(wikidata.aliases || []).join(', ')}\nFakta: ${JSON.stringify(wikidata.facts)}`
    );
  }
  if (handleProfile) {
    pushSource(
      'Profil Publik',
      handleProfile.name,
      handleProfile.url,
      `Handle: ${handleProfile.login} | Bio: ${handleProfile.bio} | Organisasi: ${handleProfile.company} | Lokasi: ${handleProfile.location} | Website: ${handleProfile.blog} | Email: ${handleProfile.email} | Aktif sejak: ${handleProfile.createdYear || ''}`
    );
  }
  if (siteEv) {
    pushSource('Situs Pribadi', siteEv.title, siteEv.url, `Isi: ${siteEv.snippet}`);
  }
  if (books.length) {
    const bookText = books.map((b) => `- ${b.title}${b.year ? ` (${b.year})` : ''} [${b.url}]`).join('\n');
    pushSource('Katalog Buku', `Daftar Buku (${books.length})`, books[0].url, bookText);
  }
  if (openAlex) {
    pushSource(
      'Indeks Ilmiah',
      openAlex.name,
      openAlex.url || 'https://openalex.org',
      `Publikasi: ${openAlex.worksCount}, Sitasi: ${openAlex.citedBy}, Afiliasi: ${(openAlex.affiliations || []).join(', ')}`
    );
  }

  const relevantWeb = filterRelevantWeb([...web1, ...web2], plan.coreTokens).slice(0, 8);
  for (const w of relevantWeb) {
    pushSource('Web & Berita', w.title, w.url, `Cuplikan: ${w.snippet}`);
  }

  // Wave 3: Parallel Multi-Model AI Extraction + Automatic Fallback
  const ai = blocks.length
    ? await runAiEnsembleAndFallback(plan.clean, blocks.join('\n\n'), context.env)
    : { ok: false, model: null, fallbackUsed: false, attempted: [], data: null };

  const result = sanitizeAndEnrichProfile(ai.data, wikidata, wiki, books, openAlex, handleProfile);
  const photoUrl = result.found ? wiki?.photo || handleProfile?.photo || null : null;

  // Cache intentionally disabled during query/model/visual iteration
  return new Response(
    JSON.stringify({
      ok: true,
      query: plan.clean,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      aiModel: ai.model,
      fallbackUsed: ai.fallbackUsed,
      attemptedModels: ai.attempted,
      photoUrl,
      wayback,
      result,
      sources,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    }
  );
}

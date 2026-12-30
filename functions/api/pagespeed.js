import { normalizeAndValidateUrl, withEdgeCache } from './_guard.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.PAGESPEED_API_KEY) {
    return Response.json({ ok: false, error: 'PAGESPEED_API_KEY belum dikonfigurasi di server.' }, { status: 500 });
  }

  const incoming = new URL(request.url);
  const check = normalizeAndValidateUrl(incoming.searchParams.get('url'));
  if (!check.ok) {
    return Response.json({ ok: false, error: check.error }, { status: 400 });
  }

  const strategy = incoming.searchParams.get('strategy') === 'desktop' ? 'desktop' : 'mobile';
  const cacheKey = `https://auditweb-cache.local/v2/psi?url=${encodeURIComponent(check.url)}&strategy=${strategy}`;

  return withEdgeCache(context, cacheKey, 900, async () => {
    const psiUrl = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
    psiUrl.searchParams.set('url', check.url);
    psiUrl.searchParams.set('strategy', strategy);
    psiUrl.searchParams.append('category', 'performance');
    psiUrl.searchParams.append('category', 'accessibility');
    psiUrl.searchParams.append('category', 'best-practices');
    psiUrl.searchParams.append('category', 'seo');
    psiUrl.searchParams.set('key', env.PAGESPEED_API_KEY);

    const upstream = await fetch(psiUrl.toString(), { signal: AbortSignal.timeout(45000) });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok || !data?.lighthouseResult) {
      return {
        ok: false,
        _httpStatus: 502,
        error: data?.error?.message || `Google PageSpeed error HTTP ${upstream.status}`,
      };
    }

    const lr = data.lighthouseResult;
    const cats = lr.categories || {};
    const audits = lr.audits || {};
    const field = data.loadingExperience?.metrics || data.originLoadingExperience?.metrics || null;

    const scoreOf = (k) => (typeof cats[k]?.score === 'number' ? Math.round(cats[k].score * 100) : null);

    const vitals = [
      { key: 'LCP', label: 'Largest Contentful Paint', value: audits['largest-contentful-paint']?.displayValue || '—', score: audits['largest-contentful-paint']?.score ?? null },
      { key: 'CLS', label: 'Cumulative Layout Shift', value: audits['cumulative-layout-shift']?.displayValue || '—', score: audits['cumulative-layout-shift']?.score ?? null },
      { key: 'FCP', label: 'First Contentful Paint', value: audits['first-contentful-paint']?.displayValue || '—', score: audits['first-contentful-paint']?.score ?? null },
      { key: 'TBT', label: 'Total Blocking Time', value: audits['total-blocking-time']?.displayValue || '—', score: audits['total-blocking-time']?.score ?? null },
      { key: 'SI', label: 'Speed Index', value: audits['speed-index']?.displayValue || '—', score: audits['speed-index']?.score ?? null },
    ];

    const fieldVitals = field
      ? {
          lcpMs: field.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? null,
          inpMs: field.INTERACTION_TO_NEXT_PAINT?.percentile ?? null,
          cls: typeof field.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile === 'number'
            ? field.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100
            : null,
          ttfbMs: field.EXPERIMENTAL_TIME_TO_FIRST_BYTE?.percentile ?? null,
          overall: data.loadingExperience?.overall_category || data.originLoadingExperience?.overall_category || null,
        }
      : null;

    const issues = Object.values(audits)
      .filter((a) => a && typeof a.score === 'number' && a.score < 0.9 && a.scoreDisplayMode !== 'notApplicable' && a.scoreDisplayMode !== 'informative')
      .sort((a, b) => (a.score ?? 1) - (b.score ?? 1))
      .slice(0, 8)
      .map((a) => ({
        id: a.id,
        title: a.title,
        displayValue: a.displayValue || '',
        score: Math.round((a.score || 0) * 100),
      }));

    return {
      ok: true,
      strategy,
      finalUrl: lr.finalDisplayedUrl || check.url,
      lighthouseVersion: lr.lighthouseVersion || '',
      scores: {
        performance: scoreOf('performance'),
        accessibility: scoreOf('accessibility'),
        bestPractices: scoreOf('best-practices'),
        seo: scoreOf('seo'),
      },
      vitals,
      fieldVitals,
      issues,
    };
  });
}

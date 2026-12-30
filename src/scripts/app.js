(() => {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const safeHref = (u) => {
    try {
      const parsed = new URL(String(u || ''));
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  };

  const row = (title, sub, pillText, pillCls = 'pill-ok', href = null) => {
    const link = safeHref(href);
    const linkHtml = link ? `<div><a class="src-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(link.replace(/^https?:\/\//, '').slice(0, 64))} ↗</a></div>` : '';
    return `
    <li class="check-item">
      <div><strong>${esc(title)}</strong>${sub ? `<div class="mono muted">${esc(sub)}</div>` : ''}${linkHtml}</div>
      ${pillText ? `<span class="pill ${pillCls}">${esc(pillText)}</span>` : ''}
    </li>`;
  };

  const downloadFile = (name, content, mime) => {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const copyShareUrl = async (btn, params) => {
    const u = new URL(window.location.href);
    u.search = new URLSearchParams(params).toString();
    try {
      await navigator.clipboard.writeText(u.toString());
      const prev = btn.textContent;
      btn.textContent = 'Tersalin';
      setTimeout(() => { btn.textContent = prev; }, 1600);
    } catch {
      window.history.replaceState({}, '', u.toString());
    }
  };

  const scoreCls = (n) => (n >= 90 ? 'score-good' : n >= 60 ? 'score-mid' : 'score-bad');
  const gradeCls = (g) => (/^A/i.test(g) ? 'score-good' : /^B|C/i.test(g) ? 'score-mid' : 'score-bad');
  const setScore = (id, val, isGrade = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('score-good', 'score-mid', 'score-bad');
    el.textContent = String(val);
    if (typeof val === 'number') el.classList.add(scoreCls(val));
    else if (isGrade && /^[A-F][+-]?$/i.test(String(val))) el.classList.add(gradeCls(String(val)));
  };

  // =========================================================================
  // 1. WEB (/web/)
  // =========================================================================
  const auditForm = document.getElementById('audit-form');
  if (auditForm) {
    let lastAudit = null;
    let lastDeep = null;
    let lastPsi = null;

    const urlInput = document.getElementById('url-input');
    const stratSelect = document.getElementById('strategy-select');
    const runBtn = document.getElementById('run-btn');
    const statusBar = document.getElementById('status-bar');
    const statusText = document.getElementById('status-text');
    const exportActions = document.getElementById('export-actions');
    const resultsArea = document.getElementById('results-area');
    const webLoader = document.getElementById('web-loader');
    const webLoaderTitle = document.getElementById('web-loader-title');
    const webLoaderTimer = document.getElementById('web-loader-timer');
    const wchipCore = document.getElementById('wchip-core');
    const wchipDeep = document.getElementById('wchip-deep');
    const wchipPsi = document.getElementById('wchip-psi');
    let webTimerId = null;

    const setChip = (el, state) => {
      if (!el) return;
      el.classList.remove('is-active', 'is-done', 'is-fail');
      el.classList.add(state);
    };

    async function runWebAudit(targetUrl, strategy) {
      lastAudit = null;
      lastDeep = null;
      lastPsi = null;
      if (webTimerId) clearInterval(webTimerId);
      const t0 = Date.now();
      if (statusBar) statusBar.hidden = true;
      if (exportActions) exportActions.hidden = true;
      if (webLoader) webLoader.hidden = false;
      if (webLoaderTitle) webLoaderTitle.textContent = `Memindai ${targetUrl}...`;
      if (webLoaderTimer) webLoaderTimer.textContent = '0.0s';
      setChip(wchipCore, 'is-active');
      setChip(wchipDeep, 'is-active');
      setChip(wchipPsi, 'is-active');
      webTimerId = setInterval(() => {
        if (webLoaderTimer) webLoaderTimer.textContent = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
      }, 100);

      if (resultsArea) resultsArea.hidden = false;
      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = 'Memeriksa...';
      }
      if (statusText) statusText.textContent = `Memeriksa ${targetUrl} (${strategy})...`;

      setScore('sc-sec', '…');
      setScore('sc-obs', '…');
      setScore('sc-perf', '…');
      setScore('sc-a11y', '…');
      setScore('sc-bp', '…');
      setScore('sc-seo', '…');

      const findingsPanel = document.getElementById('findings-panel');
      if (findingsPanel) findingsPanel.hidden = true;

      const psiList = document.getElementById('psi-list');
      const rdapList = document.getElementById('rdap-list');
      const netList = document.getElementById('net-list');
      if (psiList) psiList.innerHTML = row('Google PageSpeed Insights', 'Mengambil skor & Core Web Vitals...', 'Proses', 'pill-warn');
      if (rdapList) rdapList.innerHTML = row('RDAP & Sertifikat SSL', 'Mengambil registrasi domain & CT Log...', 'Proses', 'pill-warn');
      if (netList) netList.innerHTML = row('Reputasi & Jaringan', 'Mengambil VirusTotal, ASN, & Shodan...', 'Proses', 'pill-warn');

      const pAudit = fetch(`/api/audit?url=${encodeURIComponent(targetUrl)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d.ok) throw new Error(d.error || 'Pemeriksaan gagal');
          lastAudit = d;
          setScore('sc-sec', d.security.score);
          const ttfb = document.getElementById('sc-ttfb');
          if (ttfb) ttfb.textContent = `HTTP ${d.http.status} · ${d.http.ttfbMs}ms`;
          const secMeta = document.getElementById('sec-meta');
          if (secMeta) secMeta.textContent = `${d.security.score}/100`;
          const dnsMeta = document.getElementById('dns-meta');
          if (dnsMeta) dnsMeta.textContent = d.apexDomain;

          const pTitle = document.getElementById('print-title');
          const pMeta = document.getElementById('print-meta');
          if (pTitle) pTitle.textContent = `Laporan Web — ${d.finalUrl}`;
          if (pMeta) pMeta.textContent = `${d.checkedAt} · ${d.durationMs}ms`;

          const fList = document.getElementById('findings-list');
          const fMeta = document.getElementById('findings-meta');
          if (findingsPanel && fList) {
            findingsPanel.hidden = false;
            if (fMeta) fMeta.textContent = `${d.findings.length} temuan`;
            const sevCls = { critical: 'pill-fail', high: 'pill-fail', medium: 'pill-warn', low: 'pill-info' };
            fList.innerHTML = d.findings.length
              ? d.findings.map((f) => row(`[${f.area}] ${f.title}`, f.rec, f.severity.toUpperCase(), sevCls[f.severity] || 'pill-warn')).join('')
              : row('Tidak ada temuan kritis', 'Header keamanan, HTTPS, DNS email, dan SEO inti sudah rapi.', 'Bersih', 'pill-ok');
          }

          const secList = document.getElementById('sec-list');
          if (secList) {
            const hRows = d.security.headers.map((h) =>
              row(h.label, h.value || h.rec, h.present ? 'Ada' : 'Kosong', h.present ? 'pill-ok' : h.weight >= 10 ? 'pill-fail' : 'pill-warn')
            );
            const cookieSummary = d.http.cookies.length
              ? d.http.cookies.map((c) => `${c.name} (Secure:${c.secure ? 'Y' : 'N'}, HttpOnly:${c.httpOnly ? 'Y' : 'N'}, SameSite:${c.sameSite || '-'})`).join(' · ')
              : 'Tanpa Set-Cookie pada respons awal.';
            hRows.push(row('Cookie Flags', cookieSummary, d.http.cookies.length ? `${d.http.cookies.length} cookie` : 'Stateless', 'pill-info'));
            hRows.push(row('Server / X-Powered-By', `Server: ${d.http.server}${d.http.poweredBy ? ` · X-Powered-By: ${d.http.poweredBy}` : ''}`, d.http.poweredBy ? 'Bocor' : 'Aman', d.http.poweredBy ? 'pill-warn' : 'pill-ok'));
            if (Array.isArray(d.stack) && d.stack.length) {
              hRows.push(row('Tech Stack Terdeteksi', d.stack.join(' · '), `${d.stack.length} stack`, 'pill-info'));
            }
            secList.innerHTML = hRows.join('');
          }

          const dnsList = document.getElementById('dns-list');
          if (dnsList) {
            const hops = d.http.redirectChain.map((h) => `${h.status} ${new URL(h.url).hostname}`).join(' → ');
            const rows = [
              ['Transport & CDN', `${d.http.sizeKb} KB · ${d.http.contentEncoding} · HTTP/3: ${d.http.http3 ? 'Ya' : 'Tidak'} · CDN: ${d.http.cdn}`, d.http.https ? 'HTTPS' : 'HTTP', d.http.https ? 'pill-ok' : 'pill-fail'],
              ['Cache & Redirect', `${d.http.cacheControl || 'Tidak diset'} · Hop (${d.http.redirectChain.length}): ${hops}`, d.http.redirectChain.length <= 2 ? 'Ringkas' : 'Banyak Hop', d.http.redirectChain.length <= 2 ? 'pill-ok' : 'pill-warn'],
              ['DNSSEC', d.dns.dnssec ? 'Aktif (DS/AD)' : 'Belum aktif', d.dns.dnssec ? 'Aktif' : 'Belum', d.dns.dnssec ? 'pill-ok' : 'pill-warn'],
              ['SPF', d.dns.spf || 'Belum ada record SPF', d.dns.spfPresent ? 'OK' : 'Kosong', d.dns.spfPresent ? 'pill-ok' : 'pill-warn'],
              ['DMARC', d.dns.dmarc || 'Belum ada record DMARC', d.dns.dmarcPresent ? 'OK' : 'Kosong', d.dns.dmarcPresent ? 'pill-ok' : 'pill-warn'],
              ['DKIM Selectors', d.dns.dkimSelectorsFound.length ? d.dns.dkimSelectorsFound.join(', ') : 'Tidak terdeteksi di selector umum', d.dns.dkimSelectorsFound.length ? 'Ada' : 'Info', d.dns.dkimSelectorsFound.length ? 'pill-ok' : 'pill-info'],
              ['CAA & NS', `CAA: ${d.dns.caaPresent ? 'Aktif' : 'Kosong'} · NS: ${(d.dns.ns || []).slice(0, 2).join(', ') || '—'}`, d.dns.caaPresent ? 'OK' : 'Cek', d.dns.caaPresent ? 'pill-ok' : 'pill-warn'],
              ['IP & MX', `IPv4: ${d.dns.ipv4.slice(0, 2).join(', ') || '—'} · IPv6: ${d.dns.ipv6Count} · MX: ${d.dns.mxCount}`, d.dns.ipv4Count > 0 ? 'OK' : 'Error', d.dns.ipv4Count > 0 ? 'pill-ok' : 'pill-fail'],
            ];
            dnsList.innerHTML = rows.map(([t, s, p, c]) => row(t, s, p, c)).join('');
          }

          const seoList = document.getElementById('seo-list');
          if (seoList) {
            const s = d.seo;
            const hStruct = Object.entries(s.headings).filter(([, n]) => n > 0).map(([k, n]) => `${k.toUpperCase()}:${n}`).join(' · ') || 'Kosong';
            const smText = s.sitemap.found
              ? `${s.sitemap.urlCount} entri (${s.sitemap.isIndex ? 'index' : 'urlset'})${s.sitemap.lastmod ? ` · ${s.sitemap.lastmod.slice(0, 10)}` : ''}`
              : 'Tidak ditemukan';
            const rows = [
              ['Title', s.title ? `${s.title} (${s.titleLength} kar)` : 'Kosong', s.title ? 'OK' : 'Kosong', s.title ? 'pill-ok' : 'pill-fail'],
              ['Meta Description', s.description ? `${s.description.slice(0, 100)} (${s.descriptionLength} kar)` : 'Kosong', s.description ? 'OK' : 'Kosong', s.description ? 'pill-ok' : 'pill-warn'],
              ['Canonical & Robots', `${s.canonical || 'kosong'} · ${s.robotsMeta || s.xRobotsTag || 'index,follow'}`, s.canonical ? 'OK' : 'Cek', s.canonical ? 'pill-ok' : 'pill-warn'],
              ['Heading & Gambar', `${hStruct} · ${s.imgTotal} gambar (${s.imgMissingAlt} tanpa alt)`, s.h1Count === 1 && s.imgMissingAlt === 0 ? 'Rapi' : 'Cek', s.h1Count === 1 && s.imgMissingAlt === 0 ? 'pill-ok' : 'pill-warn'],
              ['Link & JSON-LD', `Internal: ${s.internalLinks} · Eksternal: ${s.externalLinks} · JSON-LD: ${s.jsonLdTypes.join(', ') || 'kosong'}`, s.jsonLdTypes.length ? 'JSON-LD' : 'Info', s.jsonLdTypes.length ? 'pill-ok' : 'pill-info'],
              ['Open Graph & Twitter', `OG: ${s.ogTitlePresent ? 'OK' : '-'} · og:image: ${s.ogImagePresent ? 'OK' : '-'} · Twitter: ${s.twitterCard || '-'}`, s.ogTitlePresent ? 'OK' : 'Cek', s.ogTitlePresent ? 'pill-ok' : 'pill-warn'],
              ['robots.txt & Sitemap', `robots.txt: ${s.robotsTxt ? `OK (${s.robotsDisallowCount} Disallow)` : 'Kosong'} · Sitemap: ${smText}`, s.robotsTxt && s.sitemap.found ? 'OK' : 'Cek', s.robotsTxt && s.sitemap.found ? 'pill-ok' : 'pill-warn'],
            ];
            seoList.innerHTML = rows.map(([t, sub, p, c]) => row(t, sub, p, c)).join('');
          }
          setChip(wchipCore, 'is-done');
        })
        .catch((err) => {
          setChip(wchipCore, 'is-fail');
          if (statusBar) statusBar.hidden = false;
          if (statusText) statusText.textContent = `Gagal: ${err.message}`;
        });

      const pDeep = fetch(`/api/deep?url=${encodeURIComponent(targetUrl)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d.ok) throw new Error(d.error || 'Deep intel gagal');
          lastDeep = d;

          if (d.observatory?.available) {
            setScore('sc-obs', d.observatory.grade, true);
            const sub = document.getElementById('sc-obs-sub');
            if (sub) sub.textContent = `Skor ${d.observatory.score} (${d.observatory.testsPassed}/${d.observatory.testsQuantity})`;
          } else {
            setScore('sc-obs', 'N/A');
          }

          const rdapMeta = document.getElementById('rdap-meta');
          if (rdapMeta) rdapMeta.textContent = d.rdap?.source || d.apex;
          if (rdapList) {
            const rows = [];
            if (d.rdap?.available) {
              const expTxt = d.rdap.expiresAt ? `${d.rdap.expiresAt.slice(0, 10)} (${d.rdap.daysToExpiry} hari lagi)` : '—';
              rows.push(row('Registrar', `${d.rdap.registrar || '—'} · ${(d.rdap.status || []).slice(0, 2).join(', ') || 'active'}`, 'RDAP', 'pill-ok'));
              rows.push(row('Masa Berlaku Domain', `Daftar: ${d.rdap.registeredAt ? d.rdap.registeredAt.slice(0, 10) : '—'} · Expired: ${expTxt}`, d.rdap.daysToExpiry !== null && d.rdap.daysToExpiry < 30 ? 'Cek' : 'Aktif', d.rdap.daysToExpiry !== null && d.rdap.daysToExpiry < 30 ? 'pill-fail' : 'pill-ok'));
            } else {
              rows.push(row('RDAP Domain', `Registry tidak mengembalikan data untuk ${d.apex}.`, 'N/A', 'pill-soon'));
            }

            if (d.ct?.available && d.ct.latestCert) {
              const lc = d.ct.latestCert;
              rows.push(row('Sertifikat SSL', `Issuer: ${lc.issuer} · Valid s/d ${String(lc.notAfter).slice(0, 10)} (${lc.daysRemaining} hari)`, lc.daysRemaining > 14 ? 'Valid' : 'Cek', lc.daysRemaining > 14 ? 'pill-ok' : 'pill-warn'));
              rows.push(row('Subdomain (CT Log)', `${d.ct.subdomainsCount} ditemukan: ${d.ct.subdomains.slice(0, 8).join(', ')}${d.ct.subdomainsCount > 8 ? '…' : ''}`, `${d.ct.subdomainsCount} sub`, 'pill-info'));
            } else {
              rows.push(row('Certificate Transparency', 'Log publik belum tersedia.', 'N/A', 'pill-soon'));
            }

            if (d.ssllabs?.status === 'ready') {
              rows.push(row('SSL Labs Grade', `${d.ssllabs.grade} · ${(d.ssllabs.protocols || []).join(', ')}`, d.ssllabs.grade, /^A/i.test(d.ssllabs.grade) ? 'pill-ok' : 'pill-warn'));
            }
            rdapList.innerHTML = rows.join('');
          }

          const netMeta = document.getElementById('net-meta');
          if (netMeta && d.network?.asn) netMeta.textContent = d.network.asn;
          if (netList) {
            const rows = [];
            if (d.network?.available) {
              rows.push(row('IP, ASN & ISP', `${d.network.ip} · ${d.network.asn || '—'} · ${d.network.org || '—'}${d.network.country ? ` (${d.network.country})` : ''}`, 'ASN', 'pill-info'));
              const portTxt = d.network.openPorts.length ? `Port: ${d.network.openPorts.join(', ')}` : 'Tidak ada port non-standar.';
              const vulnTxt = d.network.vulns.length ? ` · CVE: ${d.network.vulns.join(', ')}` : ' · 0 CVE';
              rows.push(row('Shodan InternetDB', `${portTxt}${vulnTxt}`, d.network.vulns.length ? `${d.network.vulns.length} CVE` : 'Bersih', d.network.vulns.length ? 'pill-fail' : 'pill-ok'));
            }

            const vt = d.reputation?.virustotal;
            if (vt && (vt.status === 'clean' || vt.status === 'suspicious' || vt.status === 'malicious')) {
              const vtCls = vt.status === 'clean' ? 'pill-ok' : vt.status === 'suspicious' ? 'pill-warn' : 'pill-fail';
              rows.push(row('VirusTotal', `${vt.malicious} malicious · ${vt.suspicious} suspicious · ${vt.harmless}/${vt.totalEngines} engine bersih`, vt.status === 'clean' ? 'Bersih' : `${vt.malicious + vt.suspicious} Flag`, vtCls));
            }

            const sb = d.reputation?.safeBrowsing;
            if (sb?.status === 'clean' || sb?.status === 'unsafe') {
              rows.push(row('Google Safe Browsing', sb.status === 'clean' ? 'Tidak ada malware/phishing terdeteksi.' : `Ancaman: ${sb.matches.join(', ')}`, sb.status === 'clean' ? 'Aman' : 'Bahaya', sb.status === 'clean' ? 'pill-ok' : 'pill-fail'));
            }

            const uh = d.reputation?.urlhaus;
            if (uh && uh.status !== 'unavailable') {
              rows.push(row('URLhaus', uh.status === 'listed' ? `Terdaftar ${uh.urlsCount} URL berbahaya` : 'Bersih dari daftar malware URLhaus.', uh.status === 'listed' ? 'Bahaya' : 'Bersih', uh.status === 'listed' ? 'pill-fail' : 'pill-ok'));
            }

            if (d.crux?.status === 'ok') {
              rows.push(row('CrUX Real-User CWV', `LCP: ${d.crux.lcpMs ?? '—'}ms · INP: ${d.crux.inpMs ?? '—'}ms · CLS: ${d.crux.cls ?? '—'}`, 'CrUX', 'pill-ok'));
            }

            if (d.reputation?.greenHosting) {
              const g = d.reputation.greenHosting;
              rows.push(row('Green Hosting', g.green ? `Terverifikasi (${g.hostedBy || 'Green Provider'})` : 'Standard hosting', g.green ? 'Green' : 'Info', g.green ? 'pill-ok' : 'pill-info'));
            }
            netList.innerHTML = rows.join('');
          }
          setChip(wchipDeep, 'is-done');
        })
        .catch(() => {
          setScore('sc-obs', 'N/A');
          setChip(wchipDeep, 'is-fail');
        });

      const pPsi = fetch(`/api/pagespeed?url=${encodeURIComponent(targetUrl)}&strategy=${encodeURIComponent(strategy)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d.ok) throw new Error(d.error || 'PageSpeed gagal');
          lastPsi = d;
          setScore('sc-perf', d.scores.performance);
          setScore('sc-a11y', d.scores.accessibility);
          setScore('sc-bp', d.scores.bestPractices);
          setScore('sc-seo', d.scores.seo);
          const st = document.getElementById('sc-strat');
          if (st) st.textContent = `${strategy.toUpperCase()} · LH ${d.lighthouseVersion}`;

          if (psiList) {
            const rows = [];
            if (d.fieldVitals) {
              const f = d.fieldVitals;
              rows.push(row('CrUX Field (28 hari)', `LCP: ${f.lcpMs ?? '—'}ms · INP: ${f.inpMs ?? '—'}ms · CLS: ${f.cls ?? '—'} · TTFB: ${f.ttfbMs ?? '—'}ms`, f.overall || 'CrUX', f.overall === 'FAST' ? 'pill-ok' : 'pill-warn'));
            }
            for (const v of d.vitals) {
              const cls = v.score === null ? 'pill-warn' : v.score >= 0.9 ? 'pill-ok' : v.score >= 0.5 ? 'pill-warn' : 'pill-fail';
              rows.push(row(`${v.key} — ${v.label}`, '', v.value, cls));
            }
            if (d.issues.length) {
              for (const i of d.issues) rows.push(row(i.title, i.displayValue || '', String(i.score), 'pill-warn'));
            } else {
              rows.push(row('Diagnostik Lighthouse', 'Tidak ada kendala berat.', 'Optimal', 'pill-ok'));
            }
            psiList.innerHTML = rows.join('');
          }
          setChip(wchipPsi, 'is-done');
        })
        .catch((err) => {
          setScore('sc-perf', 'ERR');
          setChip(wchipPsi, 'is-fail');
          if (psiList) psiList.innerHTML = row('PageSpeed gagal', err.message, 'Gagal', 'pill-fail');
        });

      await Promise.allSettled([pAudit, pDeep, pPsi]);
      if (webTimerId) clearInterval(webTimerId);
      if (webLoader) webLoader.hidden = true;
      if (statusBar) statusBar.hidden = false;
      if (runBtn) {
        runBtn.disabled = false;
        runBtn.textContent = 'Cek →';
      }
      if (lastAudit && statusText) {
        statusText.textContent = `Selesai — ${lastAudit.finalUrl} (${((Date.now() - t0) / 1000).toFixed(1)}s)`;
        if (exportActions) exportActions.hidden = false;
      }
    }

    auditForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const u = urlInput?.value.trim();
      if (u) runWebAudit(u, stratSelect?.value || 'mobile');
    });

    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (urlInput) urlInput.value = btn.dataset.preset;
        runWebAudit(btn.dataset.preset, stratSelect?.value || 'mobile');
      });
    });

    document.getElementById('copy-link-btn')?.addEventListener('click', (e) => {
      if (lastAudit) copyShareUrl(e.currentTarget, { url: lastAudit.targetUrl, strategy: stratSelect?.value || 'mobile' });
    });

    document.getElementById('export-json-btn')?.addEventListener('click', () => {
      if (!lastAudit) return;
      downloadFile(`web-${lastAudit.host}.json`, JSON.stringify({ audit: lastAudit, deep: lastDeep, pagespeed: lastPsi }, null, 2), 'application/json;charset=utf-8');
    });

    document.getElementById('export-md-btn')?.addEventListener('click', () => {
      if (!lastAudit) return;
      const lines = [
        `# Laporan Web (audit.farkhanmaul.id) — ${lastAudit.finalUrl}`,
        `Tanggal: ${lastAudit.checkedAt} · Durasi: ${lastAudit.durationMs}ms`,
        '',
        '## Skor',
        `- Security Headers: ${lastAudit.security.score}/100 (HTTP ${lastAudit.http.status}, TTFB ${lastAudit.http.ttfbMs}ms)`,
        lastDeep?.observatory?.available ? `- Mozilla Observatory: ${lastDeep.observatory.grade} (${lastDeep.observatory.score})` : '- Mozilla Observatory: N/A',
        lastPsi ? `- PageSpeed (${lastPsi.strategy}): Perf ${lastPsi.scores.performance} · A11y ${lastPsi.scores.accessibility} · BP ${lastPsi.scores.bestPractices} · SEO ${lastPsi.scores.seo}` : '- PageSpeed: N/A',
      ];
      downloadFile(`web-${lastAudit.host}.md`, lines.join('\n') + '\n', 'text/markdown;charset=utf-8');
    });

    document.getElementById('print-pdf-btn')?.addEventListener('click', () => window.print());

    const qp = new URLSearchParams(window.location.search);
    if (qp.get('url')) {
      if (urlInput) urlInput.value = qp.get('url');
      if (stratSelect && (qp.get('strategy') === 'desktop' || qp.get('strategy') === 'mobile')) stratSelect.value = qp.get('strategy');
      runWebAudit(qp.get('url'), stratSelect?.value || 'mobile');
    }
  }

  // =========================================================================
  // 2. PERSON — SINGLE-PAGE REAL-DATA PROFILE (/person/)
  // =========================================================================
  const personForm = document.getElementById('person-form');
  if (personForm) {
    let lastPerson = null;
    const qInput = document.getElementById('person-q');
    const runBtn = document.getElementById('person-run-btn');
    const bar = document.getElementById('person-status-bar');
    const txt = document.getElementById('person-status-text');
    const acts = document.getElementById('person-actions');
    const resArea = document.getElementById('person-results');
    const emptyBox = document.getElementById('person-empty');
    const emptyTitle = document.getElementById('person-empty-title');
    const emptyDesc = document.getElementById('person-empty-desc');
    const matchesBox = document.getElementById('person-matches');
    const dossierWrap = document.getElementById('person-dossier');
    const noticeBox = document.getElementById('person-notice');
    const noticeText = document.getElementById('person-notice-text');
    const heroTop = document.getElementById('person-hero-top');
    const photoEl = document.getElementById('person-photo');
    const nameEl = document.getElementById('person-name');
    const aliasesEl = document.getElementById('person-aliases');
    const hlEl = document.getElementById('person-headline');
    const metaRow = document.getElementById('person-meta-row');
    const sumEl = document.getElementById('person-summary');
    const qlEl = document.getElementById('person-quick-links');
    const sectionsWrap = document.getElementById('person-sections');
    const sourcesBox = document.getElementById('person-sources-box');
    const srcSummary = document.getElementById('person-src-summary');
    const srcMeta = document.getElementById('person-src-meta');
    const srcList = document.getElementById('person-src-list');
    const scopeBar = document.getElementById('person-scope');
    const loader = document.getElementById('person-loader');
    const loaderTitle = document.getElementById('person-loader-title');
    const loaderTimer = document.getElementById('person-loader-timer');
    const stepEls = [...document.querySelectorAll('[data-pstep]')];
    let pTimerId = null;
    let pStepIds = [];

    const stageTitles = [
      'Menyusun kata kunci pencarian...',
      'Mengumpulkan ensiklopedia, katalog & berita...',
      'Menyusun profil terverifikasi...',
    ];

    function startPersonLoader(query) {
      stopPersonLoader();
      const t0 = Date.now();
      if (bar) bar.hidden = true;
      if (acts) acts.hidden = true;
      if (resArea) resArea.hidden = true;
      if (scopeBar) scopeBar.hidden = true;
      if (loader) loader.hidden = false;
      if (loaderTimer) loaderTimer.textContent = '0.0s';

      const activateStep = (idx) => {
        if (loaderTitle) loaderTitle.textContent = `${stageTitles[idx] || stageTitles[2]} ("${query}")`;
        stepEls.forEach((el, i) => {
          el.classList.remove('is-active', 'is-done');
          if (i < idx) el.classList.add('is-done');
          else if (i === idx) el.classList.add('is-active');
        });
      };

      activateStep(0);
      pStepIds = [
        setTimeout(() => activateStep(1), 500),
        setTimeout(() => activateStep(2), 1900),
      ];
      pTimerId = setInterval(() => {
        if (loaderTimer) loaderTimer.textContent = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
      }, 100);
    }

    function stopPersonLoader(markAllDone = false) {
      if (pTimerId) clearInterval(pTimerId);
      pTimerId = null;
      pStepIds.forEach((id) => clearTimeout(id));
      pStepIds = [];
      if (markAllDone) {
        stepEls.forEach((el) => {
          el.classList.remove('is-active');
          el.classList.add('is-done');
        });
      }
      if (loader) loader.hidden = true;
    }

    const kvRow = (label, val, opts = {}) => {
      const link = opts.href ? safeHref(opts.href) : null;
      const cite = opts.cite ? safeHref(opts.cite) : null;
      const valHtml = link
        ? `<a class="kv-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(val)} ↗</a>`
        : esc(val);
      const citeHtml = cite ? `<a class="kv-cite" href="${esc(cite)}" target="_blank" rel="noopener noreferrer">[sumber ↗]</a>` : '';
      return `<dt>${esc(label)}</dt><dd>${valHtml}${citeHtml}</dd>`;
    };

    async function runPersonSearch(query) {
      lastPerson = null;
      startPersonLoader(query);
      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = 'Mencari...';
      }

      try {
        const res = await fetch(`/api/person?q=${encodeURIComponent(query)}`);
        const d = await res.json().catch(() => null);
        if (!res.ok || !d?.ok) throw new Error(d?.error || `Server error HTTP ${res.status}`);
        lastPerson = d;

        const r = d.result || {};
        const basic = r.basic || {};
        const contacts = r.contacts || {};
        const srcs = Array.isArray(d.sources) ? d.sources : [];

        stopPersonLoader(true);
        if (bar) bar.hidden = false;
        if (resArea) resArea.hidden = false;

        if (!r.found) {
          if (dossierWrap) dossierWrap.hidden = true;
          if (emptyBox) emptyBox.hidden = false;
          const matches = Array.isArray(r.possibleMatches) ? r.possibleMatches : [];
          if (emptyTitle) emptyTitle.textContent = `Data publik "${d.query}" tidak ditemukan`;
          if (emptyDesc) {
            emptyDesc.textContent = matches.length
              ? 'Tidak ada kecocokan tepat. Nama mirip yang ditemukan di sumber terbuka:'
              : 'Tidak ada sumber terbuka yang merujuk langsung ke nama tersebut. Tambahkan kota, sekolah, atau instansi untuk mempersempit.';
          }
          if (matchesBox) {
            matchesBox.innerHTML = matches
              .slice(0, 4)
              .map((m) => {
                const u = safeHref(m.sourceUrl);
                return `<div class="entity-item"><div class="tl-top"><span class="tl-title">${esc(m.name || '')}</span></div>${
                  m.context ? `<p class="tl-desc">${esc(m.context)}</p>` : ''
                }${u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''}</div>`;
              })
              .join('');
          }
          if (txt) txt.textContent = `Selesai — tidak ada kecocokan tepat (${(d.durationMs / 1000).toFixed(1)}s)`;
          if (acts) acts.hidden = true;
          return;
        }

        if (emptyBox) emptyBox.hidden = true;
        if (dossierWrap) dossierWrap.hidden = false;

        if (noticeBox && noticeText) {
          const modelLabel = d.aiModel || 'AI Ekstraksi';
          noticeText.innerHTML = `Dirangkum dari sumber publik terbuka oleh model <strong>${esc(modelLabel)}</strong>. Hanya untuk referensi informasi publik, dilarang disalahgunakan untuk doxxing, penipuan, atau pelecehan. <a href="/methodology/">Kebijakan privasi ↗</a>`;
          noticeBox.hidden = false;
        }

        const displayName = basic.fullName || d.query;
        const pTitle = document.getElementById('person-print-title');
        const pMeta = document.getElementById('person-print-meta');
        if (pTitle) pTitle.textContent = `Profil Publik — ${displayName}`;
        if (pMeta) pMeta.textContent = `${srcs.length} sumber · ${d.checkedAt}`;

        // Portrait Photo (ONLY shown when a real public photo exists)
        const photoUrl = safeHref(d.photoUrl);
        if (photoEl && heroTop) {
          if (photoUrl) {
            photoEl.innerHTML = `<img src="${esc(photoUrl)}" alt="${esc(displayName)}" width="76" height="76" loading="eager" />`;
            photoEl.hidden = false;
            heroTop.classList.add('has-photo');
          } else {
            photoEl.innerHTML = '';
            photoEl.hidden = true;
            heroTop.classList.remove('has-photo');
          }
        }

        if (nameEl) nameEl.textContent = displayName;

        const aliases = Array.isArray(basic.aliases) ? basic.aliases.filter(Boolean) : [];
        if (aliasesEl) {
          aliasesEl.textContent = aliases.length ? `Dikenal juga: ${aliases.join(' · ')}` : '';
          aliasesEl.hidden = !aliases.length;
        }

        if (hlEl) {
          hlEl.textContent = basic.headline || '';
          hlEl.hidden = !basic.headline;
        }

        if (metaRow) {
          const birthText = [basic.birthPlace, basic.birthDate].filter(Boolean).join(', ');
          const metaItems = [
            birthText ? `Lahir: ${birthText}` : null,
            basic.deathDate ? `Wafat: ${basic.deathDate}` : null,
            basic.location || null,
            basic.nationality || null,
          ].filter(Boolean);
          metaRow.innerHTML = metaItems.map((i) => `<span class="profile-meta-item">${esc(i)}</span>`).join('');
          metaRow.hidden = !metaItems.length;
        }

        if (sumEl) {
          sumEl.textContent = basic.summary || '';
          sumEl.hidden = !basic.summary;
        }

        const profiles = Array.isArray(r.profiles) ? r.profiles : [];
        if (qlEl) {
          const linksHtml = profiles
            .slice(0, 6)
            .map((x) => {
              const u = safeHref(x.url);
              return u ? `<a class="qlink" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(x.platform || 'Tautan')} ↗</a>` : '';
            })
            .filter(Boolean)
            .join('');
          qlEl.innerHTML = linksHtml;
          qlEl.hidden = !linksHtml;
        }

        // Dynamic Sections — ONLY render cards & fields that have real data!
        const cards = [];

        // 1. Biodata & Keluarga
        const ttl = [basic.birthPlace, basic.birthDate].filter(Boolean).join(', ');
        const kvEntries = [
          { label: 'Nama Lengkap', val: basic.fullName },
          { label: 'Nama Lain / Alias', val: aliases.length ? aliases.join(', ') : null },
          { label: 'Tempat, Tanggal Lahir', val: ttl || null },
          { label: 'Wafat', val: basic.deathDate },
          { label: 'Kewarganegaraan', val: basic.nationality },
          { label: 'Domisili', val: basic.location },
          { label: 'Email Publik', val: contacts.email, cite: contacts.sourceUrl },
          { label: 'Telepon Publik', val: contacts.phone, cite: contacts.sourceUrl },
          { label: 'Situs Web', val: contacts.website ? contacts.website.replace(/^https?:\/\//, '').replace(/\/$/, '') : null, href: contacts.website },
          { label: 'Arsip Web', val: d.wayback?.firstDate ? `Terarsip sejak ${d.wayback.firstDate}` : null, href: d.wayback?.archiveUrl },
        ].filter((e) => e.val && String(e.val).trim());

        const family = Array.isArray(r.family) ? r.family : [];
        if (kvEntries.length || family.length) {
          const kvHtml = kvEntries.length ? `<dl class="kv-table">${kvEntries.map((e) => kvRow(e.label, e.val, e)).join('')}</dl>` : '';
          const famHtml = family.length
            ? `<div class="sub-block"><div class="skill-group-lbl">Keluarga (Data Publik)</div><div class="family-grid">${family
                .map((f) => `<div class="family-item"><span class="family-rel">${esc(f.relation || 'Keluarga')}</span><span class="family-name">${esc(f.name)}</span></div>`)
                .join('')}</div></div>`
            : '';
          cards.push(`<article class="panel"><div class="panel-head"><h3>Biodata</h3></div>${kvHtml}${famHtml}</article>`);
        }

        // 2. Karier & Pendidikan (2-col if both exist, full width if only one)
        const careerList = Array.isArray(r.career) ? r.career : [];
        const eduList = Array.isArray(r.education) ? r.education : [];
        const careerCard = careerList.length
          ? `<article class="panel"><div class="panel-head"><h3>Karier &amp; Jabatan</h3></div><div class="timeline">${careerList
              .map((c) => {
                const u = safeHref(c.sourceUrl);
                return `<div class="tl-item"><div class="tl-top"><span class="tl-title">${esc(c.role || c.organization)}</span>${
                  c.period ? `<span class="tl-period">${esc(c.period)}</span>` : ''
                }</div>${c.organization && c.role ? `<div class="tl-sub">${esc(c.organization)}</div>` : ''}${
                  c.summary ? `<p class="tl-desc">${esc(c.summary)}</p>` : ''
                }${u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''}</div>`;
              })
              .join('')}</div></article>`
          : '';
        const eduCard = eduList.length
          ? `<article class="panel"><div class="panel-head"><h3>Pendidikan</h3></div><div class="timeline">${eduList
              .map((e) => {
                const u = safeHref(e.sourceUrl);
                return `<div class="tl-item"><div class="tl-top"><span class="tl-title">${esc(e.institution)}</span>${
                  e.period ? `<span class="tl-period">${esc(e.period)}</span>` : ''
                }</div>${e.program ? `<div class="tl-sub">${esc(e.program)}</div>` : ''}${
                  u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''
                }</div>`;
              })
              .join('')}</div></article>`
          : '';
        if (careerCard && eduCard) cards.push(`<div class="two-col">${careerCard}${eduCard}</div>`);
        else if (careerCard) cards.push(careerCard);
        else if (eduCard) cards.push(eduCard);

        // 3. Karya & Publikasi (Buku, Album, Film, Stand-up, Podcast, Karya Ilmiah)
        const works = Array.isArray(r.works) ? r.works : [];
        if (works.length) {
          cards.push(
            `<article class="panel"><div class="panel-head"><h3>Karya &amp; Publikasi</h3><span class="mono muted">${works.length} entri</span></div><div class="works-grid">${works
              .map((w) => {
                const u = safeHref(w.sourceUrl);
                return `<div class="work-card"><div class="work-top"><span class="pill pill-info">${esc(w.type || 'Karya')}</span>${
                  w.year ? `<span class="tl-period">${esc(w.year)}</span>` : ''
                }</div><div class="work-title">${esc(w.title)}</div>${
                  w.detail ? `<p class="tl-desc">${esc(w.detail)}</p>` : ''
                }${u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''}</div>`;
              })
              .join('')}</div></article>`
          );
        }

        // 4. Organisasi & Penghargaan
        const orgs = Array.isArray(r.organizations) ? r.organizations : [];
        const awards = Array.isArray(r.awards) ? r.awards : [];
        const orgCard = orgs.length
          ? `<article class="panel"><div class="panel-head"><h3>Organisasi &amp; Komunitas</h3></div><div class="entity-list">${orgs
              .map((o) => {
                const u = safeHref(o.sourceUrl);
                return `<div class="entity-item"><div class="tl-top"><span class="tl-title">${esc(o.name)}</span>${
                  o.period ? `<span class="tl-period">${esc(o.period)}</span>` : ''
                }</div>${o.role ? `<div class="tl-sub">${esc(o.role)}</div>` : ''}${
                  u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''
                }</div>`;
              })
              .join('')}</div></article>`
          : '';
        const awardCard = awards.length
          ? `<article class="panel"><div class="panel-head"><h3>Penghargaan &amp; Prestasi</h3></div><div class="entity-list">${awards
              .map((a) => {
                const u = safeHref(a.sourceUrl);
                return `<div class="entity-item"><div class="tl-top"><span class="tl-title">${esc(a.title)}</span>${
                  a.year ? `<span class="tl-period">${esc(a.year)}</span>` : ''
                }</div>${a.issuer ? `<div class="tl-sub">${esc(a.issuer)}</div>` : ''}${
                  u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''
                }</div>`;
              })
              .join('')}</div></article>`
          : '';
        if (orgCard && awardCard) cards.push(`<div class="two-col">${orgCard}${awardCard}</div>`);
        else if (orgCard) cards.push(orgCard);
        else if (awardCard) cards.push(awardCard);

        // 5. Bidang Keahlian
        const skills = Array.isArray(r.skills) ? r.skills : [];
        if (skills.length) {
          cards.push(
            `<article class="panel"><div class="panel-head"><h3>Bidang &amp; Keahlian</h3></div><div class="tag-row">${skills
              .map((s) => `<span class="skill-tag">${esc(s)}</span>`)
              .join('')}</div></article>`
          );
        }

        // 6. Dokumen & Arsip Publik
        const docs = Array.isArray(r.documents) ? r.documents : [];
        if (docs.length) {
          cards.push(
            `<article class="panel"><div class="panel-head"><h3>Dokumen &amp; Arsip Publik</h3></div><div class="entity-list">${docs
              .map((doc) => {
                const u = safeHref(doc.sourceUrl);
                return `<div class="entity-item"><div class="tl-top"><span class="tl-title">${esc(doc.title)}</span><span class="pill pill-info">${esc([doc.type, doc.year].filter(Boolean).join(' · ') || 'Dokumen')}</span></div>${
                  doc.detail ? `<p class="tl-desc">${esc(doc.detail)}</p>` : ''
                }${u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Buka dokumen ↗</a>` : ''}</div>`;
              })
              .join('')}</div></article>`
          );
        }

        // 7. Berita & Catatan Publik
        const pubRecs = Array.isArray(r.publicRecords) ? r.publicRecords : [];
        if (pubRecs.length) {
          cards.push(
            `<article class="panel"><div class="panel-head"><h3>Berita &amp; Catatan Publik</h3></div><div class="entity-list">${pubRecs
              .map((x) => {
                const u = safeHref(x.sourceUrl);
                return `<div class="entity-item"><div class="tl-top"><span class="tl-title">${esc(x.title || x.category || 'Catatan')}</span><span class="pill pill-info">${esc([x.category, x.date].filter(Boolean).join(' · '))}</span></div>${
                  x.detail ? `<p class="tl-desc">${esc(x.detail)}</p>` : ''
                }${u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Sumber ↗</a>` : ''}</div>`;
              })
              .join('')}</div></article>`
          );
        }

        // 8. Jejak Digital & Tautan
        if (profiles.length) {
          cards.push(
            `<article class="panel"><div class="panel-head"><h3>Tautan &amp; Media Publik</h3></div><div class="platform-grid">${profiles
              .map((x) => {
                const u = safeHref(x.url);
                return `<a class="platform-card" href="${esc(u || '#')}" target="_blank" rel="noopener noreferrer"><span class="platform-name">${esc(x.platform)}</span><span class="platform-val">${esc(x.handle || x.url)}</span><span class="src-link">${esc((u || '').replace(/^https?:\/\//, '').slice(0, 42))} ↗</span></a>`;
              })
              .join('')}</div></article>`
          );
        }

        // 9. Kronologi
        const tl = Array.isArray(r.timeline) ? r.timeline : [];
        if (tl.length) {
          cards.push(
            `<article class="panel"><div class="panel-head"><h3>Kronologi</h3></div><div class="timeline">${tl
              .map((t) => `<div class="tl-item"><div class="tl-top"><span class="tl-title">${esc(t.event)}</span><span class="tl-period">${esc(t.year)}</span></div></div>`)
              .join('')}</div></article>`
          );
        }

        if (sectionsWrap) sectionsWrap.innerHTML = cards.join('');

        // Collapsible Sources at the very bottom (collapsed by default)
        if (sourcesBox) {
          sourcesBox.open = false;
          sourcesBox.hidden = !srcs.length;
        }
        if (srcSummary) srcSummary.textContent = `Sumber Referensi (${srcs.length} tautan)`;
        if (srcMeta) srcMeta.textContent = `${(d.durationMs / 1000).toFixed(1)}s${d.aiModel ? ` · ${d.aiModel}` : ''}`;
        if (srcList) {
          srcList.innerHTML = srcs
            .map((s) => {
              const u = safeHref(s.url);
              return `<div class="entity-item"><div class="tl-top"><span class="tl-title">[${s.index}] ${esc(s.title)}</span><span class="pill pill-info">${esc(s.source)}</span></div>${
                u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)} ↗</a>` : ''
              }</div>`;
            })
            .join('');
        }

        if (txt) txt.textContent = `Selesai — ${displayName} (${srcs.length} sumber · ${(d.durationMs / 1000).toFixed(1)}s)`;
        if (acts) acts.hidden = false;
      } catch (err) {
        stopPersonLoader(false);
        if (bar) bar.hidden = false;
        if (scopeBar) scopeBar.hidden = false;
        if (txt) txt.textContent = `Gagal: ${err.message}`;
      } finally {
        if (runBtn) {
          runBtn.disabled = false;
          runBtn.textContent = 'Cari →';
        }
      }
    }

    personForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = qInput?.value.trim();
      if (q) runPersonSearch(q);
    });

    document.getElementById('person-copy-btn')?.addEventListener('click', (e) => {
      if (lastPerson) copyShareUrl(e.currentTarget, { q: lastPerson.query });
    });

    document.getElementById('person-json-btn')?.addEventListener('click', () => {
      if (lastPerson) downloadFile('person-report.json', JSON.stringify(lastPerson, null, 2), 'application/json');
    });

    document.getElementById('person-print-btn')?.addEventListener('click', () => window.print());

    const qp = new URLSearchParams(window.location.search);
    if (qp.get('q')) {
      if (qInput) qInput.value = qp.get('q');
      runPersonSearch(qp.get('q'));
    }
  }

  // =========================================================================
  // 3. THEME TOGGLE
  // =========================================================================
  const themeBtn = document.getElementById('theme-btn');
  try {
    const t = localStorage.getItem('audit-theme') || localStorage.getItem('pw-theme');
    if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t;
  } catch {}
  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('audit-theme', next); } catch {}
  });
})();

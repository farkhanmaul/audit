(() => {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const row = (title, sub, pillText, pillCls = 'pill-ok') => `
    <li class="check-item">
      <div><strong>${esc(title)}</strong>${sub ? `<div class="mono muted">${esc(sub)}</div>` : ''}</div>
      <span class="pill ${pillCls}">${esc(pillText)}</span>
    </li>`;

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
  // 1. AUDITWEB (/ & /web/)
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

    async function runWebAudit(targetUrl, strategy) {
      lastAudit = null;
      lastDeep = null;
      lastPsi = null;
      if (statusBar) statusBar.hidden = false;
      if (exportActions) exportActions.hidden = true;
      if (resultsArea) resultsArea.hidden = false;
      if (runBtn) runBtn.disabled = true;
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
      if (psiList) psiList.innerHTML = row('Google PageSpeed Insights', 'Menunggu hasil lab & field (±10–15 detik)...', 'Proses', 'pill-warn');
      if (rdapList) rdapList.innerHTML = row('RDAP, crt.sh & SSL Labs', 'Mengambil data registrasi & sertifikat...', 'Proses', 'pill-warn');
      if (netList) netList.innerHTML = row('W3C Nu, Reputasi & Jaringan/ASN', 'Memeriksa HTML, URLhaus, RIPEstat & Shodan InternetDB...', 'Proses', 'pill-warn');

      // 1A. Core Audit
      const pAudit = fetch(`/api/audit?url=${encodeURIComponent(targetUrl)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d.ok) throw new Error(d.error || 'Audit HTTP/DNS gagal');
          lastAudit = d;
          setScore('sc-sec', d.security.score);
          const ttfb = document.getElementById('sc-ttfb');
          if (ttfb) ttfb.textContent = `HTTP ${d.http.status} · TTFB ${d.http.ttfbMs}ms`;
          const secMeta = document.getElementById('sec-meta');
          if (secMeta) secMeta.textContent = `Skor ${d.security.score}/100`;
          const dnsMeta = document.getElementById('dns-meta');
          if (dnsMeta) dnsMeta.textContent = d.apexDomain;

          const pTitle = document.getElementById('print-title');
          const pMeta = document.getElementById('print-meta');
          if (pTitle) pTitle.textContent = `Laporan Web — ${d.finalUrl}`;
          if (pMeta) pMeta.textContent = `${d.checkedAt} · ${d.durationMs}ms`;

          // Findings
          const fList = document.getElementById('findings-list');
          const fMeta = document.getElementById('findings-meta');
          if (findingsPanel && fList) {
            findingsPanel.hidden = false;
            if (fMeta) fMeta.textContent = `${d.findings.length} temuan`;
            const sevCls = { critical: 'pill-fail', high: 'pill-fail', medium: 'pill-warn', low: 'pill-info' };
            fList.innerHTML = d.findings.length
              ? d.findings.map((f) => row(`[${f.area}] ${f.title}`, f.rec, f.severity.toUpperCase(), sevCls[f.severity] || 'pill-warn')).join('')
              : row('Tidak ada temuan kritikal/menengah', 'Konfigurasi header, HTTPS, DNS email, dan SEO inti sudah rapi.', 'Bersih', 'pill-ok');
          }

          // Security Headers + Cookies
          const secList = document.getElementById('sec-list');
          if (secList) {
            const hRows = d.security.headers.map((h) =>
              row(h.label, h.value || h.rec, h.present ? 'Ada' : 'Kosong', h.present ? 'pill-ok' : h.weight >= 10 ? 'pill-fail' : 'pill-warn')
            );
            const cookieSummary = d.http.cookies.length
              ? d.http.cookies.map((c) => `${c.name} (Secure:${c.secure ? 'Y' : 'N'}, HttpOnly:${c.httpOnly ? 'Y' : 'N'}, SameSite:${c.sameSite || '-'})`).join(' · ')
              : 'Tidak menyetel Set-Cookie pada respons awal (ringan & ramah cache).';
            hRows.push(row('Cookie Security Flags', cookieSummary, d.http.cookies.length ? `${d.http.cookies.length} cookie` : 'Stateless', 'pill-info'));
            hRows.push(row('Server / X-Powered-By', `Server: ${d.http.server}${d.http.poweredBy ? ` · X-Powered-By: ${d.http.poweredBy}` : ''}`, d.http.poweredBy ? 'Bocor' : 'Aman', d.http.poweredBy ? 'pill-warn' : 'pill-ok'));
            hRows.push(row('security.txt (/.well-known)', d.security.securityTxt ? 'Tersedia untuk pelaporan kerentanan' : 'Belum terpasang (opsional)', d.security.securityTxt ? 'Ada' : 'Opsional', d.security.securityTxt ? 'pill-ok' : 'pill-soon'));
            secList.innerHTML = hRows.join('');
          }

          // Transport + DNS + Email
          const dnsList = document.getElementById('dns-list');
          if (dnsList) {
            const hops = d.http.redirectChain.map((h) => `${h.status} ${new URL(h.url).hostname}`).join(' → ');
            const rows = [
              ['Transport & Kompresi', `Ukuran: ${d.http.sizeKb} KB · Encoding: ${d.http.contentEncoding} · HTTP/3: ${d.http.http3 ? 'Ya' : 'Tidak'} · CDN: ${d.http.cdn}`, d.http.https ? 'HTTPS' : 'HTTP', d.http.https ? 'pill-ok' : 'pill-fail'],
              ['Cache-Control & Redirect', `${d.http.cacheControl || 'Tidak diset'} · Hop (${d.http.redirectChain.length}): ${hops}`, d.http.redirectChain.length <= 2 ? 'Ringkas' : 'Banyak Hop', d.http.redirectChain.length <= 2 ? 'pill-ok' : 'pill-warn'],
              ['DNSSEC Validated', d.dns.dnssec ? 'Aktif (DS/AD tervalidasi)' : 'Belum aktif', d.dns.dnssec ? 'Aktif' : 'Belum', d.dns.dnssec ? 'pill-ok' : 'pill-warn'],
              ['SPF Record', d.dns.spf || 'Belum ada record SPF', d.dns.spfPresent ? 'OK' : 'Kosong', d.dns.spfPresent ? 'pill-ok' : 'pill-warn'],
              ['DMARC Policy', d.dns.dmarc || 'Belum ada record DMARC', d.dns.dmarcPresent ? 'OK' : 'Kosong', d.dns.dmarcPresent ? 'pill-ok' : 'pill-warn'],
              ['DKIM Common Selectors', d.dns.dkimSelectorsFound.length ? `Terdeteksi: ${d.dns.dkimSelectorsFound.join(', ')}` : 'Tidak terdeteksi pada selector umum', d.dns.dkimSelectorsFound.length ? 'Ditemukan' : 'Info', d.dns.dkimSelectorsFound.length ? 'pill-ok' : 'pill-info'],
              ['CAA & Nameservers', `CAA: ${d.dns.caaPresent ? 'Aktif' : 'Kosong'} · NS: ${(d.dns.ns || []).slice(0, 2).join(', ') || '—'}`, d.dns.caaPresent ? 'OK' : 'Cek', d.dns.caaPresent ? 'pill-ok' : 'pill-warn'],
              ['IP & Mail Exchanger', `IPv4: ${d.dns.ipv4.slice(0, 2).join(', ') || '—'} · IPv6: ${d.dns.ipv6Count} · MX: ${d.dns.mxCount}`, d.dns.ipv4Count > 0 ? 'Resolved' : 'Error', d.dns.ipv4Count > 0 ? 'pill-ok' : 'pill-fail'],
            ];
            dnsList.innerHTML = rows.map(([t, s, p, c]) => row(t, s, p, c)).join('');
          }

          // Technical SEO
          const seoList = document.getElementById('seo-list');
          if (seoList) {
            const s = d.seo;
            const hStruct = Object.entries(s.headings).filter(([, n]) => n > 0).map(([k, n]) => `${k.toUpperCase()}:${n}`).join(' · ') || 'Kosong';
            const smText = s.sitemap.found
              ? `${s.sitemap.urlCount} entri (${s.sitemap.isIndex ? 'index' : 'urlset'})${s.sitemap.lastmod ? ` · lastmod ${s.sitemap.lastmod.slice(0, 10)}` : ''}`
              : 'Sitemap XML tidak ditemukan';
            const rows = [
              ['Tag <title>', s.title ? `${s.title} (${s.titleLength} kar)` : 'Tidak ditemukan', s.title ? 'OK' : 'Kosong', s.title ? 'pill-ok' : 'pill-fail'],
              ['Meta Description', s.description ? `${s.description.slice(0, 100)} (${s.descriptionLength} kar)` : 'Tidak ditemukan', s.description ? 'OK' : 'Kosong', s.description ? 'pill-ok' : 'pill-warn'],
              ['Canonical & Robots', `Canonical: ${s.canonical || 'kosong'} · Robots: ${s.robotsMeta || s.xRobotsTag || 'index,follow'}`, s.canonical ? 'OK' : 'Cek', s.canonical ? 'pill-ok' : 'pill-warn'],
              ['Struktur Heading & Alt Gambar', `${hStruct} · Gambar: ${s.imgTotal} (${s.imgMissingAlt} tanpa alt)`, s.h1Count === 1 && s.imgMissingAlt === 0 ? 'Rapi' : 'Cek', s.h1Count === 1 && s.imgMissingAlt === 0 ? 'pill-ok' : 'pill-warn'],
              ['Link Internal/Eksternal & Structured Data', `Internal: ${s.internalLinks} · Eksternal: ${s.externalLinks} · JSON-LD: ${s.jsonLdTypes.join(', ') || 'belum ada'}`, s.jsonLdTypes.length ? 'JSON-LD' : 'Info', s.jsonLdTypes.length ? 'pill-ok' : 'pill-info'],
              ['Open Graph, Twitter & hreflang', `OG: ${s.ogTitlePresent ? 'OK' : '-'} · og:image: ${s.ogImagePresent ? 'OK' : '-'} · Twitter: ${s.twitterCard || '-'} · hreflang: ${s.hreflangCount}`, s.ogTitlePresent ? 'OK' : 'Cek', s.ogTitlePresent ? 'pill-ok' : 'pill-warn'],
              ['robots.txt & Sitemap XML', `robots.txt: ${s.robotsTxt ? `OK (${s.robotsDisallowCount} Disallow)` : 'Kosong'} · ${smText}`, s.robotsTxt && s.sitemap.found ? 'OK' : 'Cek', s.robotsTxt && s.sitemap.found ? 'pill-ok' : 'pill-warn'],
            ];
            seoList.innerHTML = rows.map(([t, sub, p, c]) => row(t, sub, p, c)).join('');
          }
        })
        .catch((err) => {
          if (statusText) statusText.textContent = `Error audit HTTP/DNS: ${err.message}`;
        });

      // 1B. Deep Intelligence (RDAP, crt.sh, Observatory, W3C, Network/Shodan, Reputation, CrUX, SSL Labs)
      const pDeep = fetch(`/api/deep?url=${encodeURIComponent(targetUrl)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d.ok) throw new Error(d.error || 'Deep intel gagal');
          lastDeep = d;

          // Mozilla Observatory score card
          if (d.observatory?.available) {
            setScore('sc-obs', d.observatory.grade, true);
            const sub = document.getElementById('sc-obs-sub');
            if (sub) sub.textContent = `Skor ${d.observatory.score} (${d.observatory.testsPassed}/${d.observatory.testsQuantity})`;
          } else {
            setScore('sc-obs', 'N/A');
          }

          // RDAP & CT & SSL Labs panel
          const rdapMeta = document.getElementById('rdap-meta');
          if (rdapMeta) rdapMeta.textContent = d.rdap?.source || d.apex;
          if (rdapList) {
            const rows = [];
            if (d.rdap?.available) {
              const expTxt = d.rdap.expiresAt
                ? `${d.rdap.expiresAt.slice(0, 10)} (${d.rdap.daysToExpiry} hari lagi)`
                : 'Tidak tersedia di registry';
              rows.push(row('RDAP Registrar & Status', `${d.rdap.registrar || 'Tidak dipublikasikan'} · ${(d.rdap.status || []).slice(0, 2).join(', ') || 'active'}`, 'RDAP OK', 'pill-ok'));
              rows.push(row('Masa Berlaku Domain', `Daftar: ${d.rdap.registeredAt ? d.rdap.registeredAt.slice(0, 10) : '—'} · Expired: ${expTxt}`, d.rdap.daysToExpiry !== null && d.rdap.daysToExpiry < 30 ? 'Segera Habis' : 'Aktif', d.rdap.daysToExpiry !== null && d.rdap.daysToExpiry < 30 ? 'pill-fail' : 'pill-ok'));
            } else {
              rows.push(row('RDAP Lookup', `Registry (${d.rdap?.source || 'rdap.org'}) tidak mengembalikan data untuk ${d.apex}.`, 'N/A', 'pill-soon'));
            }

            if (d.ct?.available && d.ct.latestCert) {
              const lc = d.ct.latestCert;
              rows.push(row('Sertifikat TLS (crt.sh)', `Issuer: ${lc.issuer} · Valid s/d ${String(lc.notAfter).slice(0, 10)} (${lc.daysRemaining} hari lagi)`, lc.daysRemaining > 14 ? 'Valid' : 'Cek', lc.daysRemaining > 14 ? 'pill-ok' : 'pill-warn'));
              rows.push(row('Subdomain Discovery (CT Log)', `${d.ct.subdomainsCount} subdomain unik ditemukan: ${d.ct.subdomains.slice(0, 8).join(', ')}${d.ct.subdomainsCount > 8 ? '…' : ''}`, `${d.ct.subdomainsCount} sub`, 'pill-info'));
            } else {
              rows.push(row('Certificate Transparency (crt.sh)', 'Timeout atau belum ada log publik.', 'N/A', 'pill-soon'));
            }

            if (d.ssllabs?.status === 'ready') {
              rows.push(row('SSL Labs TLS Grade', `Grade ${d.ssllabs.grade} · Protokol: ${(d.ssllabs.protocols || []).join(', ')}`, d.ssllabs.grade, /^A/i.test(d.ssllabs.grade) ? 'pill-ok' : 'pill-warn'));
            } else {
              rows.push(row('SSL Labs Server Test', 'Belum ada hasil cache 72 jam terakhir (scan penuh SSL Labs butuh 60–90 detik).', 'On-demand', 'pill-soon'));
            }
            rdapList.innerHTML = rows.join('');
          }

          // W3C + Reputation + Network/ASN/Shodan panel
          const netMeta = document.getElementById('net-meta');
          if (netMeta && d.network?.asn) netMeta.textContent = d.network.asn;
          if (netList) {
            const rows = [];
            if (d.w3c?.available) {
              const sample = d.w3c.samples[0] ? `Contoh baris ${d.w3c.samples[0].line || '-'}: ${d.w3c.samples[0].message}` : 'HTML lolos validasi standar W3C Nu.';
              rows.push(row('W3C Nu HTML Validator', `${d.w3c.errorCount} error · ${d.w3c.warningCount} warning · ${sample}`, d.w3c.errorCount === 0 ? 'Valid' : `${d.w3c.errorCount} Err`, d.w3c.errorCount === 0 ? 'pill-ok' : 'pill-warn'));
            } else {
              rows.push(row('W3C Nu HTML Validator', 'Validator sedang sibuk / timeout.', 'N/A', 'pill-soon'));
            }

            if (d.network?.available) {
              rows.push(row('IP, ASN & Pemilik Jaringan', `IP: ${d.network.ip} · ${d.network.asn || '—'} · ${d.network.org || '—'}${d.network.country ? ` (${d.network.country})` : ''}`, 'ASN OK', 'pill-info'));
              const portTxt = d.network.openPorts.length ? `Port terbuka: ${d.network.openPorts.join(', ')}` : 'Tidak ada port non-standar terindeks.';
              const vulnTxt = d.network.vulns.length ? ` · CVE: ${d.network.vulns.join(', ')}` : ' · 0 CVE terindeks';
              rows.push(row('Shodan InternetDB (Host IP)', `${portTxt}${vulnTxt}`, d.network.vulns.length ? `${d.network.vulns.length} CVE` : 'Bersih', d.network.vulns.length ? 'pill-fail' : 'pill-ok'));
            }

            const uh = d.reputation?.urlhaus;
            rows.push(row('Reputasi Malware (URLhaus)', uh?.status === 'listed' ? `Terdaftar ${uh.urlsCount} URL berbahaya!` : 'Tidak terdaftar di database malware URLhaus (abuse.ch).', uh?.status === 'listed' ? 'Berbahaya' : 'Bersih', uh?.status === 'listed' ? 'pill-fail' : 'pill-ok'));

            const sb = d.reputation?.safeBrowsing;
            if (sb?.status === 'clean' || sb?.status === 'unsafe') {
              rows.push(row('Google Safe Browsing', sb.status === 'clean' ? 'Tidak ada malware/phishing terdeteksi Google.' : `Ancaman: ${sb.matches.join(', ')}`, sb.status === 'clean' ? 'Aman' : 'Bahaya', sb.status === 'clean' ? 'pill-ok' : 'pill-fail'));
            }

            const vt = d.reputation?.virustotal;
            if (vt && (vt.status === 'clean' || vt.status === 'suspicious' || vt.status === 'malicious')) {
              const vtCls = vt.status === 'clean' ? 'pill-ok' : vt.status === 'suspicious' ? 'pill-warn' : 'pill-fail';
              rows.push(row('VirusTotal', `${vt.malicious} malicious · ${vt.suspicious} suspicious · ${vt.harmless}/${vt.totalEngines} engine bersih`, vt.status === 'clean' ? 'Bersih' : `${vt.malicious + vt.suspicious} Flag`, vtCls));
            }

            if (d.crux?.status === 'ok') {
              rows.push(row('CrUX Real-User CWV', `LCP: ${d.crux.lcpMs ?? '—'}ms · INP: ${d.crux.inpMs ?? '—'}ms · CLS: ${d.crux.cls ?? '—'} · FCP: ${d.crux.fcpMs ?? '—'}ms`, 'CrUX', 'pill-ok'));
            }

            if (d.reputation?.greenHosting) {
              const g = d.reputation.greenHosting;
              rows.push(row('Green Web Hosting', g.green ? `Energi hijau terverifikasi (${g.hostedBy || 'Green Provider'})` : 'Belum terdaftar di direktori Green Web Foundation', g.green ? 'Green' : 'Standard', g.green ? 'pill-ok' : 'pill-info'));
            }
            netList.innerHTML = rows.join('');
          }
        })
        .catch(() => {
          setScore('sc-obs', 'N/A');
        });

      // 1C. Google PageSpeed Insights v5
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
              rows.push(row('Real-User CrUX Field Data (28 hari)', `LCP: ${f.lcpMs ?? '—'}ms · INP: ${f.inpMs ?? '—'}ms · CLS: ${f.cls ?? '—'} · TTFB: ${f.ttfbMs ?? '—'}ms`, f.overall || 'CrUX', f.overall === 'FAST' ? 'pill-ok' : 'pill-warn'));
            }
            for (const v of d.vitals) {
              const cls = v.score === null ? 'pill-warn' : v.score >= 0.9 ? 'pill-ok' : v.score >= 0.5 ? 'pill-warn' : 'pill-fail';
              rows.push(row(`${v.key} — ${v.label}`, '', v.value, cls));
            }
            if (d.issues.length) {
              for (const i of d.issues) {
                rows.push(row(`Peluang: ${i.title}`, i.displayValue || '', String(i.score), 'pill-warn'));
              }
            } else {
              rows.push(row('Diagnostik Lighthouse', 'Tidak ada peluang perbaikan berat yang terdeteksi.', 'Optimal', 'pill-ok'));
            }
            psiList.innerHTML = rows.join('');
          }
        })
        .catch((err) => {
          setScore('sc-perf', 'ERR');
          if (psiList) psiList.innerHTML = row('Google PageSpeed gagal', err.message, 'Gagal', 'pill-fail');
        });

      await Promise.allSettled([pAudit, pDeep, pPsi]);
      if (runBtn) runBtn.disabled = false;
      if (lastAudit && statusText) {
        statusText.textContent = `Selesai — ${lastAudit.finalUrl} (${lastAudit.durationMs}ms)`;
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
      downloadFile(
        `web-${lastAudit.host}.json`,
        JSON.stringify({ audit: lastAudit, deep: lastDeep, pagespeed: lastPsi }, null, 2),
        'application/json;charset=utf-8'
      );
    });

    document.getElementById('export-md-btn')?.addEventListener('click', () => {
      if (!lastAudit) return;
      const lines = [
        `# Laporan Web (audit.farkhanmaul.id) — ${lastAudit.finalUrl}`,
        `Tanggal: ${lastAudit.checkedAt} · Durasi Core: ${lastAudit.durationMs}ms`,
        '',
        '## Ringkasan Skor',
        `- Security Headers: ${lastAudit.security.score}/100 (HTTP ${lastAudit.http.status}, TTFB ${lastAudit.http.ttfbMs}ms, CDN: ${lastAudit.http.cdn})`,
        lastDeep?.observatory?.available ? `- Mozilla MDN Observatory: Grade ${lastDeep.observatory.grade} (Skor ${lastDeep.observatory.score})` : '- Mozilla MDN Observatory: N/A',
        lastPsi ? `- Google PageSpeed (${lastPsi.strategy}): Perf ${lastPsi.scores.performance} · A11y ${lastPsi.scores.accessibility} · BP ${lastPsi.scores.bestPractices} · SEO ${lastPsi.scores.seo}` : '- Google PageSpeed: N/A',
        '',
        '## Temuan Prioritas',
        ...(lastAudit.findings.length ? lastAudit.findings.map((f) => `- [${f.severity.toUpperCase()}] (${f.area}) ${f.title} — ${f.rec}`) : ['- Tidak ada temuan kritikal/menengah.']),
        '',
        '## DNS & Email Security',
        `- DNSSEC: ${lastAudit.dns.dnssec ? 'Aktif' : 'Belum'}`,
        `- SPF: ${lastAudit.dns.spfPresent ? 'Ada' : 'Kosong'}`,
        `- DMARC: ${lastAudit.dns.dmarcPresent ? 'Ada' : 'Kosong'}`,
        `- DKIM Selectors: ${lastAudit.dns.dkimSelectorsFound.join(', ') || 'Tidak terdeteksi'}`,
      ];
      downloadFile(`web-${lastAudit.host}.md`, lines.join('\n') + '\n', 'text/markdown;charset=utf-8');
    });

    document.getElementById('print-pdf-btn')?.addEventListener('click', () => window.print());

    // Auto-run shareable query param (?url=...)
    const qp = new URLSearchParams(window.location.search);
    if (qp.get('url')) {
      if (urlInput) urlInput.value = qp.get('url');
      if (stratSelect && (qp.get('strategy') === 'desktop' || qp.get('strategy') === 'mobile')) {
        stratSelect.value = qp.get('strategy');
      }
      runWebAudit(qp.get('url'), stratSelect?.value || 'mobile');
    }
  }

  // =========================================================================
  // 2. AUDITBOT (/bot/)
  // =========================================================================
  const botForm = document.getElementById('bot-form');
  if (botForm) {
    let lastBot = null;
    const botUrl = document.getElementById('bot-url');
    const botBtn = document.getElementById('bot-run-btn');
    const bar = document.getElementById('bot-status-bar');
    const txt = document.getElementById('bot-status-text');
    const acts = document.getElementById('bot-actions');
    const resArea = document.getElementById('bot-results');

    async function runBot(u) {
      lastBot = null;
      if (bar) bar.hidden = false;
      if (acts) acts.hidden = true;
      if (resArea) resArea.hidden = false;
      if (botBtn) botBtn.disabled = true;
      if (txt) txt.textContent = `Memeriksa ${u}...`;

      try {
        const res = await fetch(`/api/bot?url=${encodeURIComponent(u)}`);
        const d = await res.json();
        if (!d.ok) throw new Error(d.error || 'AuditBot gagal');
        lastBot = d;

        const rMeta = document.getElementById('bot-robots-meta');
        if (rMeta) rMeta.textContent = d.robots.found ? 'robots.txt aktif' : 'Tidak ada robots.txt';

        const rList = document.getElementById('bot-robots-list');
        if (rList) {
          rList.innerHTML = d.robots.matrix
            .map((m) => {
              const cls = m.verdict === 'blocked' ? 'pill-fail' : m.verdict === 'partial' ? 'pill-warn' : 'pill-ok';
              const sub = `Kategori: ${m.category} · Rule: ${m.matchedGroup}${m.partialDisallows.length ? ` · Disallow: ${m.partialDisallows.join(', ')}` : ''}`;
              return row(m.bot, sub, m.verdict.toUpperCase(), cls);
            })
            .join('');
        }

        const sList = document.getElementById('bot-sim-list');
        if (sList) {
          sList.innerHTML = d.simulations
            .map((s) =>
              row(
                s.bot,
                `HTTP ${s.status} · ${s.latencyMs}ms${s.server ? ` · ${s.server}` : ''}${s.cfMitigated ? ` · cf-mitigated: ${s.cfMitigated}` : ''}`,
                s.blocked ? 'Diblokir WAF' : s.status >= 200 && s.status < 400 ? 'Diizinkan' : `HTTP ${s.status}`,
                s.blocked ? 'pill-warn' : s.status >= 200 && s.status < 400 ? 'pill-ok' : 'pill-fail'
              )
            )
            .join('');
        }

        const epList = document.getElementById('bot-ep-list');
        if (epList) {
          const ep = d.endpoint;
          const rlKeys = Object.keys(ep.rateLimitHeaders || {});
          epList.innerHTML = [
            row('HTTP Status & Latensi', `Status ${ep.status} · ${ep.latencyMs}ms · Content-Type: ${ep.contentType}`, ep.status >= 200 && ep.status < 400 ? 'OK' : `HTTP ${ep.status}`, ep.status >= 200 && ep.status < 400 ? 'pill-ok' : 'pill-warn'),
            row('Validasi JSON', ep.jsonValid === true ? `Valid JSON · Keys: ${ep.jsonTopKeys.join(', ') || 'array/object'}` : ep.jsonValid === false ? 'Syntax JSON tidak valid' : 'Bukan respons JSON (HTML/Text)', ep.jsonValid === true ? 'Valid JSON' : ep.jsonValid === false ? 'Invalid' : 'Non-JSON', ep.jsonValid === true ? 'pill-ok' : ep.jsonValid === false ? 'pill-fail' : 'pill-info'),
            row('CORS Policy (OPTIONS/GET)', `Allow-Origin: ${ep.cors.allowOrigin || 'tidak diset'} · Methods: ${ep.cors.allowMethods || '—'} · Credentials: ${ep.cors.allowCredentials || '—'}`, ep.cors.allowOrigin === '*' ? 'Public *' : ep.cors.allowOrigin ? 'Scoped' : 'Same-Origin', ep.cors.allowOrigin === '*' ? 'pill-warn' : 'pill-ok'),
            row('Rate-Limit Headers', rlKeys.length ? rlKeys.map((k) => `${k}: ${ep.rateLimitHeaders[k]}`).join(' · ') : 'Tidak mengekspos header X-RateLimit / RateLimit', rlKeys.length ? 'Terpasang' : 'Info', rlKeys.length ? 'pill-ok' : 'pill-info'),
            row('Auth Challenge Header', ep.authHeader || 'Tidak ada WWW-Authenticate header', ep.authHeader ? 'Protected' : 'Publik', 'pill-info'),
          ].join('');
        }

        const dList = document.getElementById('bot-disc-list');
        if (dList) {
          dList.innerHTML = d.endpoint.discovery
            .map((x) => row(x.path, `HTTP ${x.status}${x.contentType ? ` · ${x.contentType}` : ''}`, x.detected ? 'Terdeteksi' : 'Tidak ada', x.detected ? 'pill-ok' : 'pill-soon'))
            .join('');
        }

        if (txt) txt.textContent = `Selesai — ${d.targetUrl}`;
        if (acts) acts.hidden = false;
      } catch (err) {
        if (txt) txt.textContent = `Gagal: ${err.message}`;
      } finally {
        if (botBtn) botBtn.disabled = false;
      }
    }

    botForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (botUrl?.value.trim()) runBot(botUrl.value.trim());
    });
    document.querySelectorAll('[data-bot-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        if (botUrl) botUrl.value = b.dataset.botPreset;
        runBot(b.dataset.botPreset);
      });
    });
    document.getElementById('bot-copy-btn')?.addEventListener('click', (e) => {
      if (lastBot) copyShareUrl(e.currentTarget, { url: lastBot.targetUrl });
    });
    document.getElementById('bot-json-btn')?.addEventListener('click', () => {
      if (lastBot) downloadFile('bot-report.json', JSON.stringify(lastBot, null, 2), 'application/json');
    });
    const qp = new URLSearchParams(window.location.search);
    if (qp.get('url')) {
      if (botUrl) botUrl.value = qp.get('url');
      runBot(qp.get('url'));
    }
  }

  // =========================================================================
  // 3. AUDITAPPS (/apps/)
  // =========================================================================
  const appsForm = document.getElementById('apps-form');
  if (appsForm) {
    let lastApps = null;
    const appsUrl = document.getElementById('apps-url');
    const appsBtn = document.getElementById('apps-run-btn');
    const bar = document.getElementById('apps-status-bar');
    const txt = document.getElementById('apps-status-text');
    const acts = document.getElementById('apps-actions');
    const resArea = document.getElementById('apps-results');

    async function runApps(u) {
      lastApps = null;
      if (bar) bar.hidden = false;
      if (acts) acts.hidden = true;
      if (resArea) resArea.hidden = false;
      if (appsBtn) appsBtn.disabled = true;
      if (txt) txt.textContent = `Memeriksa ${u}...`;

      try {
        const res = await fetch(`/api/apps?url=${encodeURIComponent(u)}`);
        const d = await res.json();
        if (!d.ok) throw new Error(d.error || 'AuditApps gagal');
        lastApps = d;

        const tMeta = document.getElementById('apps-tech-meta');
        if (tMeta) tMeta.textContent = `${d.technologies.length} terdeteksi · ${d.scriptCount} script`;

        const tList = document.getElementById('apps-tech-list');
        if (tList) {
          tList.innerHTML = d.technologies.length
            ? d.technologies.map((t) => row(t.name, t.category, t.category, 'pill-info')).join('')
            : row('Stack minimal / custom', 'Tidak ada signature framework populer di HTML/header.', 'Clean', 'pill-ok');
        }

        const pList = document.getElementById('apps-pwa-list');
        if (pList) {
          const p = d.pwa;
          pList.innerHTML = [
            row('Status Kesiapan PWA', p.ready ? 'Memenuhi syarat dasar instalasi PWA (HTTPS + Manifest valid + Icons)' : 'Belum memenuhi syarat penuh PWA', p.ready ? 'PWA Ready' : 'Belum PWA', p.ready ? 'pill-ok' : 'pill-warn'),
            row('Web App Manifest', p.manifest.found ? `${p.manifest.name || 'Unnamed'} · display: ${p.manifest.display || '-'} · ${p.manifest.iconsCount} ikon` : 'Link rel="manifest" tidak ditemukan', p.manifest.validJson ? 'Valid' : 'Tidak ada', p.manifest.validJson ? 'pill-ok' : 'pill-soon'),
            row('Service Worker & Theme Color', `SW di HTML: ${p.serviceWorkerDetectedInHtml ? 'Terdeteksi' : 'Tidak terlihat di HTML inline'} · theme-color: ${p.themeColor || 'belum diset'}`, p.themeColor ? 'OK' : 'Info', p.themeColor ? 'pill-ok' : 'pill-info'),
          ].join('');
        }

        const lList = document.getElementById('apps-lib-list');
        if (lList) {
          lList.innerHTML = d.libraries.length
            ? d.libraries
                .map((l) =>
                  row(
                    `${l.pkg} @ ${l.version}`,
                    l.vulns.length ? `Kerentanan OSV.dev: ${l.vulns.map((v) => v.id).join(', ')}` : 'Tidak ditemukan CVE diketahui di database OSV.dev.',
                    l.vulns.length ? `${l.vulns.length} CVE` : 'Aman',
                    l.vulns.length ? 'pill-fail' : 'pill-ok'
                  )
                )
                .join('')
            : row('Tidak ada library JS berversi publik di URL script', 'Aset kemungkinan sudah di-bundle/minified atau tanpa library eksternal rentan.', 'Bersih', 'pill-ok');
        }

        const hList = document.getElementById('apps-hyg-list');
        if (hList) {
          const h = d.hygiene;
          const rows = [
            row('security.txt', h.securityTxt.found ? 'Tersedia di /.well-known/security.txt' : 'Tidak ditemukan (opsional)', h.securityTxt.found ? 'Ada' : 'Opsional', h.securityTxt.found ? 'pill-ok' : 'pill-soon'),
            ...h.exposedConfigs.map((c) => row(`Cek Eksposur ${c.path}`, `HTTP ${c.status}`, c.exposed ? 'TEREKSPOS!' : 'Aman', c.exposed ? 'pill-fail' : 'pill-ok')),
            row(
              'Source Map (.js.map)',
              h.sourceMaps.length ? h.sourceMaps.map((m) => `${m.url.split('/').pop()}: ${m.exposed ? 'terbuka' : 'tertutup'}`).join(' · ') : 'Tidak ada file .js origin yang disampel.',
              h.sourceMaps.some((m) => m.exposed) ? 'Terbuka' : 'Aman',
              h.sourceMaps.some((m) => m.exposed) ? 'pill-warn' : 'pill-ok'
            ),
            row('Server / X-Powered-By', `Server: ${h.serverHeader || 'tersembunyi'} · Powered-By: ${h.poweredBy || 'tersembunyi'}`, h.poweredBy ? 'Cek' : 'Rapi', h.poweredBy ? 'pill-warn' : 'pill-ok'),
          ];
          hList.innerHTML = rows.join('');
        }

        if (txt) txt.textContent = `Selesai — ${d.finalUrl}`;
        if (acts) acts.hidden = false;
      } catch (err) {
        if (txt) txt.textContent = `Gagal: ${err.message}`;
      } finally {
        if (appsBtn) appsBtn.disabled = false;
      }
    }

    appsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (appsUrl?.value.trim()) runApps(appsUrl.value.trim());
    });
    document.querySelectorAll('[data-apps-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        if (appsUrl) appsUrl.value = b.dataset.appsPreset;
        runApps(b.dataset.appsPreset);
      });
    });
    document.getElementById('apps-copy-btn')?.addEventListener('click', (e) => {
      if (lastApps) copyShareUrl(e.currentTarget, { url: lastApps.finalUrl });
    });
    document.getElementById('apps-json-btn')?.addEventListener('click', () => {
      if (lastApps) downloadFile(`apps-${lastApps.host}.json`, JSON.stringify(lastApps, null, 2), 'application/json');
    });
    const qp = new URLSearchParams(window.location.search);
    if (qp.get('url')) {
      if (appsUrl) appsUrl.value = qp.get('url');
      runApps(qp.get('url'));
    }
  }

  // =========================================================================
  // 4. AUDITPERSON (/person/)
  // =========================================================================
  const personForm = document.getElementById('person-form');
  if (personForm) {
    let lastPerson = null;
    const ghInput = document.getElementById('person-gh');
    const urlInput = document.getElementById('person-url');
    const emailInput = document.getElementById('person-email');
    const runBtn = document.getElementById('person-run-btn');
    const bar = document.getElementById('person-status-bar');
    const txt = document.getElementById('person-status-text');
    const acts = document.getElementById('person-actions');
    const resArea = document.getElementById('person-results');

    async function sha256Hex(str) {
      const data = new TextEncoder().encode(str.trim().toLowerCase());
      const buf = await crypto.subtle.digest('SHA-256', data);
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }

    personForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      lastPerson = null;
      const gh = ghInput?.value.trim() || '';
      const site = urlInput?.value.trim() || '';
      const email = emailInput?.value.trim() || '';
      if (!gh && !site && !email) return;

      if (bar) bar.hidden = false;
      if (acts) acts.hidden = true;
      if (resArea) resArea.hidden = false;
      if (runBtn) runBtn.disabled = true;
      if (txt) txt.textContent = 'Memeriksa profil publik...';

      try {
        const params = new URLSearchParams();
        if (gh) params.set('github', gh);
        if (site) params.set('url', site);
        if (email) params.set('emailHash', await sha256Hex(email));

        const res = await fetch(`/api/person?${params.toString()}`);
        const d = await res.json();
        if (!d.ok) throw new Error(d.error || 'AuditPerson gagal');
        lastPerson = d;

        const ghList = document.getElementById('person-gh-list');
        if (ghList) {
          const g = d.github;
          ghList.innerHTML = g?.found
            ? [
                row(`${g.name || g.login} (@${g.login})`, g.bio || 'Bio belum diisi', `${g.publicRepos} repo`, 'pill-ok'),
                row('Tautan Website di GitHub', g.blog || 'Belum diisi di profil GitHub', g.blog ? 'Terhubung' : 'Cek', g.blog ? 'pill-ok' : 'pill-warn'),
                row('Kebersihan Repo Sampel', `${g.hygiene.sampledRepos} repo asli · ${g.hygiene.totalStars} stars · Deskripsi: ${g.hygiene.withDescription}/${g.hygiene.sampledRepos} · Lisensi: ${g.hygiene.withLicense}/${g.hygiene.sampledRepos}`, g.hygiene.withLicense > 0 ? 'Baik' : 'Cek', g.hygiene.withLicense > 0 ? 'pill-ok' : 'pill-warn'),
                row('Lokasi & Perusahaan', `${g.location || '—'} · ${g.company || '—'} · Followers: ${g.followers}`, 'Publik', 'pill-info'),
              ].join('')
            : row('Profil GitHub', g?.checked ? 'Username GitHub tidak ditemukan.' : 'Tidak dimasukkan.', 'N/A', 'pill-soon');
        }

        const siteList = document.getElementById('person-site-list');
        if (siteList) {
          const s = d.website;
          siteList.innerHTML = s?.ok
            ? [
                row('Situs Portofolio', `${s.title || s.finalUrl} (${s.apex})`, s.https ? 'HTTPS' : 'HTTP', s.https ? 'pill-ok' : 'pill-fail'),
                row('Schema.org Person (JSON-LD)', s.hasPersonSchema ? 'Terdeteksi @type: Person untuk identitas mesin pencari' : 'Belum memasang JSON-LD Person', s.hasPersonSchema ? 'Ada' : 'Saran', s.hasPersonSchema ? 'pill-ok' : 'pill-warn'),
                row('Keamanan Email Domain Pribadi', `SPF: ${s.emailSecurity.spf ? 'Ada' : 'Kosong'} · DMARC: ${s.emailSecurity.dmarc ? 'Ada' : 'Kosong'}`, s.emailSecurity.spf && s.emailSecurity.dmarc ? 'Aman' : 'Cek', s.emailSecurity.spf && s.emailSecurity.dmarc ? 'pill-ok' : 'pill-warn'),
                row('Verifikasi rel="me"', s.relMeLinks.length ? s.relMeLinks.join(', ') : 'Belum ada atribut rel="me"', s.relMeLinks.length ? `${s.relMeLinks.length} link` : 'Opsional', s.relMeLinks.length ? 'pill-ok' : 'pill-info'),
              ].join('')
            : row('Situs Pribadi', s?.error || 'Tidak dimasukkan.', 'N/A', 'pill-soon');
        }

        const idList = document.getElementById('person-id-list');
        if (idList) {
          const rows = [];
          const gv = d.gravatar;
          rows.push(
            gv?.found
              ? row('Gravatar Publik', `${gv.displayName || '—'} · ${gv.jobTitle || '—'} · ${gv.verifiedAccounts.length} akun terverifikasi`, 'Aktif', 'pill-ok')
              : row('Gravatar Publik', gv?.checked ? 'Profil Gravatar tidak ditemukan untuk hash email tersebut.' : 'Masukkan email opsional untuk memeriksa Gravatar.', 'N/A', 'pill-soon')
          );
          const kg = d.knowledgeGraph;
          rows.push(
            kg?.found
              ? row('Google Knowledge Graph', kg.entities.map((e) => `${e.name} (${e.description || e.types.join('/')})`).join(' · '), 'Terindeks', 'pill-ok')
              : row('Google Knowledge Graph', kg?.checked ? 'Belum muncul sebagai entitas Knowledge Graph Google.' : 'Menunggu nama/query publik.', 'Info', 'pill-info')
          );
          idList.innerHTML = rows.join('');
        }

        const lnkList = document.getElementById('person-links-list');
        if (lnkList) {
          const s = d.website;
          const rows = [];
          if (s?.socialLinks?.length) {
            rows.push(row('Tautan Sosial di Portofolio', s.socialLinks.slice(0, 6).join(' · '), `${s.socialLinks.length} link`, 'pill-ok'));
          } else {
            rows.push(row('Tautan Sosial di Portofolio', 'Tidak ada tautan sosial terdeteksi di HTML awal.', 'Info', 'pill-info'));
          }
          if (s?.subdomainsCount) {
            rows.push(row('Subdomain Publik (crt.sh)', `${s.subdomainsCount} subdomain: ${s.subdomains.slice(0, 10).join(', ')}`, `${s.subdomainsCount} sub`, 'pill-info'));
          }
          lnkList.innerHTML = rows.join('');
        }

        if (txt) txt.textContent = 'Selesai (data publik).';
        if (acts) acts.hidden = false;
      } catch (err) {
        if (txt) txt.textContent = `Gagal: ${err.message}`;
      } finally {
        if (runBtn) runBtn.disabled = false;
      }
    });

    document.getElementById('person-json-btn')?.addEventListener('click', () => {
      if (lastPerson) downloadFile('person-report.json', JSON.stringify(lastPerson, null, 2), 'application/json');
    });

    document.querySelectorAll('[data-person-gh]').forEach((b) => {
      b.addEventListener('click', () => {
        if (ghInput) ghInput.value = b.dataset.personGh || '';
        if (urlInput) urlInput.value = b.dataset.personUrl || '';
        if (emailInput) emailInput.value = '';
        personForm.requestSubmit();
      });
    });
  }

  // =========================================================================
  // 5. THEME TOGGLE (SHARED)
  // =========================================================================
  const themeBtn = document.getElementById('theme-btn');
  const themeLbl = document.getElementById('theme-lbl');
  try {
    const t = localStorage.getItem('audit-theme') || localStorage.getItem('pw-theme');
    if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t;
  } catch {}
  const syncTheme = () => {
    if (themeLbl) themeLbl.textContent = document.documentElement.dataset.theme === 'dark' ? 'Terang' : 'Gelap';
  };
  syncTheme();
  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('audit-theme', next); } catch {}
    syncTheme();
  });
})();

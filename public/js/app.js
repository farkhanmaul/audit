(() => {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const scoreCls = (n) => (n >= 90 ? 'score-good' : n >= 60 ? 'score-mid' : 'score-bad');
  const setScore = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('score-good', 'score-mid', 'score-bad');
    if (typeof val === 'number') {
      el.textContent = String(val);
      el.classList.add(scoreCls(val));
    } else {
      el.textContent = val;
    }
  };

  let lastAudit = null;
  let lastPsi = null;

  const form = document.getElementById('audit-form');
  const urlInput = document.getElementById('url-input');
  const stratSelect = document.getElementById('strategy-select');
  const runBtn = document.getElementById('run-btn');
  const statusBar = document.getElementById('status-bar');
  const statusText = document.getElementById('status-text');
  const exportBtn = document.getElementById('export-btn');
  const resultsArea = document.getElementById('results-area');

  async function runAudit(targetUrl, strategy) {
    lastAudit = null;
    lastPsi = null;
    if (statusBar) statusBar.hidden = false;
    if (exportBtn) exportBtn.hidden = true;
    if (resultsArea) resultsArea.hidden = false;
    if (runBtn) runBtn.disabled = true;
    if (statusText) statusText.textContent = `Menjalankan audit live HTTP/DNS/SEO & Google PageSpeed (${strategy}) untuk ${targetUrl}...`;

    setScore('sc-sec', '…');
    setScore('sc-perf', '…');
    setScore('sc-a11y', '…');
    setScore('sc-bp', '…');
    setScore('sc-seo', '…');
    const psiList = document.getElementById('psi-list');
    if (psiList) {
      psiList.innerHTML = '<li class="check-item"><span>Menunggu respons live dari Google PageSpeed Insights (±10–15 detik)...</span><span class="pill pill-warn">Proses</span></li>';
    }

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

        const secList = document.getElementById('sec-list');
        if (secList) {
          secList.innerHTML = d.security.headers
            .map(
              (h) => `
              <li class="check-item">
                <div><strong>${esc(h.label)}</strong><div class="mono muted">${esc(h.value || 'Header belum terpasang')}</div></div>
                <span class="pill ${h.present ? 'pill-ok' : 'pill-fail'}">${h.present ? 'Ada' : 'Kosong'}</span>
              </li>`
            )
            .join('');
        }

        const dnsList = document.getElementById('dns-list');
        if (dnsList) {
          const rows = [
            ['HTTPS Enforced', d.http.https ? d.finalUrl : 'Tidak HTTPS', d.http.https],
            ['DNSSEC Validated', d.dns.dnssec ? 'Aktif (AD Flag)' : 'Belum aktif', d.dns.dnssec],
            ['SPF Record (Email)', d.dns.spf || 'Belum ada record SPF', d.dns.spfPresent],
            ['DMARC Policy (Email)', d.dns.dmarc || 'Belum ada record DMARC', d.dns.dmarcPresent],
            ['CAA Record (SSL)', d.dns.caaPresent ? 'Aktif' : 'Belum diset', d.dns.caaPresent],
            ['Resolusi IP & Server', `IPv4: ${d.dns.ipv4Count} · IPv6: ${d.dns.ipv6Count} · MX: ${d.dns.mxCount} · ${d.http.server}`, d.dns.ipv4Count > 0],
          ];
          dnsList.innerHTML = rows
            .map(
              ([lbl, val, ok]) => `
              <li class="check-item">
                <div><strong>${esc(lbl)}</strong><div class="mono muted">${esc(val)}</div></div>
                <span class="pill ${ok ? 'pill-ok' : 'pill-warn'}">${ok ? 'OK' : 'Cek'}</span>
              </li>`
            )
            .join('');
        }

        const seoList = document.getElementById('seo-list');
        if (seoList) {
          const s = d.seo;
          const rows = [
            ['Tag <title>', s.title ? `${s.title} (${s.titleLength} kar)` : 'Tidak ditemukan', Boolean(s.title)],
            ['Meta Description', s.description ? `${s.description.slice(0, 90)} (${s.descriptionLength} kar)` : 'Tidak ditemukan', Boolean(s.description)],
            ['Canonical URL', s.canonical || 'Tidak diset', Boolean(s.canonical)],
            ['Open Graph (Title & Image)', `og:title=${s.ogTitlePresent ? 'OK' : 'Kosong'} · og:image=${s.ogImagePresent ? 'OK' : 'Kosong'}`, s.ogTitlePresent && s.ogImagePresent],
            ['Struktur HTML & Mobile', `lang="${s.lang || 'kosong'}" · H1=${s.h1Count} · viewport=${s.hasViewport ? 'OK' : 'Kosong'}`, Boolean(s.lang) && s.h1Count === 1 && s.hasViewport],
            ['Crawlability (robots & sitemap)', `robots.txt=${s.robotsTxt ? '200' : 'Kosong'} · sitemap=${s.sitemap ? '200' : 'Kosong'}`, s.robotsTxt && s.sitemap],
          ];
          seoList.innerHTML = rows
            .map(
              ([lbl, val, ok]) => `
              <li class="check-item">
                <div><strong>${esc(lbl)}</strong><div class="mono muted">${esc(val)}</div></div>
                <span class="pill ${ok ? 'pill-ok' : 'pill-warn'}">${ok ? 'OK' : 'Perlu Cek'}</span>
              </li>`
            )
            .join('');
        }
      })
      .catch((err) => {
        if (statusText) statusText.textContent = `Error audit HTTP/DNS: ${err.message}`;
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
          const vitalRows = d.vitals
            .map((v) => {
              const cls = v.score === null ? 'pill-warn' : v.score >= 0.9 ? 'pill-ok' : v.score >= 0.5 ? 'pill-warn' : 'pill-fail';
              return `
                <li class="check-item">
                  <div><strong>${esc(v.key)} — ${esc(v.label)}</strong></div>
                  <span class="pill ${cls}">${esc(v.value)}</span>
                </li>`;
            })
            .join('');
          const issueRows = d.issues.length
            ? d.issues
                .map(
                  (i) => `
                  <li class="check-item">
                    <div><strong>Peluang Perbaikan:</strong> ${esc(i.title)} <span class="mono muted">${esc(i.displayValue)}</span></div>
                    <span class="pill pill-warn">${i.score}</span>
                  </li>`
                )
                .join('')
            : '<li class="check-item"><span>Tidak ada peluang perbaikan berat dari Google Lighthouse.</span><span class="pill pill-ok">Sempurna</span></li>';
          psiList.innerHTML = vitalRows + issueRows;
        }
      })
      .catch((err) => {
        setScore('sc-perf', 'ERR');
        if (psiList) {
          psiList.innerHTML = `<li class="check-item"><span>Google PageSpeed gagal: ${esc(err.message)}</span><span class="pill pill-fail">Gagal</span></li>`;
        }
      });

    await Promise.allSettled([pAudit, pPsi]);
    if (runBtn) runBtn.disabled = false;
    if (lastAudit && statusText) {
      statusText.textContent = `Audit live selesai untuk ${lastAudit.finalUrl} (${new Date().toLocaleTimeString('id-ID')}).`;
      if (exportBtn) exportBtn.hidden = false;
    }
  }

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const u = urlInput?.value.trim();
    if (!u) return;
    runAudit(u, stratSelect?.value || 'mobile');
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (urlInput) urlInput.value = btn.dataset.preset;
      runAudit(btn.dataset.preset, stratSelect?.value || 'mobile');
    });
  });

  exportBtn?.addEventListener('click', () => {
    if (!lastAudit) return;
    const lines = [
      `# Laporan AuditWeb (audit.farkhanmaul.id) — ${lastAudit.finalUrl}`,
      `Tanggal: ${lastAudit.checkedAt}`,
      '',
      '## Skor Utama',
      `- Security Headers: ${lastAudit.security.score}/100 (HTTP ${lastAudit.http.status}, TTFB ${lastAudit.http.ttfbMs}ms)`,
      lastPsi
        ? `- Google PageSpeed (${lastPsi.strategy}): Performance ${lastPsi.scores.performance} · Accessibility ${lastPsi.scores.accessibility} · Best Practices ${lastPsi.scores.bestPractices} · SEO ${lastPsi.scores.seo}`
        : '- Google PageSpeed: Tidak tersedia',
      '',
      '## HTTP Security Headers',
      ...lastAudit.security.headers.map((h) => `- ${h.label}: ${h.present ? 'ADA' : 'KOSONG'}`),
      '',
      '## DNS & Email Security',
      `- DNSSEC: ${lastAudit.dns.dnssec ? 'Aktif' : 'Belum'}`,
      `- SPF: ${lastAudit.dns.spfPresent ? 'Ada' : 'Kosong'}`,
      `- DMARC: ${lastAudit.dns.dmarcPresent ? 'Ada' : 'Kosong'}`,
      `- CAA: ${lastAudit.dns.caaPresent ? 'Ada' : 'Kosong'}`,
    ];
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `auditweb-${lastAudit.host}.md`;
    a.click();
  });

  // Theme toggle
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

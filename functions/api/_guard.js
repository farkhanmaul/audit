export function normalizeAndValidateUrl(raw) {
  if (!raw || typeof raw !== 'string') return { ok: false, error: 'URL wajib diisi.' };
  let trimmed = raw.trim();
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
  const host = u.hostname.toLowerCase();
  if (
    !host ||
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
    host.includes(':')
  ) {
    return { ok: false, error: 'Hanya domain publik yang diizinkan (IP/localhost diblokir demi keamanan SSRF).' };
  }
  return { ok: true, url: u.toString(), host };
}

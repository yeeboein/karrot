'use strict';
// Site icons are fetched through the browsing session, so they obey the active
// VPN or Tor and the blockers. The interface only ever receives data: URLs.
const MAX_BYTES = 256 * 1024;
const MAX_STORED = 90000; // longest data: URL kept on the home screen
const MAX_HTML = 600 * 1024;
// One cache per session, so an incognito window never shares one.
let caches = new WeakMap();

// Content types are unreliable for icons, so check the file's first bytes.
function sniffImage(buffer) {
  const head = buffer.subarray(0, 256);
  const hex = head.subarray(0, 12).toString('hex');
  if (hex.startsWith('89504e47')) return 'image/png';
  if (hex.startsWith('00000100')) return 'image/x-icon';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex.startsWith('47494638')) return 'image/gif';
  if (hex.startsWith('52494646') && hex.slice(16) === '57454250') return 'image/webp';
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg[\s>]/i.test(head.toString('utf8'))) return 'image/svg+xml';
  return null;
}

async function fetchIcon(ses, url) {
  if (/^data:image\//i.test(url)) return url.length <= MAX_BYTES ? url : '';
  if (!/^https?:/i.test(url)) return '';
  if (!caches.has(ses)) caches.set(ses, new Map());
  const cache = caches.get(ses);
  if (cache.has(url)) return cache.get(url);
  try {
    const res = await ses.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (!res.ok) return '';
    const buffer = Buffer.from(await res.arrayBuffer());
    const type = sniffImage(buffer);
    if (!type || buffer.length > MAX_BYTES) return '';
    const data = `data:${type};base64,${buffer.toString('base64')}`;
    if (cache.size > 300) cache.clear();
    cache.set(url, data);
    return data;
  } catch {
    return '';
  }
}

// Icon addresses named by a page, best first. Large touch icons look best on a tile.
function iconCandidates(html, pageUrl) {
  const found = [];
  for (const [tag] of String(html).matchAll(/<link\b[^>]*>/gi)) {
    const attr = (name) => {
      const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
      return m ? (m[1] ?? m[2] ?? m[3]) : '';
    };
    const rel = attr('rel').toLowerCase().split(/\s+/);
    const touch = rel.some((r) => r.startsWith('apple-touch-icon'));
    if (!touch && !rel.includes('icon')) continue;
    let url;
    try { url = new URL(attr('href').replace(/&amp;/g, '&'), pageUrl); } catch { continue; }
    if (!attr('href') || !/^https?:$/.test(url.protocol)) continue;
    const size = Math.max(0, ...[...attr('sizes').matchAll(/(\d+)x\d+/gi)].map((m) => Number(m[1])));
    const svg = /\.svg(\?|$)/i.test(url.pathname) || /svg/i.test(attr('type'));
    // Very large files are usually too big to store, so aim for about 180px.
    const score = (touch ? 1000 : svg ? 900 : size >= 48 ? 800 : 100) - Math.abs((size || (touch ? 180 : 32)) - 180) / 10;
    found.push({ url: url.toString(), score });
  }
  const ordered = found.sort((a, b) => b.score - a.score).map((f) => f.url);
  return [...new Set([...ordered.slice(0, 4), new URL('/favicon.ico', pageUrl).toString()])];
}

// Reads only as far as the end of <head>.
async function readHead(response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let html = '';
  while (html.length < MAX_HTML) {
    const { done, value } = await reader.read();
    if (done) break;
    html += decoder.decode(value, { stream: true });
    if (/<\/head>/i.test(html)) break;
  }
  reader.cancel().catch(() => {});
  return html;
}

// The best icon for a website that is small enough to keep. `shrink` may resize big images.
async function findSiteIcon(ses, pageUrl, shrink) {
  if (!/^https?:/i.test(pageUrl)) return '';
  let html = '';
  let base = pageUrl;
  try {
    const res = await ses.fetch(pageUrl, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
    base = res.url || pageUrl;
    html = await readHead(res);
  } catch { /* fall back to /favicon.ico */ }
  for (const url of iconCandidates(html, base)) {
    let data = await fetchIcon(ses, url);
    if (data && data.length >= MAX_STORED) data = shrink ? shrink(data) : '';
    if (data && data.length < MAX_STORED) return data;
  }
  return '';
}

module.exports = {
  fetchIcon, findSiteIcon, iconCandidates, sniffImage, MAX_STORED,
  clearIcons: () => { caches = new WeakMap(); },
};

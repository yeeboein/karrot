'use strict';
// Pure helpers for the address bar, keyboard shortcuts, and user scripts.

// Turns address bar text into a URL: either a navigation or a search.
function resolveInput(input, searchTemplate) {
  const value = String(input).trim();
  if (!value) return null;
  const search = () => searchTemplate.replace('%s', () => encodeURIComponent(value));

  if (/^(https?|karrot):\/\//i.test(value)) {
    try { return new URL(value).toString(); } catch { return search(); }
  }
  if (/\s/.test(value)) return search();

  const authority = value.split(/[/?#]/)[0];
  if (authority.includes('@')) return search();
  const host = authority.replace(/:\d+$/, '');
  const looksLikeHost = host === 'localhost' || /^\[[0-9a-f:]+\]$/i.test(host) ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    /^([\p{L}\p{N}-]+\.)+(\p{L}{2,}|xn--[a-z0-9-]+)$/iu.test(host);
  if (!looksLikeHost) return search();
  // HTTPS-only mode exempts local and onion addresses, so those start as http.
  const plain = host === 'localhost' || host.startsWith('127.') || /\.onion$/i.test(host);
  try { return new URL(`${plain ? 'http' : 'https'}://${value}`).toString(); } catch { return search(); }
}

const KEY_ALIASES = {
  arrowleft: 'left', arrowright: 'right', arrowup: 'up', arrowdown: 'down', ' ': 'space',
  del: 'delete', esc: 'escape', plus: '+',
};

function normalizeCombo(ctrl, alt, shift, keyName) {
  let k = String(keyName).toLowerCase();
  k = KEY_ALIASES[k] || k;
  return `${ctrl ? 'ctrl+' : ''}${alt ? 'alt+' : ''}${shift ? 'shift+' : ''}${k}`;
}

function parseAccelerator(accel) {
  const parts = String(accel).split(/\+(?!$)/).map((p) => p.trim().toLowerCase());
  const keyName = parts.pop();
  if (!keyName) return null;
  return normalizeCombo(
    parts.includes('ctrl') || parts.includes('cmd'), parts.includes('alt'),
    parts.includes('shift'), keyName,
  );
}

// `input` is Electron's before-input-event payload.
function matchShortcut(input, keys) {
  if (input.type !== 'keyDown') return null;
  const pressed = normalizeCombo(input.control || input.meta, input.alt, input.shift, input.key);
  return Object.keys(keys).find((action) => parseAccelerator(keys[action]) === pressed) || null;
}

function parseUserScript(source) {
  const block = source.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  if (!block) return null;
  const matches = [...block[1].matchAll(/\/\/\s*@(?:match|include)\s+(\S+)/g)].map((m) => m[1]);
  return { matches, source };
}

function globToRegExp(glob) {
  return new RegExp(`^${glob.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
}

// Matches scheme, host, and path separately so a host wildcard cannot spill into the path.
function matchesPattern(pattern, url) {
  const m = pattern.match(/^(\*|https?):\/\/([^/]+)(\/.*)$/);
  if (!m) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  const [, scheme, host, pathPattern] = m;
  if (!/^https?:$/.test(u.protocol)) return false;
  if (scheme !== '*' && u.protocol !== `${scheme}:`) return false;
  if (host !== '*') {
    if (host.startsWith('*.')) {
      const base = host.slice(2);
      if (u.hostname !== base && !u.hostname.endsWith(`.${base}`)) return false;
    } else if (u.hostname !== host) return false;
  }
  return globToRegExp(pathPattern).test(u.pathname + u.search);
}

module.exports = { resolveInput, parseAccelerator, matchShortcut, parseUserScript, matchesPattern };

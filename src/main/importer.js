'use strict';
// Brings bookmarks and the list of extensions over from other browsers. It reads
// only each profile's Bookmarks file and extension manifests, never passwords,
// cookies or history, and only when the user asks.
const fs = require('fs');
const path = require('path');

const MAX_BOOKMARKS = 5000;
const MAX_FILE = 20 * 1024 * 1024;

const CHROMIUM_BROWSERS = [
  ['chrome', 'Google Chrome', 'LOCALAPPDATA', 'Google/Chrome/User Data'],
  ['edge', 'Microsoft Edge', 'LOCALAPPDATA', 'Microsoft/Edge/User Data'],
  ['brave', 'Brave', 'LOCALAPPDATA', 'BraveSoftware/Brave-Browser/User Data'],
  ['vivaldi', 'Vivaldi', 'LOCALAPPDATA', 'Vivaldi/User Data'],
  ['chromium', 'Chromium', 'LOCALAPPDATA', 'Chromium/User Data'],
  ['opera', 'Opera', 'APPDATA', 'Opera Software/Opera Stable'],
  ['operagx', 'Opera GX', 'APPDATA', 'Opera Software/Opera GX Stable'],
];

const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const isDir = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

function readJson(file) {
  if (fs.statSync(file).size > MAX_FILE) throw new Error('That file is too large.');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Where the same browsers keep their profiles on a Mac and on Linux.
const MAC_FOLDERS = {
  chrome: 'Google/Chrome', edge: 'Microsoft Edge', brave: 'BraveSoftware/Brave-Browser', vivaldi: 'Vivaldi',
  chromium: 'Chromium', opera: 'com.operasoftware.Opera', operagx: 'com.operasoftware.OperaGX',
};
const LINUX_FOLDERS = {
  chrome: 'google-chrome', edge: 'microsoft-edge', brave: 'BraveSoftware/Brave-Browser', vivaldi: 'vivaldi',
  chromium: 'chromium', opera: 'opera',
};

function profileRoots(env, platform) {
  if (platform === 'win32') {
    return CHROMIUM_BROWSERS.filter(([, , root]) => env[root])
      .map(([id, browser, root, relative]) => [id, browser, path.join(env[root], ...relative.split('/'))]);
  }
  if (!env.HOME) return [];
  const folders = platform === 'darwin' ? MAC_FOLDERS : LINUX_FOLDERS;
  const root = platform === 'darwin' ? path.join(env.HOME, 'Library', 'Application Support')
    : env.XDG_CONFIG_HOME || path.join(env.HOME, '.config');
  return CHROMIUM_BROWSERS.filter(([id]) => folders[id]).map(([id, browser]) => [id, browser, path.join(root, ...folders[id].split('/'))]);
}

// Profiles found on this computer. The id is what pages send back; they never send paths.
function detectProfiles(env = process.env, platform = process.platform) {
  const found = [];
  for (const [id, browser, base] of profileRoots(env, platform)) {
    const names = ['', ...list(base).filter((n) => n === 'Default' || /^Profile \d+$/.test(n))];
    for (const name of names) {
      const dir = path.join(base, name);
      const bookmarks = isFile(path.join(dir, 'Bookmarks'));
      const extensions = isDir(path.join(dir, 'Extensions'));
      if (bookmarks || extensions) {
        found.push({ id: `${id}:${name}`, browser, profile: name || 'Default', dir, bookmarks, extensions });
      }
    }
  }
  return found;
}

const clip = (text, length) => String(text || '').slice(0, length);

function bookmark(title, url, folder) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.length > 4000) return null;
  return { title: clip(title, 300) || clip(url, 300), url, folder: clip(folder, 300) };
}

// The "Bookmarks" file used by Chrome and browsers built like it.
function parseChromiumBookmarks(data) {
  const out = [];
  const walk = (node, folder, depth) => {
    if (!node || depth > 30 || out.length >= MAX_BOOKMARKS) return;
    if (node.type === 'url') {
      const item = bookmark(node.name, node.url, folder);
      if (item) out.push(item);
      return;
    }
    const next = [folder, node.name].filter(Boolean).join(' / ');
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, next, depth + 1);
  };
  for (const root of Object.values(data?.roots || {})) walk(root, '', 0);
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
const decode = (text) => text.replace(/<[^>]*>/g, '')
  .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_m, name) => ENTITIES[name])
  .replace(/&#(\d+);/g, (m, code) => (Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : m)).trim();

// The HTML bookmarks file that every major browser can export.
function parseBookmarksHtml(html) {
  const out = [];
  const folders = [];
  let heading = '';
  const token = /<H3[^>]*>([\s\S]*?)<\/H3>|<A\s[^>]*?HREF\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/A>|<DL[\s>]|<\/DL>/gi;
  for (const m of String(html).matchAll(token)) {
    if (m[1] !== undefined) heading = decode(m[1]);
    else if (m[2] !== undefined) {
      const item = bookmark(decode(m[3]), decode(m[2]), folders.filter(Boolean).join(' / '));
      if (item) out.push(item);
      if (out.length >= MAX_BOOKMARKS) break;
    } else if (m[0].startsWith('</')) folders.pop();
    else { folders.push(heading); heading = ''; }
  }
  return out;
}

function readProfileBookmarks(profile) {
  return parseChromiumBookmarks(readJson(path.join(profile.dir, 'Bookmarks')));
}

// Names like __MSG_appName__ are looked up in the extension's own translations.
function localised(dir, manifest, value) {
  const key = String(value || '').match(/^__MSG_(.+)__$/)?.[1];
  if (!key) return clip(value, 100);
  for (const locale of [manifest.default_locale, 'en', 'en_US']) {
    if (!/^[\w-]+$/.test(locale || '')) continue;
    try {
      const messages = readJson(path.join(dir, '_locales', locale, 'messages.json'));
      const name = Object.keys(messages).find((k) => k.toLowerCase() === key.toLowerCase());
      if (name) return clip(messages[name].message, 100);
    } catch { /* try the next language */ }
  }
  return '';
}

function readProfileExtensions(profile) {
  const root = path.join(profile.dir, 'Extensions');
  const out = [];
  for (const id of list(root).filter((n) => /^[a-p]{32}$/.test(n))) {
    const version = list(path.join(root, id)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    if (!version) continue;
    const dir = path.join(root, id, version);
    try {
      const manifest = readJson(path.join(dir, 'manifest.json'));
      if (manifest.theme || manifest.app) continue; // themes and old Chrome apps
      out.push({
        id,
        name: localised(dir, manifest, manifest.name) || id,
        permissions: [...(manifest.permissions || []), ...(manifest.host_permissions || [])]
          .filter((p) => typeof p === 'string').slice(0, 30),
        supported: manifest.manifest_version === 3,
      });
    } catch { /* unreadable or damaged */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// Adds new addresses only, and reports how many were added.
function mergeBookmarks(existing, incoming) {
  const seen = new Set(existing.map((b) => b.url));
  const items = [...existing];
  for (const item of incoming) {
    if (seen.has(item.url) || items.length >= MAX_BOOKMARKS) continue;
    seen.add(item.url);
    items.push(item);
  }
  return { items, added: items.length - existing.length };
}

module.exports = {
  detectProfiles, parseChromiumBookmarks, parseBookmarksHtml, readProfileBookmarks,
  readProfileExtensions, mergeBookmarks,
};

'use strict';
// Karrot's fixes to electron-chrome-extensions (MIT). npm runs this after every
// install, so the fixes survive reinstalling. It is safe to run more than once.
const fs = require('fs');
const path = require('path');

const DIST = path.join(__dirname, '..', 'node_modules', 'electron-chrome-extensions', 'dist');
const MARK = '// Karrot fix:';

// Whether access to the pattern `have` includes everything in the pattern `want`,
// as Chrome decides it. For example, "https://*/*" includes "https://example.com/*".
function covers(have, want) {
  if (have === want || have === '<all_urls>') return true;
  const split = (p) => /^(\*|[a-z-]+):\/\/([^/]*)(\/.*)$/i.exec(String(p));
  const a = split(have);
  const b = split(want);
  if (!a || !b) return false;
  const scheme = a[1] === b[1] || (a[1] === '*' && /^(https?|\*)$/.test(b[1]));
  const host = a[2] === '*' || a[2] === b[2] ||
    (a[2].startsWith('*.') && (b[2] === a[2].slice(2) || b[2].endsWith(a[2].slice(1))));
  const escaped = a[3].split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return scheme && host && new RegExp(`^${escaped}$`).test(b[3]);
}

const PATCHES = [
  {
    file: 'chrome-extension-api.preload.js',
    find: /^[ \t]*(Object\.freeze\(chrome\);|\/\/ Karrot: not frozen.*)$/m,
    replace: `      ${MARK} newer Chromium also offers extensions "browser", which must be the same
      // object as "chrome", or extensions that prefer it get Electron's unfinished APIs.
      // "chrome" is also left unfrozen, because some extensions wrap it.
      if (globalThis.browser && globalThis.browser !== chrome) {
        Object.defineProperty(globalThis, "browser", { value: chrome, configurable: true, enumerable: true, writable: true });
      }`,
  },
  {
    // Permission for all websites includes permission for any one website.
    file: 'cjs/index.js',
    find: 'const hasOrigins = permissions.origins ? permissions.origins.every((origin) => currentPermissions.origins.includes(origin)) : true;',
    replace: `${MARK} match website patterns the way Chrome does.
      const covers = ${covers.toString()};
      const hasOrigins = permissions.origins ? permissions.origins.every((origin) => currentPermissions.origins.some((have) => covers(have, origin))) : true;`,
  },
  {
    // Ask the browser only for access the extension does not already have.
    file: 'cjs/index.js',
    find: 'const granted = await this.ctx.store.requestPermissions(extension, request);',
    replace: `${MARK} nothing to ask when it already has all of it; otherwise it must have declared it.
      if (this.contains({ extension }, request)) return true;
      const optional = [...extension.manifest.optional_host_permissions || [], ...extension.manifest.optional_permissions || []];
      const allowedOrigins = [...this.permissionMap.get(extension.id).origins, ...optional];
      if (!(request.origins || []).every((origin) => allowedOrigins.some((have) => (${covers.toString()})(have, origin)))) return false;
      const granted = await this.ctx.store.requestPermissions(extension, request);`,
  },
];

function patch(source, item) {
  if (source.includes(item.replace)) return source;
  const found = typeof item.find === 'string' ? source.includes(item.find) : item.find.test(source);
  if (found) return source.replace(item.find, () => item.replace);
  if (item.file.endsWith('preload.js') && source.includes(MARK)) return source;
  throw new Error(`electron-chrome-extensions has changed; check tools/patch_extensions.js (${item.file})`);
}

function apply(dist = DIST) {
  let changed = 0;
  for (const item of PATCHES) {
    const file = path.join(dist, item.file);
    const before = fs.readFileSync(file, 'utf8');
    const after = patch(before, item);
    if (after !== before) { fs.writeFileSync(file, after); changed++; }
  }
  return changed;
}

if (require.main === module) console.log(`extension library: ${apply()} fix(es) applied`);

module.exports = { apply, covers, PATCHES, MARK, DIST };

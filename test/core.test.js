'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const P = require('../src/main/privacy');
const U = require('../src/main/util');
const S = require('../src/main/settings');
const T = require('../src/main/tor');
const V = require('../src/main/vpn');
const I = require('../src/main/icons');
const { FilterLists } = require('../src/main/filters');

const ctx = (extra = {}) => ({
  torMode: false, protectedMode: false, ready: false, adSet: new Set(['doubleclick.net']),
  trackerSet: new Set(['google-analytics.com']), allowSet: new Set(), blockAds: true, blockTrackers: true, blockThirdPartyCookies: true, httpsOnly: true, stripParams: true,
  trackingParams: P.TRACKING_PARAMS, referrerPolicy: 'origin', sendGpc: true, javascript: true,
  siteRules: {}, acceptLanguage: '', httpAllowed: new Set(), ...extra,
});
const req = (url, resourceType = 'mainFrame', topUrl = url) => ({ url, resourceType, topUrl });

test('site detection handles two-level suffixes', () => {
  assert.equal(P.siteOf('a.b.example.co.uk'), 'example.co.uk');
  assert.equal(P.siteOf('www.example.com.'), 'example.com');
  assert.equal(P.isThirdParty('https://cdn.example.com/x', 'https://example.com/'), false);
  assert.equal(P.isThirdParty('https://a.github.io/', 'https://b.github.io/'), true);
});

test('VPN and Tor modes block everything until connected', () => {
  assert.deepEqual(P.decideRequest(req('https://example.com/'), ctx({ protectedMode: true })), { cancel: 'not-connected' });
  assert.deepEqual(P.decideRequest(req('https://example.com/'), ctx({ protectedMode: true, ready: true })), {});
});

test('onion addresses are refused outside Tor and left on http inside it', () => {
  assert.equal(P.decideRequest(req('http://abc.onion/'), ctx()).cancel, 'onion-without-tor');
  assert.deepEqual(P.decideRequest(req('http://abc.onion/'), ctx({ torMode: true, protectedMode: true, ready: true })), {});
});

test('web pages cannot reach the local network', () => {
  const probe = req('http://127.0.0.1:8080/', 'xhr', 'https://example.com/');
  assert.equal(P.decideRequest(probe, ctx()).cancel, 'local-network');
});

test('trackers are blocked only as third parties, with exceptions', () => {
  const ad = req('https://ad.doubleclick.net/x.js', 'script', 'https://example.com/');
  assert.equal(P.decideRequest(ad, ctx()).cancel, 'ad');
  const tracker = req('https://www.google-analytics.com/a.js', 'script', 'https://example.com/');
  assert.equal(P.decideRequest(tracker, ctx()).cancel, 'tracker');
  assert.deepEqual(P.decideRequest(tracker, ctx({ blockTrackers: false })), {});
  assert.equal(P.decideRequest(ad, ctx({ blockTrackers: false })).cancel, 'ad');
  assert.deepEqual(P.decideRequest(ad, ctx({ siteRules: { 'example.com': { blockAds: false } } })), {});
  assert.deepEqual(P.decideRequest(ad, ctx({ allowSet: new Set(['doubleclick.net']) })), {});
  assert.deepEqual(P.decideRequest(req('https://doubleclick.net/'), ctx()), {});
});

test('HTTPS upgrade and tracking parameter removal', () => {
  assert.equal(P.decideRequest(req('http://example.com/a?utm_source=x&q=a%20b&fbclid=1'), ctx()).redirectURL,
    'https://example.com/a?q=a%20b');
  assert.deepEqual(P.decideRequest(req('http://example.com/'), ctx({ httpAllowed: new Set(['example.com']) })), {});
});

test('headers: third-party cookies and referrers are removed', () => {
  const info = req('https://other.net/p', 'image', 'https://example.com/page');
  const out = P.rewriteRequestHeaders({ Cookie: 'a=1', Referer: 'https://example.com/page?secret=1' }, info, ctx());
  assert.equal(out.Cookie, undefined);
  assert.equal(out.Referer, 'https://example.com/');
  assert.equal(out['Sec-GPC'], '1');
  assert.equal(P.rewriteResponseHeaders({ 'set-cookie': ['a=1'] }, info, ctx())['set-cookie'], undefined);
});

test('disabling JavaScript adds a CSP header', () => {
  const out = P.rewriteResponseHeaders({}, req('https://example.com/'), ctx({ javascript: false }));
  assert.match(out['Content-Security-Policy'][0], /script-src 'none'/);
});

test('blocklist formats', () => {
  assert.deepEqual(P.parseBlocklist('# c\n0.0.0.0 ads.test\n||track.test^\nplain.test\nnot a domain\n127.0.0.1 localhost'),
    ['ads.test', 'track.test', 'plain.test']);
});

test('address bar resolves URLs and searches', () => {
  const t = 'https://s.test/?q=%s';
  assert.equal(U.resolveInput('example.com/a', t), 'https://example.com/a');
  assert.equal(U.resolveInput('abc.onion', t), 'http://abc.onion/');
  assert.equal(U.resolveInput('localhost:3000', t), 'http://localhost:3000/');
  assert.equal(U.resolveInput('hello world', t), 'https://s.test/?q=hello%20world');
  assert.equal(U.resolveInput('javascript:alert(1)', t), 'https://s.test/?q=javascript%3Aalert(1)');
  assert.ok(U.resolveInput('file:///etc/passwd', t).startsWith(t.split('%s')[0]));
});

test('shortcuts and user script patterns', () => {
  const input = { type: 'keyDown', control: true, shift: true, alt: false, key: 'T' };
  assert.equal(U.matchShortcut(input, { newTab: 'Ctrl+T', reopenTab: 'Ctrl+Shift+T' }), 'reopenTab');
  assert.equal(U.matchShortcut({ type: 'keyDown', key: 't' }, { none: '' }), null);
  assert.ok(U.matchesPattern('*://*.example.com/*', 'https://www.example.com/x'));
  assert.ok(!U.matchesPattern('*://*.example.com/*', 'https://evil.test/.example.com/'));
});

test('settings validate input and protect program paths on import', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-test-'));
  const store = new S.SettingsStore(path.join(dir, 's.json'));
  store.set('theme.preset', 'nord');
  assert.equal(store.get('theme.bg'), S.THEMES.nord.bg);
  store.set('theme.accent', '#ff0000');
  assert.equal(store.get('theme.preset'), 'custom');
  assert.throws(() => store.set('theme.accent', 'red;}'));
  assert.throws(() => store.set('__proto__.x', 1));
  assert.throws(() => store.set('home.links', [{ title: 'x', url: 'javascript:alert(1)' }]));
  store.import({ tor: { binaryPath: 'C:\\evil.exe', transportPlugin: 'x exec evil', externalPort: 9050 } });
  assert.equal(store.get('tor.binaryPath'), '');
  assert.equal(store.get('tor.transportPlugin'), '');
  assert.equal(store.get('tor.externalPort'), 9050);
  store.import({ vpn: { proxyHost: 'evil.test' }, page: { userScripts: true } });
  assert.equal(store.get('vpn.proxyHost'), '');
  assert.equal(store.get('page.userScripts'), false);
  assert.equal(new S.SettingsStore(path.join(dir, 's.json')).get('theme.accent'), '#ff0000');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Tor arguments bind to localhost and include bridges', () => {
  const args = T.buildTorArgs({ dataDir: 'd', torrcPath: 't', port: 9250, pid: 1, bridges: ['Bridge 1.2.3.4:443 ABC'] });
  assert.ok(args.includes('127.0.0.1:9250'));
  assert.equal(args[args.indexOf('--Bridge') + 1], '1.2.3.4:443 ABC');
});

test('SOCKS probe tells a SOCKS5 server from something else', async () => {
  const serve = async (reply) => {
    const server = net.createServer((s) => s.once('data', () => s.end(reply)));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return server;
  };
  const socks = await serve(Buffer.from([5, 0]));
  const other = await serve(Buffer.from('HTTP/1.1 400\r\n'));
  assert.equal(await T.probeSocks(socks.address().port), true);
  assert.equal(await T.probeSocks(other.address().port), false);
  socks.close();
  other.close();
});

test('default home screen and themes are valid settings', () => {
  const fresh = S.defaults();
  assert.deepEqual(S.sanitize(fresh), fresh);
  assert.ok(fresh.home.board.length > 5);
  const engines = Object.keys(fresh.search.engines);
  assert.ok(engines.includes('Google') && engines.includes(fresh.search.engine));
});

test('home screen rejects unsafe items', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-test-'));
  const store = new S.SettingsStore(path.join(dir, 's.json'));
  const app = { id: '1', kind: 'app', title: 'x', url: 'https://x.test/' };
  store.set('home.board', [app]);
  assert.throws(() => store.set('home.board', [{ ...app, url: 'javascript:alert(1)' }]));
  assert.throws(() => store.set('home.board', [{ ...app, icon: 'https://tracker.test/i.png' }]));
  assert.throws(() => store.set('home.board', [{ ...app, color: 'red;x' }]));
  assert.throws(() => store.set('home.board', [app, app]));
  assert.throws(() => store.set('home.board', [{ id: '2', kind: 'widget', type: '__proto__', size: 's' }]));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('VPN endpoints', () => {
  assert.deepEqual(V.resolveEndpoint({ type: 'mullvad' }), V.MULLVAD);
  const proxy = { type: 'proxy', proxyScheme: 'http', proxyHost: 'proxy.test', proxyPort: 8080 };
  assert.equal(V.proxyRule(V.resolveEndpoint(proxy)), 'http://proxy.test:8080');
  assert.throws(() => V.resolveEndpoint({ ...proxy, proxyHost: 'a.test, EXCLUDE *' }));
  assert.throws(() => V.resolveEndpoint({ ...proxy, proxyHost: '' }));
  const config = V.buildWireproxyConfig('C:/wg.conf');
  assert.ok(config.includes('WGConfig = C:/wg.conf'));
  assert.ok(config.includes('BindAddress = 127.0.0.1:'));
});

test('browser identity changes the user agent', () => {
  assert.match(P.userAgentFor('Chrome', '140'), /Chrome\/140/);
  assert.match(P.userAgentFor('Edge', '140'), /Edg\/140/);
  assert.match(P.userAgentFor('Firefox', '140'), /Firefox/);
  const headers = P.rewriteRequestHeaders({ 'sec-ch-ua': 'x' }, req('https://a.test/'), ctx({ hideClientHints: true }));
  assert.equal(headers['sec-ch-ua'], undefined);
});

test('filter lists keep domain rules and survive a failed update', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-test-'));
  const lists = new FilterLists(path.join(dir, 'f.json'));
  const body = ['||ads.test^$third-party', '||x.test^$image', '##.ad', '0.0.0.0 bad.test'].join('\n');
  const ok = async () => ({ ok: true, text: async () => body });
  assert.equal((await lists.update(['https://list.test/a'], ok)).count, 2);
  const result = await lists.update(['https://list.test/a'], async () => ({ ok: false, status: 500 }));
  assert.equal(result.count, 2);
  assert.equal(result.failed.length, 1);
  assert.equal(new FilterLists(path.join(dir, 'f.json')).count, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('icons are recognised by their bytes, not their label', () => {
  assert.equal(I.sniffImage(Buffer.from('89504e470d0a1a0a', 'hex')), 'image/png');
  assert.equal(I.sniffImage(Buffer.from('<?xml version="1.0"?><svg xmlns="x"></svg>')), 'image/svg+xml');
  assert.equal(I.sniffImage(Buffer.from('<!doctype html><html>')), null);
});

test('custom themes can be saved, shared and applied', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-test-'));
  const store = new S.SettingsStore(path.join(dir, 's.json'));
  store.set('theme.style', 'neon');
  store.set('theme.background', 'linear-gradient(45deg, #000000, #ff0000)');
  store.set('theme.css', '.tab { letter-spacing: 1px; }');
  store.addTheme(store.currentTheme('Mine'));
  store.set('theme.preset', 'nord');
  assert.equal(store.get('theme.css'), '');
  assert.equal(store.get('theme.background'), '');
  assert.equal(store.get('theme.style'), 'neon');
  store.set('theme.preset', 'Mine');
  assert.match(store.get('theme.css'), /letter-spacing/);
  assert.ok(store.themeList().Mine.saved);
  const shared = JSON.parse(JSON.stringify(store.currentTheme('Shared')));
  store.addTheme(shared);
  assert.equal(store.get('theme.preset'), 'Shared');
  assert.throws(() => store.addTheme({ ...shared, name: 'karrot' }));
  assert.throws(() => store.addTheme({ ...shared, colors: { bg: 'red' } }));
  assert.throws(() => store.addTheme({ ...shared, background: 'red; } body {' }));
  assert.throws(() => store.set('theme.preset', 'missing'));
  store.deleteTheme('Shared');
  assert.equal(store.get('theme.preset'), 'custom');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every built-in theme applies cleanly', () => {
  const { THEMES, cleanTheme } = require('../src/main/themes');
  for (const [name, t] of Object.entries(THEMES)) {
    assert.ok(cleanTheme({ ...t, name: `copy of ${name}`, colors: t, style: t.style || 'sleek' }), name);
  }
});

test('there are 200 distinct logos in the allowed colours, with 16 as default', () => {
  const { LOGOS, logoById } = require('../src/main/logos');
  assert.equal(LOGOS.length, 200);
  assert.equal(new Set(LOGOS.map((l) => l.svg)).size, 200);
  assert.ok(LOGOS.every((l, i) => l.id === i + 1));
  const used = new Set(LOGOS.flatMap((l) => l.svg.match(/#[0-9a-f]{6}/g)));
  assert.deepEqual([...used].sort(), ['#080e22', '#1c2d5a', '#35b862', '#b5541c', '#ff8a1f']);
  assert.equal(S.defaults().ui.logo, 16);
  assert.equal(logoById(16).name, 'Karrot');
  assert.equal(logoById(999).id, 16);
});

test('bookmarks import from Chrome files and exported HTML, web addresses only', () => {
  const importer = require('../src/main/importer');
  const chrome = importer.parseChromiumBookmarks({ roots: { bookmark_bar: { name: 'Bar', type: 'folder', children: [
    { type: 'url', name: 'Example', url: 'https://example.com/' },
    { type: 'url', name: 'Script', url: 'javascript:alert(1)' },
    { type: 'folder', name: 'Work', children: [{ type: 'url', name: '', url: 'http://work.example/' }] },
  ] } } });
  assert.deepStrictEqual(chrome, [
    { title: 'Example', url: 'https://example.com/', folder: 'Bar' },
    { title: 'http://work.example/', url: 'http://work.example/', folder: 'Bar / Work' },
  ]);
  const html = importer.parseBookmarksHtml('<DL><p><DT><H3>News</H3><DL><p>' +
    '<DT><A HREF="https://news.example/?a=1&amp;b=2">A &amp; B</A></DL><p>' +
    '<DT><A HREF="file:///c:/secret">no</A><DT><A HREF="https://top.example/">Top</A></DL>');
  assert.deepStrictEqual(html, [
    { title: 'A & B', url: 'https://news.example/?a=1&b=2', folder: 'News' },
    { title: 'Top', url: 'https://top.example/', folder: '' },
  ]);
  const merged = importer.mergeBookmarks(chrome, [...html, chrome[0], html[0]]);
  assert.strictEqual(merged.added, 2);
  assert.strictEqual(merged.items.length, 4);
});

test('browser profiles are found and extensions listed with translated names', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const importer = require('../src/main/importer');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-import-'));
  const profile = path.join(root, 'Google', 'Chrome', 'User Data', 'Default');
  const id = 'abcdefghijklmnopabcdefghijklmnop';
  const dir = path.join(profile, 'Extensions', id, '2.0_0');
  fs.mkdirSync(path.join(dir, '_locales', 'en'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'Bookmarks'), JSON.stringify({ roots: {} }));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: '__MSG_appName__', default_locale: 'en', permissions: ['storage'],
  }));
  fs.writeFileSync(path.join(dir, '_locales', 'en', 'messages.json'), JSON.stringify({ appName: { message: 'Helper' } }));
  const found = importer.detectProfiles({ LOCALAPPDATA: root }, 'win32');
  assert.deepStrictEqual(found.map((p) => [p.id, p.bookmarks, p.extensions]), [['chrome:Default', true, true]]);
  assert.deepStrictEqual(importer.readProfileExtensions(found[0]),
    [{ id, name: 'Helper', permissions: ['storage'], supported: true }]);
  fs.rmSync(root, { recursive: true, force: true });
});

test('site icons prefer large touch icons and end with favicon.ico', () => {
  const { iconCandidates } = require('../src/main/icons');
  const list = iconCandidates('<link rel="icon" href="/small.png" sizes="16x16">' +
    "<link href='touch.png' rel='apple-touch-icon' sizes='180x180'>" +
    '<link rel="stylesheet" href="a.css"><link rel="icon" href="javascript:1">', 'https://site.example/a/');
  assert.deepStrictEqual(list, [
    'https://site.example/a/touch.png', 'https://site.example/small.png', 'https://site.example/favicon.ico',
  ]);
});

test('bookmark settings refuse unsafe entries', () => {
  const { sanitize, defaults } = require('../src/main/settings');
  const good = { title: 'a', url: 'https://a.example/', folder: '' };
  assert.deepStrictEqual(sanitize({ bookmarks: { items: [good] } }).bookmarks.items, [good]);
  assert.deepStrictEqual(sanitize({ bookmarks: { items: [{ ...good, url: 'javascript:1' }] } }).bookmarks.items,
    defaults().bookmarks.items);
});


test('every widget kind is accepted by settings, and every ready-made widget is valid', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const { WIDGET_TYPES, HOME_OPTIONS } = require('../src/main/home-catalog');
  const { sanitize, defaults } = require('../src/main/settings');
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'widgets.js'), 'utf8');
  const { KINDS, PRESETS } = vm.runInNewContext(`${source}\n;({ KINDS, PRESETS })`, { Intl });
  assert.deepStrictEqual(Object.keys(KINDS).sort(), [...WIDGET_TYPES].sort());
  for (const p of PRESETS) assert.ok(KINDS[p.kind] && ['s', 'm', 'l'].includes(p.size), p.label);
  assert.strictEqual(new Set(HOME_OPTIONS.map((o) => o.key)).size, HOME_OPTIONS.length);
  // Option names must not clash with the older home screen settings.
  const board = PRESETS.slice(0, 150).map((p, i) => ({ id: `p${i}`, kind: 'widget', type: p.kind, size: p.size, ...(p.data ? { data: { ...p.data } } : {}) }));
  assert.strictEqual(sanitize({ home: { board } }).home.board.length, board.length);
});

test('free positions and item styles are checked', () => {
  const { sanitize, defaults } = require('../src/main/settings');
  const app = { id: 'a', kind: 'app', title: 'A', url: 'https://a.example/', color: '' };
  const accepted = (extra) => sanitize({ home: { board: [{ ...app, ...extra }] } }).home.board[0].id === 'a';
  assert.ok(accepted({ pos: { x: 50, y: 40, anchor: 'center' }, w: 200, style: { shape: 'hexagon', scale: 120 } }));
  assert.ok(!accepted({ pos: { x: 500, y: 40, anchor: 'center' } }));
  assert.ok(!accepted({ pos: { x: 5, y: 40, anchor: 'nowhere' } }));
  assert.ok(!accepted({ style: { textColor: 'url(https://evil.example/)' } }));
  assert.ok(!accepted({ style: { font: "x'; background:url(https://evil.example/)" } }));
  assert.strictEqual(sanitize({ home: { dockPosition: 'sideways' } }).home.dockPosition, defaults().home.dockPosition);
});

test('the home screen scripts can load together in one page', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  // Page scripts share one scope, so a name declared twice stops the whole screen.
  const together = ['widgets.js', 'look.js', 'newtab.js']
    .map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', f), 'utf8').replace(/^'use strict';/, '')).join('\n');
  assert.doesNotThrow(() => new vm.Script(together));
});

test('changing many settings at once is all or nothing', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { SettingsStore } = require('../src/main/settings');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-many-'));
  const store = new SettingsStore(path.join(dir, 's.json'));
  store.setMany([['home.alignY', 'center'], ['home.greetingSize', 60]]);
  assert.strictEqual(store.get('home.greetingSize'), 60);
  assert.throws(() => store.setMany([['home.alignY', 'bottom'], ['home.dockPosition', 'sideways']]));
  assert.strictEqual(store.get('home.alignY'), 'center');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('freely placed things are moved to the nearest spot that covers nothing', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'look.js'), 'utf8');
  const { nearestFreeSpot } = vm.runInNewContext(`${source}\n;({ nearestFreeSpot })`, {});
  const overlaps = (a, b) => a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
  const wall = { left: 100, top: 100, width: 300, height: 200 };
  const free = nearestFreeSpot({ left: 700, top: 400, width: 80, height: 80 }, [wall], 1000);
  assert.deepStrictEqual({ ...free }, { left: 700, top: 400 });
  const moved = nearestFreeSpot({ left: 380, top: 160, width: 80, height: 80 }, [wall], 1000);
  assert.deepStrictEqual({ ...moved }, { left: 406, top: 160 });
  // Many random items, placed one after another, never overlap.
  const placed = [wall];
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 60; i++) {
    const wanted = { left: next(900), top: next(600), width: 60 + next(200), height: 50 + next(150) };
    const box = { ...wanted, ...nearestFreeSpot(wanted, placed, 1000) };
    assert.ok(!placed.some((other) => overlaps(box, other)), `item ${i} overlaps`);
    assert.ok(box.left >= 0 && box.left + box.width <= 1000.5 && box.top >= 0, `item ${i} is off the page`);
    placed.push(box);
  }
});

test('Google is blocked in the background and inside other sites, not on pages you open', () => {
  const { isGoogleHost } = require('../src/main/google');
  for (const host of ['google.com', 'www.google.co.uk', 'fonts.gstatic.com', 'www.google-analytics.com', 'i.ytimg.com', 'google.de', 'dns.google']) {
    assert.ok(isGoogleHost(host), host);
  }
  for (const host of ['notgoogle.com', 'google.com.evil.example', 'google.evil.com', 'example.com', 'mygoogleapis.com']) {
    assert.ok(!isGoogleHost(host), host);
  }
  const P = require('../src/main/privacy');
  const ctx = { blockGoogle: true, siteRules: {}, allowSet: new Set(), adSet: new Set(), trackerSet: new Set(), httpAllowed: new Set(), ready: true };
  const run = (url, resourceType, topUrl, more) => P.decideRequest({ url, resourceType, topUrl }, { ...ctx, ...more }).cancel;
  assert.ok(run('https://fonts.googleapis.com/css', 'stylesheet', 'https://site.example/'));
  assert.ok(run('https://www.youtube.com/embed/x', 'subFrame', 'https://site.example/'));
  assert.ok(run('https://www.google.com/favicon.ico', 'xhr', ''), 'background requests');
  assert.ok(!run('https://www.google.com/search?q=a', 'mainFrame', 'https://www.google.com/search?q=a'));
  assert.ok(!run('https://www.gstatic.com/a.js', 'script', 'https://accounts.google.com/'));
  assert.ok(!run('https://i.ytimg.com/a.jpg', 'image', 'https://www.youtube.com/'));
  assert.ok(!run('https://fonts.gstatic.com/a', 'font', 'https://site.example/', { blockGoogle: false }));
  assert.ok(!run('https://www.google.com/recaptcha/api.js', 'script', 'https://site.example/', { siteRules: { 'site.example': { blockGoogle: false } } }));
});

test('older settings lose the Google defaults once, and keep the user\'s own apps', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { SettingsStore, defaults } = require('../src/main/settings');
  assert.ok(!JSON.stringify(defaults().home.board).match(/google\.com|youtube\.com/));
  assert.strictEqual(defaults().extensions.enabled, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-migrate-'));
  const file = path.join(dir, 's.json');
  const item = (id, url) => ({ id, kind: 'app', title: id, url, color: '' });
  fs.writeFileSync(file, JSON.stringify({ extensions: { enabled: true }, home: { board: [
    item('a-google', 'https://www.google.com/'), item('a-youtube', 'https://www.youtube.com/'),
    item('mine', 'https://www.youtube.com/@me'), item('other', 'https://example.com/')] } }));
  const store = new SettingsStore(file);
  assert.deepStrictEqual(store.get('home.board').map((i) => i.id), ['mine', 'other']);
  assert.strictEqual(store.get('extensions.enabled'), false);
  store.set('extensions.enabled', true);
  assert.strictEqual(new SettingsStore(file).get('extensions.enabled'), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Google pages keep working while their analytics, ads and logging are blocked', () => {
  const { blocksGoogle } = require('../src/main/google');
  const on = (url, topUrl) => blocksGoogle({ url, resourceType: 'xhr', topUrl });
  const search = 'https://www.google.com/search?q=a';
  for (const url of ['https://www.google-analytics.com/collect', 'https://www.google.com/gen_204?x=1',
    'https://play.google.com/log?format=json', 'https://ad.doubleclick.net/a', 'https://www.google.com/pagead/lvz']) {
    assert.ok(on(url, search), url);
  }
  assert.ok(on('https://www.youtube.com/api/stats/watchtime', 'https://www.youtube.com/watch?v=a'));
  for (const url of ['https://www.google.com/complete/search?q=a', 'https://www.gstatic.com/app.js',
    'https://www.youtube.com/youtubei/v1/player', 'https://www.google.com/maps/vt', 'https://www.google.com/login']) {
    assert.ok(!on(url, search), url);
  }
  assert.ok(!on('https://play.google.com/log', 'https://accounts.google.com/v3/signin/identifier'));
});

test('only Google is given the true Karrot name', () => {
  const { honestUserAgent } = require('../src/main/google');
  const P = require('../src/main/privacy');
  const agent = honestUserAgent('0.3.0', '150.1.2.3', '45.5.0');
  assert.match(agent, /Karrot\/0\.3\.0 Chrome\/150\.0\.0\.0 Electron\/45\.5\.0/);
  const send = (url, googleUserAgent) => P.rewriteRequestHeaders({ 'User-Agent': 'usual' }, { url, topUrl: url, resourceType: 'mainFrame' },
    { siteRules: {}, googleUserAgent })['User-Agent'];
  assert.strictEqual(send('https://accounts.google.com/', agent), agent);
  assert.strictEqual(send('https://example.com/', agent), 'usual');
  assert.strictEqual(send('https://google.com.evil.example/', agent), 'usual');
  assert.strictEqual(send('https://accounts.google.com/', ''), 'usual');
});

test('the extension library fixes are applied, and website access matches like Chrome', () => {
  const fs = require('fs');
  const path = require('path');
  const { covers, PATCHES, DIST } = require('../tools/patch_extensions');
  for (const item of PATCHES) {
    assert.ok(fs.readFileSync(path.join(DIST, item.file), 'utf8').includes(item.replace), `${item.file} is not patched: run npm install`);
  }
  assert.ok(covers('https://*/*', 'https://account.proton.me/*'));
  assert.ok(covers('<all_urls>', 'https://a.example/*'));
  assert.ok(covers('*://*.roblox.com/*', 'https://www.roblox.com/games/*'));
  assert.ok(covers('*://*.roblox.com/*', 'https://roblox.com/*'));
  assert.ok(!covers('https://*/*', 'http://a.example/*'));
  assert.ok(!covers('https://*.roblox.com/*', 'https://evilroblox.com/*'));
  assert.ok(!covers('https://a.example/*', 'https://*/*'));
  assert.ok(!covers('https://a.example/app/*', 'https://a.example/*'));
});

test('the memory saver only sleeps tabs that are safe to reload later', () => {
  const { maySleep } = require('../src/main/memory');
  const tab = { id: 2, url: 'https://news.example.com/a', lazy: null, loading: false, errorUrl: null, lastActive: 0 };
  const options = { activeId: 1, now: 600000, afterMs: 300000, keep: [] };
  assert.ok(maySleep(tab, options));
  assert.ok(!maySleep(tab, { ...options, activeId: 2 }), 'the open tab');
  assert.ok(!maySleep({ ...tab, lastActive: 500000 }, options), 'used recently');
  assert.ok(maySleep({ ...tab, lastActive: 500000 }, { ...options, forced: true }));
  assert.ok(!maySleep({ ...tab, loading: true }, options));
  assert.ok(!maySleep({ ...tab, lazy: tab.url }, options), 'already asleep');
  assert.ok(!maySleep({ ...tab, url: 'karrot://newtab' }, options));
  assert.ok(!maySleep(tab, { ...options, keep: ['Example.com'] }), 'keep-awake covers subdomains');
  assert.ok(maySleep(tab, { ...options, keep: ['other.com'] }));
});

test('the updater only offers newer, checksummed downloads from this project', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { createHash } = require('crypto');
  const U = require('../src/main/updater');
  assert.ok(U.isNewer('v0.4.1', '0.4.0') && U.isNewer('v1.0.0', '0.9.9'));
  assert.ok(!U.isNewer('v0.4.0', '0.4.0') && !U.isNewer('v0.3.9', '0.4.0') && !U.isNewer('nonsense', '0.4.0'));
  const asset = (name, url = U.DOWNLOADS + 'v9.0.0/' + name) => ({ name, url });
  const assets = [asset('Karrot-Setup-9.0.0.exe'), asset('Karrot-9.0.0-linux-x86_64.AppImage'),
    asset('Karrot-9.0.0-mac-arm64.dmg'), asset('Karrot-9.0.0-mac-x64.dmg')];
  assert.strictEqual(U.pickAsset(assets, 'win32', 'x64').name, 'Karrot-Setup-9.0.0.exe');
  assert.strictEqual(U.pickAsset(assets, 'linux', 'x64').name, 'Karrot-9.0.0-linux-x86_64.AppImage');
  assert.strictEqual(U.pickAsset(assets, 'darwin', 'arm64').name, 'Karrot-9.0.0-mac-arm64.dmg');
  assert.strictEqual(U.pickAsset(assets, 'darwin', 'x64').name, 'Karrot-9.0.0-mac-x64.dmg');
  assert.strictEqual(U.pickAsset([asset('Karrot-Setup-9.0.0.exe', 'https://evil.example/Karrot-Setup-9.0.0.exe')], 'win32', 'x64'), null);

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-update-'));
  const body = Buffer.from('new karrot');
  const sum = createHash('sha256').update(body).digest('hex');
  const update = { asset: { ...assets[0], size: body.length }, sums: asset('SHA256SUMS.txt') };
  const fake = (listed) => async (url) => (url.endsWith('SHA256SUMS.txt')
    ? new Response(`${listed}  Karrot-Setup-9.0.0.exe\n`) : new Response(body));
  const saved = await U.download(fake(sum), update, folder);
  assert.strictEqual(fs.readFileSync(saved, 'utf8'), 'new karrot');
  fs.rmSync(saved);
  await assert.rejects(U.download(fake('0'.repeat(64)), update, folder), /does not match/);
  assert.deepStrictEqual(fs.readdirSync(folder), []);
  await assert.rejects(U.download(fake(sum), { asset: update.asset }, folder), /no verified download/);
  fs.rmSync(folder, { recursive: true, force: true });
});

test('browser names and imports match each operating system', () => {
  const { userAgentFor } = require('../src/main/privacy');
  assert.match(userAgentFor('Chrome', '156', 'linux'), /X11; Linux x86_64/);
  assert.match(userAgentFor('Chrome', '156', 'darwin'), /Macintosh/);
  assert.match(userAgentFor('Chrome', '156'), /Windows NT/);
  const { detectProfiles } = require('../src/main/importer');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-home-'));
  for (const [platform, parts] of [['linux', ['.config', 'google-chrome']], ['darwin', ['Library', 'Application Support', 'Google', 'Chrome']]]) {
    const profile = path.join(home, ...parts, 'Default');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'Bookmarks'), '{}');
    assert.deepStrictEqual(detectProfiles({ HOME: home }, platform).map((p) => p.id), ['chrome:Default'], platform);
  }
  fs.rmSync(home, { recursive: true, force: true });
});

'use strict';
// One schema drives defaults, validation, and the Settings page.
const fs = require('fs');
const path = require('path');
const { TRACKING_PARAMS } = require('./privacy');
const { LOGOS, DEFAULT_LOGO } = require('./logos');
const { THEMES, STYLES, COLOR_KEYS, cleanTheme, isCssValue, isSavedThemes } = require('./themes');
const { HOME_OPTIONS, ITEM_STYLE, ANCHORS, WIDGET_TYPES: WIDGETS } = require('./home-catalog');

const TOOLBAR_ITEMS = ['back', 'forward', 'reload', 'home', 'address', 'shield', 'pin', 'connection', 'identity', 'clear', 'newtab', 'panel', 'settings'];
const WALLPAPERS = ['sunset', 'aurora', 'ocean', 'peach', 'grape', 'forest', 'graphite', 'gallery', 'gradient', 'theme', 'solid', 'image'];
const SIZES = ['s', 'm', 'l'];

const bool = (key, def, label, help) => ({ key, type: 'bool', def, label, help });
const select = (key, def, options, label, help) => ({ key, type: 'select', def, options, label, help });
const num = (key, def, min, max, label, help) => ({ key, type: 'number', def, min, max, label, help });
const text = (key, def, label, help) => ({ key, type: 'text', def, label, help });
const color = (key, def, label) => ({ key, type: 'color', def, label });
const lines = (key, def, label, help) => ({ key, type: 'lines', def, label, help });
const code = (key, def, label, help) => ({ key, type: 'code', def, label, help });
const json = (key, def, label, help, check) => ({ key, type: 'json', def, label, help, check });
const shortcut = (id, def, label) => ({ key: `keys.${id}`, type: 'key', def, label });
// Imported files must not be able to run programs or redirect traffic.
const noImport = (field) => ({ ...field, noImport: true });
const hidden = (field) => ({ ...field, hidden: true });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isWebUrl = (v) => typeof v === 'string' && /^https?:\/\//i.test(v);
const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isImageData = (v) => typeof v === 'string' && /^data:image\/[a-z0-9.+-]+[;,]/i.test(v);

const inRange = (v, min, max) => typeof v === 'number' && v >= min && v <= max;

// Where a freely placed item is: percentages of the page, and which point of the item sits there.
const isPosition = (p) => isObject(p) && inRange(p.x, 0, 100) && inRange(p.y, 0, 300) && ANCHORS.includes(p.anchor);

const isItemStyle = (style) => isObject(style) && Object.entries(style).every(([key, value]) => {
  const rule = ITEM_STYLE.find((r) => r.key === key);
  if (!rule) return false;
  if (rule.type === 'select') return rule.options.includes(value);
  if (rule.type === 'number') return inRange(value, rule.min, rule.max);
  if (rule.type === 'bool') return typeof value === 'boolean';
  return value === '' || isColor(value);
});

function isBoardItem(item) {
  if (!isObject(item) || typeof item.id !== 'string' || !item.id) return false;
  if (item.pos !== undefined && item.pos !== null && !isPosition(item.pos)) return false;
  if (item.style !== undefined && !isItemStyle(item.style)) return false;
  if (item.w !== undefined && item.w !== 0 && !inRange(item.w, 60, 1600)) return false;
  if (item.h !== undefined && item.h !== 0 && !inRange(item.h, 40, 1200)) return false;
  if (item.color !== undefined && item.color !== '' && !isColor(item.color)) return false;
  if (item.kind === 'app') {
    return typeof item.title === 'string' && isWebUrl(item.url) &&
      (item.icon === undefined || item.icon === '' || isImageData(item.icon)) &&
      (item.glyph === undefined || (typeof item.glyph === 'string' && item.glyph.length <= 8));
  }
  return item.kind === 'widget' && WIDGETS.includes(item.type) && SIZES.includes(item.size) &&
    (item.data === undefined || isObject(item.data));
}

const isBookmarks = (v) => Array.isArray(v) && v.length <= 5000 && v.every((b) => isObject(b) &&
  typeof b.title === 'string' && b.title.length <= 300 && isWebUrl(b.url) && b.url.length <= 4000 &&
  typeof b.folder === 'string' && b.folder.length <= 300) && JSON.stringify(v).length <= 4e6;

const isBoard = (v) => Array.isArray(v) && v.length <= 200 && v.every(isBoardItem) &&
  new Set(v.map((i) => i.id)).size === v.length && JSON.stringify(v).length <= 4e6;

const widget = (id, type, size, data) => ({ id, kind: 'widget', type, size, ...(data ? { data } : {}) });
const appItem = (id, title, url, colorValue, dock = false) => ({ id, kind: 'app', title, url, color: colorValue, dock });

const DEFAULT_BOARD = [
  widget('w-clock', 'clock', 'm'),
  widget('w-shield', 'shield', 's'),
  widget('w-connection', 'connection', 's'),
  appItem('a-wiki', 'Wikipedia', 'https://www.wikipedia.org/', '#3a3a3c'),
  appItem('a-github', 'GitHub', 'https://github.com/', '#24292f'),
  appItem('a-reddit', 'Reddit', 'https://www.reddit.com/', '#ff4500'),
  appItem('a-maps', 'Maps', 'https://www.openstreetmap.org/', '#2f9e5b'),
  appItem('a-proton', 'Proton Mail', 'https://mail.proton.me/', '#6d4aff'),
  appItem('a-ddg', 'DuckDuckGo', 'https://duckduckgo.com/', '#de5833', true),
];

const SCHEMA = [
  { title: 'Appearance', fields: [
    hidden(text('theme.preset', 'karrot', 'Theme')),
    hidden(num('ui.logo', DEFAULT_LOGO, 1, LOGOS.length, 'Logo')),
    select('theme.style', 'sleek', STYLES, 'Style', 'Shapes and effects, independent of colour.'),
    { key: 'theme.background', type: 'css', def: '', label: 'Window background (any CSS)', help: 'Overrides the colour below. Example: linear-gradient(135deg, #1f2a52, #6b1b5c)' },
    code('theme.css', '', 'Theme CSS', 'Applies to the toolbar, home screen and settings. Saved as part of your theme.'),
    hidden(json('themes.saved', [], 'Saved themes', '', isSavedThemes)),
    color('theme.bg', THEMES.karrot.bg, 'Window background'),
    color('theme.surface', THEMES.karrot.surface, 'Toolbar'),
    color('theme.tab', THEMES.karrot.tab, 'Tabs and fields'),
    color('theme.text', THEMES.karrot.text, 'Text'),
    color('theme.muted', THEMES.karrot.muted, 'Muted text'),
    color('theme.accent', THEMES.karrot.accent, 'Accent'),
    color('theme.border', THEMES.karrot.border, 'Borders'),
    text('ui.font', "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif", 'Interface font'),
    num('ui.fontSize', 13, 10, 22, 'Interface font size'),
    num('ui.radius', 11, 0, 20, 'Corner roundness'),
    num('ui.spacing', 6, 0, 16, 'Spacing'),
    num('ui.buttonSize', 32, 24, 48, 'Button size'),
    bool('ui.animations', true, 'Animations'),
    bool('ui.resizeBlur', true, 'Blur while resizing the window', 'Not applied to web pages in Tor mode or to sign-in pages.'),
    num('ui.resizeBlurAmount', 12, 2, 40, 'Resize blur strength'),
  ] },
  { title: 'Layout', fields: [
    select('layout.tabPosition', 'top', ['top', 'bottom', 'left', 'right'], 'Tab bar position'),
    select('layout.toolbarPosition', 'top', ['top', 'bottom'], 'Toolbar position'),
    num('layout.verticalTabWidth', 220, 56, 480, 'Side tab bar width'),
    num('layout.tabMaxWidth', 230, 80, 480, 'Maximum tab width'),
    num('layout.contentMargin', 0, 0, 24, 'Margin around pages'),
    lines('layout.toolbar', ['back', 'forward', 'reload', 'address', 'shield', 'pin', 'connection', 'panel', 'settings'], 'Toolbar buttons, in order', `One per line. Available: ${TOOLBAR_ITEMS.join(', ')}`),
    code('ui.customCss', '', 'Custom interface CSS', 'Restyle any part of the browser. See the README for class names.'),
    hidden(noImport(json('tabs.pinned', [], 'Pinned tabs', '', (v) => Array.isArray(v) && v.length <= 40 &&
      v.every((p) => isObject(p) && typeof p.title === 'string' && isWebUrl(p.url) && (!p.icon || isImageData(p.icon)))))),
  ] },
  { title: 'Search', fields: [
    text('search.engine', 'DuckDuckGo', 'Default search engine', 'Any name from the list below, such as Google, Bing or Brave Search.'),
    text('search.torEngine', 'DuckDuckGo Onion', 'Search engine in Tor mode'),
    json('search.engines', {
      Google: 'https://www.google.com/search?q=%s',
      DuckDuckGo: 'https://duckduckgo.com/?q=%s',
      Bing: 'https://www.bing.com/search?q=%s',
      'Brave Search': 'https://search.brave.com/search?q=%s',
      Startpage: 'https://www.startpage.com/do/search?q=%s',
      Ecosia: 'https://www.ecosia.org/search?q=%s',
      Yahoo: 'https://search.yahoo.com/search?p=%s',
      Qwant: 'https://www.qwant.com/?q=%s',
      Kagi: 'https://kagi.com/search?q=%s',
      Mojeek: 'https://www.mojeek.com/search?q=%s',
      'DuckDuckGo Onion': 'https://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/?q=%s',
    }, 'Search engines', 'Name to address. %s is replaced by what you type.', (v) => isObject(v) && Object.keys(v).length > 0 && Object.values(v).every((u) => isWebUrl(u) && u.includes('%s'))),
    bool('privacy.honestGoogle', true, 'Tell Google this is Karrot (Chromium and Electron)', 'Google sites get the true browser name, whatever is chosen below. Google may refuse sign-in or show simpler pages. Not used in Tor mode.'),
    select('privacy.identity', 'Chrome', ['Chrome', 'Edge', 'Firefox', 'Safari'], 'Websites see Karrot as', 'Changes the browser name sent to sites. The engine is always Chromium. Tor mode always says Chrome. Restart to apply.'),
  ] },
  { title: 'Home screen', fields: [
    text('home.page', 'karrot://newtab', 'Home page address'),
    text('home.greeting', '', 'Heading', 'Leave blank for a greeting that follows the time of day.'),
    bool('home.showSearch', true, 'Show the search bar'),
    bool('home.fetchIcons', true, 'Show site icons on apps', 'Asks each pinned site for its icon the first time the home screen shows it. Not done automatically in Tor mode.'),
    select('home.wallpaper', 'sunset', WALLPAPERS, 'Wallpaper'),
    color('home.wallpaperColor', '#1c1c20', 'Solid wallpaper colour'),
    hidden(noImport({ key: 'home.wallpaperImage', type: 'image', def: '', label: 'Wallpaper image' })),
    num('home.wallpaperDim', 15, 0, 85, 'Darken wallpaper (%)'),
    num('home.glass', 22, 0, 40, 'Glass blur'),
    num('home.columns', 8, 4, 12, 'Grid columns'),
    num('home.iconSize', 64, 40, 100, 'App icon size'),
    num('home.gap', 18, 4, 40, 'Grid spacing'),
    num('home.iconRadius', 24, 0, 50, 'App icon roundness (%)'),
    num('home.widgetRadius', 22, 0, 40, 'Widget roundness'),
    bool('home.showLabels', true, 'Show app names'),
    bool('home.showDock', true, 'Show the dock'),
    hidden(json('home.board', DEFAULT_BOARD, 'Apps and widgets', '', isBoard)),
    code('home.customCss', '', 'Custom home screen CSS'),
    hidden(num('home.wallpaperGallery', 0, 0, 319, 'Gallery wallpaper')),
    // The many home screen options are changed from Customise on the home screen itself.
    ...HOME_OPTIONS.map((o) => hidden({ ...o, key: `home.${o.key}` })),
    hidden(json('bookmarks.items', [], 'Bookmarks', '', isBookmarks)),
  ] },
  { title: 'Updates', fields: [
    bool('updates.auto', true, 'Check for updates when Karrot starts', 'Asks GitHub for the newest release, in normal mode only. Nothing is downloaded without your yes. You can also check from the dropdown menu.'),
  ] },
  { title: 'Memory saver', fields: [
    bool('memory.saver', true, 'Put unused tabs to sleep', 'A sleeping tab frees its memory and reloads when you open it. Tabs playing sound or holding text you typed stay awake, but a page can lose other unsaved things.'),
    num('memory.sleepAfter', 5, 1, 240, 'Sleep a tab after this many minutes unused'),
    lines('memory.keepAwake', [], 'Sites that never sleep', 'One domain per line, such as mail.proton.me'),
  ] },
  { title: 'Extensions', fields: [
    noImport(bool('extensions.enabled', false, 'Allow Chrome Web Store extensions', 'Off by default, because the store is Google\'s. Normal mode only; never in VPN, Tor or incognito. Extensions can read the pages you visit. Restart to apply.')),
    hidden(noImport(num('meta.version', 2, 1, 1000, 'Settings version'))),
  ] },
  { title: 'Ad and tracker blocking', fields: [
    bool('privacy.blockAds', true, 'Block ads'),
    bool('privacy.blockTrackers', true, 'Block trackers'),
    bool('privacy.blockGoogle', true, 'Block Google tracking', 'Stops Google in the background and inside other websites, including analytics, ads, fonts, embedded YouTube and reCAPTCHA. On Google pages you open, its analytics, ads and activity logging are blocked, but Google still sees what you do there. Turning Shields off for a site allows Google there.'),
    bool('privacy.hideAds', true, 'Hide empty ad space', 'Not applied in Tor mode.'),
    lines('privacy.filterLists', [
      'https://easylist.to/easylist/easylist.txt',
      'https://easylist.to/easylist/easyprivacy.txt',
      'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext',
    ], 'Filter lists', 'Downloaded only when you press "Update filter lists". Karrot uses their domain rules.'),
    lines('privacy.blockedDomains', [], 'Extra blocked domains', 'One domain, hosts-file line, or ||domain^ rule per line.'),
    lines('privacy.allowedDomains', [], 'Domains never blocked'),
  ] },
  { title: 'Privacy', fields: [
    bool('privacy.blockThirdPartyCookies', true, 'Block third-party cookies'),
    bool('privacy.httpsOnly', true, 'HTTPS-only mode'),
    bool('privacy.stripParams', true, 'Strip tracking parameters from addresses'),
    lines('privacy.trackingParams', TRACKING_PARAMS, 'Tracking parameters', 'A trailing * matches a prefix.'),
    select('privacy.referrer', 'origin', ['default', 'origin', 'same-site', 'none'], 'Referrer sent to other sites'),
    bool('privacy.sendGpc', true, 'Send Global Privacy Control and Do Not Track'),
    bool('privacy.fingerprintProtection', true, 'Fingerprinting protection', 'Best effort. May break some canvas-heavy sites.'),
    bool('privacy.javascript', true, 'Allow JavaScript'),
    select('privacy.webrtc', 'no-leak', ['no-leak', 'disabled', 'default'], 'WebRTC', 'Tor mode always disables WebRTC.'),
    select('privacy.permissions', 'ask', ['ask', 'deny'], 'Camera, microphone, location, notifications', 'Tor mode always denies these.'),
    bool('privacy.keepCookies', false, 'Keep cookies and site data after closing', 'Normal mode only. Off means everything stays in memory. Restart to apply.'),
    select('privacy.secureDns', 'off', ['off', 'quad9', 'cloudflare', 'mullvad'], 'Encrypted DNS (normal mode)', 'Restart to apply.'),
    json('privacy.siteRules', {}, 'Per-site exceptions', '{"example.com":{"javascript":false,"blockAds":false,"blockTrackers":false}}', (v) => isObject(v) && Object.values(v).every(isObject)),
  ] },
  { title: 'VPN and Tor', fields: [
    noImport(select('connection.defaultMode', 'direct', ['direct', 'vpn', 'tor'], 'Start Karrot in', 'direct is a normal connection.')),
    noImport(select('vpn.type', 'mullvad', ['mullvad', 'wireguard', 'proxy'], 'VPN type', 'mullvad: needs the Mullvad app connected. wireguard: any provider\'s config, through wireproxy. proxy: any SOCKS5 or HTTP proxy.')),
    noImport(text('vpn.wireproxyPath', '', 'Path to wireproxy.exe', 'WireGuard only.')),
    noImport(text('vpn.wireguardConfig', '', 'Path to your WireGuard .conf file', 'WireGuard only.')),
    noImport(select('vpn.proxyScheme', 'socks5', ['socks5', 'http', 'https'], 'Proxy type')),
    noImport(text('vpn.proxyHost', '', 'Proxy host', 'Proxies that need a username and password are not supported.')),
    noImport(num('vpn.proxyPort', 1080, 1, 65535, 'Proxy port')),
    bool('vpn.verify', true, 'Check the VPN connection before browsing', 'Asks check.torproject.org for your exit address.'),
    select('tor.source', 'auto', ['auto', 'external', 'managed'], 'Tor connection', 'auto: use a running Tor, else launch one.'),
    num('tor.externalPort', 9150, 1, 65535, 'External Tor SOCKS port', 'Tor Browser uses 9150, the tor service uses 9050.'),
    noImport(text('tor.binaryPath', '', 'Path to the Tor program', 'Leave blank to use the one that comes with Karrot.')),
    lines('tor.bridges', [], 'Tor bridges', 'One bridge line each. Used only when Karrot launches Tor.'),
    noImport(text('tor.transportPlugin', '', 'Pluggable transport', 'Example: obfs4 exec C:\\path\\to\\lyrebird.exe')),
    noImport(bool('tor.verify', true, 'Verify Tor with check.torproject.org before browsing')),
    bool('tor.letterbox', true, 'Round page size in Tor mode'),
    select('tor.securityLevel', 'standard', ['standard', 'safest'], 'Tor security level', 'safest turns off JavaScript.'),
  ] },
  { title: 'Page tweaks', fields: [
    num('page.zoom', 100, 50, 200, 'Default zoom (%)'),
    code('page.customCss', '', 'CSS applied to every website', 'Ignored in Tor mode, because it can make you identifiable.'),
    json('page.siteCss', {}, 'Per-site CSS', '{"example.com":"body{background:#000}"}', (v) => isObject(v) && Object.values(v).every((c) => typeof c === 'string')),
    noImport(bool('page.userScripts', false, 'Run user scripts', 'Runs .user.js files from your scripts folder. Ignored in Tor mode. Only add scripts you trust.')),
  ] },
  { title: 'Keyboard shortcuts', fields: [
    shortcut('newTab', 'Ctrl+T', 'New tab'),
    shortcut('incognito', 'Ctrl+Shift+N', 'New incognito window'),
    shortcut('bookmark', 'Ctrl+B', 'Bookmark this page'),
    shortcut('library', 'Ctrl+Shift+B', 'Bookmarks, import and extensions'),
    shortcut('closeTab', 'Ctrl+W', 'Close tab'),
    shortcut('reopenTab', 'Ctrl+Shift+T', 'Reopen closed tab'),
    shortcut('nextTab', 'Ctrl+Tab', 'Next tab'),
    shortcut('prevTab', 'Ctrl+Shift+Tab', 'Previous tab'),
    shortcut('focusAddress', 'Ctrl+L', 'Focus address bar'),
    shortcut('reload', 'Ctrl+R', 'Reload'),
    shortcut('hardReload', 'Ctrl+Shift+R', 'Reload without cache'),
    shortcut('back', 'Alt+Left', 'Back'),
    shortcut('forward', 'Alt+Right', 'Forward'),
    shortcut('home', 'Alt+Home', 'Home'),
    shortcut('pin', 'Ctrl+D', 'Add page to home screen'),
    shortcut('panel', 'Ctrl+Shift+K', 'Control centre'),
    shortcut('find', 'Ctrl+F', 'Find in page'),
    shortcut('zoomIn', 'Ctrl+=', 'Zoom in'),
    shortcut('zoomOut', 'Ctrl+-', 'Zoom out'),
    shortcut('zoomReset', 'Ctrl+0', 'Reset zoom'),
    shortcut('devtools', 'F12', 'Developer tools'),
    shortcut('settings', 'Ctrl+,', 'Settings'),
    shortcut('toggleTor', 'Ctrl+Shift+O', 'Switch Tor on or off (restarts)'),
    shortcut('toggleVpn', 'Ctrl+Shift+V', 'Switch VPN on or off (restarts)'),
    shortcut('identity', 'Ctrl+Shift+U', 'New identity (restarts)'),
    shortcut('clearData', 'Ctrl+Shift+Delete', 'Clear browsing data'),
  ] },
];

const FIELDS = new Map(SCHEMA.flatMap((s) => s.fields).map((f) => [f.key, f]));

const clone = (v) => JSON.parse(JSON.stringify(v));

function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setPath(obj, dotted, value) {
  const parts = dotted.split('.');
  const last = parts.pop();
  let o = obj;
  for (const p of parts) o = o[p] || (o[p] = {});
  o[last] = value;
}

function defaults() {
  const out = {};
  for (const f of FIELDS.values()) setPath(out, f.key, clone(f.def));
  return out;
}

// Returns the cleaned value, or undefined if the value is not acceptable.
function validate(field, value) {
  switch (field.type) {
    case 'bool': return typeof value === 'boolean' ? value : undefined;
    case 'select': return field.options.includes(value) ? value : undefined;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      return Math.min(field.max, Math.max(field.min, Math.round(value)));
    }
    case 'color': return isColor(value) ? value : undefined;
    case 'optcolor': return value === '' || isColor(value) ? value : undefined;
    case 'css': return isCssValue(value) ? value : undefined;
    case 'text':
    case 'key': return typeof value === 'string' && value.length <= 2000 && !/[\r\n]/.test(value) ? value : undefined;
    case 'code': return typeof value === 'string' && value.length <= 200000 ? value : undefined;
    case 'image': return value === '' || (isImageData(value) && value.length <= 8e6) ? value : undefined;
    case 'lines': return Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? value.map((v) => v.trim()).filter(Boolean) : undefined;
    case 'json': return field.check(value) ? clone(value) : undefined;
    default: return undefined;
  }
}

// Overlays stored values on defaults, dropping anything unknown or invalid.
function sanitize(stored, base = defaults()) {
  const out = clone(base);
  for (const field of FIELDS.values()) {
    const value = getPath(stored, field.key);
    if (value === undefined) continue;
    const clean = validate(field, value);
    if (clean !== undefined) setPath(out, field.key, clean);
  }
  return out;
}

class SettingsStore {
  constructor(file) {
    this.file = file;
    let stored = {};
    try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
      // Preserve a damaged file so the user's setup is not silently overwritten.
      if (err.code !== 'ENOENT') {
        try { fs.copyFileSync(file, `${file}.broken`); } catch { /* nothing to back up */ }
      }
    }
    this.data = sanitize(stored);
    if (Object.keys(stored).length && !(stored.meta?.version >= 2)) this.removeGoogleDefaults();
  }

  // Once, for settings saved before Google was removed from the defaults.
  removeGoogleDefaults() {
    const old = { 'a-youtube': 'https://www.youtube.com/', 'a-google': 'https://www.google.com/' };
    this.data.home.board = this.data.home.board.filter((i) => old[i.id] === undefined || old[i.id] !== i.url);
    this.data.extensions.enabled = false;
    this.data.meta.version = 2;
    this.save();
  }

  get(dotted) {
    return dotted ? getPath(this.data, dotted) : this.data;
  }

  set(dotted, value) {
    const field = FIELDS.get(dotted);
    if (!field) throw new Error(`Unknown setting: ${dotted}`);
    const clean = validate(field, value);
    if (clean === undefined) throw new Error(`Invalid value for "${field.label}"`);
    if (dotted === 'theme.preset' && clean !== 'custom') {
      this.applyTheme(clean);
      return;
    }
    setPath(this.data, dotted, clean);
    if (dotted.startsWith('theme.') && dotted !== 'theme.preset') this.data.theme.preset = 'custom';
    this.save();
  }

  // Several plain settings at once: all are checked first, then the file is written once.
  // Theme settings have side effects, so they still go through set().
  setMany(entries) {
    const cleaned = entries.map(([key, value]) => {
      const field = FIELDS.get(key);
      if (!field || key.startsWith('theme.')) throw new Error(`Cannot set together: ${key}`);
      const clean = validate(field, value);
      if (clean === undefined) throw new Error(`Invalid value for "${field.label}"`);
      return [key, clean];
    });
    for (const [key, value] of cleaned) setPath(this.data, key, value);
    this.save();
  }

  // Colours of every theme, built in and saved, for the theme pickers.
  themeList() {
    const saved = this.data.themes.saved.map((t) => [t.name, { ...t.colors, saved: true }]);
    return Object.fromEntries([...Object.entries(THEMES), ...saved]);
  }

  applyTheme(name) {
    const saved = this.data.themes.saved.find((t) => t.name === name);
    if (saved) {
      Object.assign(this.data.theme, saved.colors, { style: saved.style, background: saved.background, css: saved.css });
      Object.assign(this.data.ui, saved.ui);
    } else if (Object.hasOwn(THEMES, name)) {
      Object.assign(this.data.theme, THEMES[name]);
    } else {
      throw new Error(`There is no theme called "${name}"`);
    }
    this.data.theme.preset = name;
    this.save();
  }

  // The current look as a self-contained theme that can be saved or shared.
  currentTheme(name) {
    const { theme, ui } = this.data;
    const theTheme = cleanTheme({
      name,
      colors: Object.fromEntries(COLOR_KEYS.map((k) => [k, theme[k]])),
      style: theme.style, background: theme.background, css: theme.css,
      ui: { font: ui.font, fontSize: ui.fontSize, radius: ui.radius, spacing: ui.spacing, buttonSize: ui.buttonSize },
    });
    if (!theTheme) throw new Error('Choose a theme name of 1 to 40 characters.');
    return theTheme;
  }

  // Adds or replaces a saved theme, then switches to it.
  addTheme(input) {
    const next = cleanTheme(input);
    if (!next) throw new Error('That is not a valid Karrot theme.');
    if (Object.hasOwn(THEMES, next.name)) throw new Error('That name belongs to a built-in theme.');
    this.set('themes.saved', [...this.data.themes.saved.filter((t) => t.name !== next.name), next]);
    this.applyTheme(next.name);
  }

  deleteTheme(name) {
    this.set('themes.saved', this.data.themes.saved.filter((t) => t.name !== name));
    if (this.data.theme.preset === name) {
      this.data.theme.preset = 'custom';
      this.save();
    }
  }

  import(object) {
    const next = sanitize(object, this.data);
    for (const field of FIELDS.values()) {
      if (field.noImport) setPath(next, field.key, getPath(this.data, field.key));
    }
    this.data = next;
    this.save();
  }

  reset() {
    this.data = defaults();
    this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { SCHEMA, THEMES, TOOLBAR_ITEMS, WALLPAPERS, WIDGETS, SIZES, SettingsStore, defaults, sanitize };

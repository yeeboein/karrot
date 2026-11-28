'use strict';
// Messages from the interface and the karrot:// pages. Registered once; each
// message is routed to the window it came from, after checking the sender.
const fs = require('fs');
const { ipcMain, dialog, shell, nativeImage } = require('electron');
const { SCHEMA } = require('./settings');
const { LOGOS } = require('./logos');
const importer = require('./importer');
const { Browser, isWeb } = require('./browser');

// Only what the home screen may change.
const HOME_MAY_SET = /^(home\.(?!page$)[a-zA-Z]+|search\.engine|theme\.(preset|accent|style))$/;
const WEB_STORE_ID = /^[a-p]{32}$/;

function registerIpc({ settings, state, filters, scriptsDir, seed }) {
  const windows = () => [...Browser.all];

  ipcMain.on('karrot:page-config', (e) => {
    const tor = state.mode === 'tor';
    e.returnValue = {
      fingerprint: tor || settings.get('privacy.fingerprintProtection'),
      disableWebRtc: tor || settings.get('privacy.webrtc') === 'disabled',
      hideUserAgentData: state.identity === 'Firefox' || state.identity === 'Safari',
      seed: windows().find((b) => b.tabs.some((t) => t.view.webContents === e.sender))?.seed ?? seed,
    };
  });

  // ---- The tab bar and toolbar ----
  const onUi = (channel, fn) => ipcMain.on(channel, (e, ...args) => {
    const b = windows().find((w) => w.ui.webContents === e.sender);
    if (b && e.senderFrame === e.sender.mainFrame) fn(b, ...args);
  });

  onUi('ui:action', (b, name, arg) => b.action(name, arg).catch((err) => b.send('toast', err.message)));
  onUi('ui:navigate', (b, input) => {
    const url = b.searchUrl(input);
    if (url && b.current) {
      b.load(b.current, url);
      b.current.view.webContents.focus();
    }
  });
  // The interface turns the chosen SVG logo into a PNG for the window and taskbar.
  onUi('ui:icon', (b, png) => {
    if (typeof png !== 'string' || !png.startsWith('data:image/png;base64,') || png.length > 1e6) return;
    const image = nativeImage.createFromDataURL(png);
    if (!image.isEmpty()) b.win?.setIcon(image);
  });
  onUi('ui:move-tab', (b, id, before) => b.moveTab(id, before));
  onUi('ui:bounds', (b, r) => {
    const ok = r && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(r[k]) && r[k] >= 0);
    if (!ok) return;
    b.bounds = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    b.place();
  });
  onUi('ui:find', (b, text, forward, next) => {
    const wc = b.current?.view.webContents;
    if (!wc) return;
    if (text) wc.findInPage(String(text), { forward: forward !== false, findNext: !next });
    else wc.stopFindInPage('clearSelection');
  });

  // ---- karrot:// pages ----
  // Each handler checks that the caller really is that page, in one of Karrot's tabs.
  const pageHandler = (channel, hosts, fn) => ipcMain.handle(channel, (e, ...args) => {
    let b = null;
    let tab = null;
    for (const w of windows()) {
      tab = w.tabs.find((t) => t.view.webContents === e.sender);
      if (tab) { b = w; break; }
    }
    let url = null;
    try { url = new URL(e.senderFrame.url); } catch { /* rejected below */ }
    if (!tab || e.senderFrame !== e.sender.mainFrame || url?.protocol !== 'karrot:' || !hosts.includes(url.host)) {
      throw new Error('Not allowed');
    }
    return fn({ b, tab }, ...args);
  });

  // ---- Home screen ----
  pageHandler('home:load', ['newtab'], ({ b }) => {
    b.refreshAppIcons();
    return b.homeData();
  });
  pageHandler('home:set', ['newtab'], ({ b, tab }, key, value) => {
    if (typeof key !== 'string' || !HOME_MAY_SET.test(key)) throw new Error('Not allowed');
    settings.set(key, value);
    b.settingsChanged(tab.view.webContents);
    // Newly added apps get their site's icon.
    if (key === 'home.board') b.refreshAppIcons();
    return b.homeData();
  });
  // A ready-made look changes many options at once: all are allowed, or none are applied.
  pageHandler('home:set-many', ['newtab'], ({ b, tab }, changes) => {
    const entries = Object.entries(changes || {});
    if (entries.length > 200 || !entries.every(([key]) => HOME_MAY_SET.test(key) && key !== 'home.board')) throw new Error('Not allowed');
    settings.setMany(entries);
    b.settingsChanged(tab.view.webContents);
    return b.homeData();
  });
  pageHandler('home:bookmark', ['newtab'], ({ b, tab }, url, title) => {
    if (!isWeb(url) || typeof title !== 'string') throw new Error('That address cannot be bookmarked.');
    const merged = importer.mergeBookmarks(settings.get('bookmarks.items'), [{ url, title: title.slice(0, 300), folder: '' }]);
    settings.set('bookmarks.items', merged.items);
    b.settingsChanged(tab.view.webContents);
  });
  pageHandler('home:search', ['newtab'], ({ b, tab }, input) => {
    const url = b.searchUrl(input);
    if (url) b.load(tab, url);
  });
  pageHandler('home:icon', ['newtab'], ({ b }, site) => b.siteIcon(site));
  pageHandler('home:wallpaper', ['newtab'], async ({ b, tab }) => {
    if (await b.pickWallpaper()) b.settingsChanged(tab.view.webContents);
    return b.homeData();
  });
  pageHandler('home:open-settings', ['newtab'], ({ b }) => { b.openSettings(); });

  // ---- Settings and themes ----
  const publicSettings = () => {
    // The settings page does not need the large home screen or bookmark data.
    const { home, bookmarks, ...rest } = settings.get();
    const { wallpaperImage, board, ...smallHome } = home;
    return { ...rest, home: smallHome };
  };
  const settingsData = () => ({
    schema: SCHEMA.map((s) => ({ title: s.title, fields: s.fields.filter((f) => !f.hidden).map(({ check, ...f }) => f) })),
    values: publicSettings(), themes: settings.themeList(), filters: filters.info(),
  });
  const changed = ({ b, tab }) => { b.settingsChanged(tab.view.webContents); return publicSettings(); };
  const pickFile = async (b, name, extensions) => {
    const { filePaths } = await dialog.showOpenDialog(b.win, { properties: ['openFile'], filters: [{ name, extensions }] });
    return filePaths[0] || null;
  };

  pageHandler('settings:read', ['settings'], settingsData);
  pageHandler('settings:set', ['settings'], (ctx, key, value) => {
    settings.set(key, value);
    return changed(ctx);
  });
  pageHandler('settings:reset', ['settings'], async (ctx) => {
    if (await ctx.b.confirm('Reset all settings?', 'Your customisations, home screen, bookmarks and pinned tabs list will be replaced with the defaults.', 'Reset')) {
      settings.reset();
    }
    return changed(ctx);
  });
  pageHandler('settings:export', ['settings'], async ({ b }) => {
    const { filePath } = await dialog.showSaveDialog(b.win, { defaultPath: 'karrot-settings.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (filePath) await fs.promises.writeFile(filePath, JSON.stringify(settings.get(), null, 2));
    return !!filePath;
  });
  pageHandler('settings:import', ['settings'], async (ctx) => {
    const file = await pickFile(ctx.b, 'JSON', ['json']);
    if (file) settings.import(JSON.parse(await fs.promises.readFile(file, 'utf8')));
    return changed(ctx);
  });
  pageHandler('settings:update-filters', ['settings'], async ({ b }) => {
    const result = await filters.update(settings.get('privacy.filterLists'), (url, init) => b.web.fetch(url, init));
    for (const w of windows()) w.network.refresh();
    return result;
  });
  const themeReply = (ctx) => ({ values: changed(ctx), themes: settings.themeList() });
  const themeFilter = [{ name: 'Karrot theme', extensions: ['json'] }];
  pageHandler('themes:save', ['settings'], (ctx, name) => {
    settings.addTheme(settings.currentTheme(name));
    return themeReply(ctx);
  });
  pageHandler('themes:apply', ['settings'], (ctx, name) => {
    settings.applyTheme(name);
    return themeReply(ctx);
  });
  pageHandler('themes:delete', ['settings'], async (ctx, name) => {
    if (await ctx.b.confirm('Delete this theme?', String(name), 'Delete')) settings.deleteTheme(name);
    return themeReply(ctx);
  });
  pageHandler('themes:export', ['settings'], async ({ b }, name) => {
    const theme = settings.currentTheme(name || 'My theme');
    const fileName = `${theme.name.replace(/[^\w -]+/g, '').trim() || 'theme'}.karrot-theme.json`;
    const { filePath } = await dialog.showSaveDialog(b.win, { defaultPath: fileName, filters: themeFilter });
    if (filePath) await fs.promises.writeFile(filePath, JSON.stringify(theme, null, 2));
    return !!filePath;
  });
  pageHandler('themes:import', ['settings'], async (ctx) => {
    const file = await pickFile(ctx.b, 'Karrot theme', ['json']);
    if (file) {
      if ((await fs.promises.stat(file)).size > 1e6) throw new Error('That theme file is too large.');
      settings.addTheme(JSON.parse(await fs.promises.readFile(file, 'utf8')));
    }
    return themeReply(ctx);
  });
  pageHandler('logos:list', ['settings'], () => LOGOS);
  pageHandler('settings:scripts-folder', ['settings'], () => shell.openPath(scriptsDir));

  // ---- Library: bookmarks, import and extensions ----
  const profile = (id) => {
    const found = importer.detectProfiles().find((p) => p.id === id);
    if (!found) throw new Error('That browser profile was not found.');
    return found;
  };
  const libraryData = (b) => ({
    theme: b.theme(), ui: settings.get('ui'),
    bookmarks: settings.get('bookmarks.items'),
    profiles: importer.detectProfiles().map(({ dir, ...p }) => p),
    extensions: b.extensions ? b.extensions.list() : null,
    extensionsOff: b.extensions ? '' : b.incognito ? 'Extensions are off in incognito windows.'
      : state.mode !== 'direct' ? 'Extensions are off in VPN and Tor modes, because their downloads and requests could go around the protected connection.'
        : 'Extensions are turned off, or could not start. Check Settings > Extensions, then restart Karrot.',
  });
  const library = (channel, fn) => pageHandler(`library:${channel}`, ['library'], fn);
  const saveBookmarks = ({ b, tab }, items) => {
    settings.set('bookmarks.items', items);
    b.settingsChanged(tab.view.webContents);
  };
  const addBookmarks = (ctx, incoming) => {
    if (!incoming.length) throw new Error('No bookmarks were found there.');
    const merged = importer.mergeBookmarks(settings.get('bookmarks.items'), incoming);
    saveBookmarks(ctx, merged.items);
    return { added: merged.added, data: libraryData(ctx.b) };
  };
  const needExtensions = (b) => {
    if (!b.extensions) throw new Error('Extensions are not available in this window.');
    return b.extensions;
  };

  library('read', ({ b }) => libraryData(b));
  library('import-browser', (ctx, id) => addBookmarks(ctx, importer.readProfileBookmarks(profile(id))));
  library('import-file', async (ctx) => {
    const file = await pickFile(ctx.b, 'Bookmarks HTML', ['html', 'htm']);
    if (!file) return null;
    if ((await fs.promises.stat(file)).size > 20e6) throw new Error('That file is too large.');
    return addBookmarks(ctx, importer.parseBookmarksHtml(await fs.promises.readFile(file, 'utf8')));
  });
  library('remove', (ctx, url) => {
    saveBookmarks(ctx, settings.get('bookmarks.items').filter((item) => item.url !== url));
    return libraryData(ctx.b);
  });
  library('clear', async (ctx) => {
    if (await ctx.b.confirm('Delete all bookmarks?', 'This cannot be undone.', 'Delete all')) saveBookmarks(ctx, []);
    return libraryData(ctx.b);
  });
  library('open', ({ b }, url) => { if (isWeb(url)) b.newTab(url); });
  library('home', async ({ b }, url) => {
    const item = settings.get('bookmarks.items').find((x) => x.url === url);
    if (!item) return false;
    const board = settings.get('home.board');
    if (board.some((x) => x.kind === 'app' && x.url === url)) return false;
    settings.set('home.board', [...board, {
      id: require('crypto').randomUUID(), kind: 'app', title: item.title.slice(0, 60), url, icon: '', color: '', dock: false,
    }]);
    b.settingsChanged();
    b.refreshAppIcons();
    return true;
  });
  library('browser-extensions', ({ b }, id) => {
    needExtensions(b);
    const installed = new Set(b.extensions.list().map((x) => x.id));
    return importer.readProfileExtensions(profile(id)).map((x) => ({ ...x, installed: installed.has(x.id) }));
  });
  library('install', async ({ b }, profileId, extensionId) => {
    const extensions = needExtensions(b);
    if (!WEB_STORE_ID.test(extensionId)) throw new Error('That is not an extension ID.');
    // The name and permissions come from the other browser's own copy, not from the page.
    const found = importer.readProfileExtensions(profile(profileId)).find((x) => x.id === extensionId);
    if (!found) throw new Error('That extension was not found.');
    const done = await extensions.install(found.id, found.name, found.permissions);
    return { done, data: libraryData(b) };
  });
  library('uninstall', async ({ b }, id) => {
    const extensions = needExtensions(b);
    const found = extensions.list().find((x) => x.id === id);
    if (found && await b.confirm(`Remove "${found.name}"?`, 'Its saved settings are removed too.', 'Remove')) await extensions.remove(id);
    return libraryData(b);
  });
  library('options', ({ b }, id) => { needExtensions(b).openOptions(id); });
  library('store', ({ b }) => { needExtensions(b); b.newTab('https://chromewebstore.google.com/'); });

  // ---- Error page ----
  pageHandler('error:retry', ['error'], ({ b, tab }) => { if (tab.errorUrl) b.load(tab, tab.errorUrl); });
  pageHandler('error:allow-http', ['error'], ({ b, tab }) => {
    if (!tab.errorUrl) return;
    const url = new URL(tab.errorUrl);
    b.network.allowHttp(url.hostname);
    url.protocol = 'http:';
    b.load(tab, url.toString());
  });
}

module.exports = { registerIpc };

'use strict';
// A browser window and its tabs. Messages from pages are handled in ipc.js.
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { app, BaseWindow, WebContentsView, Menu, MenuItem, dialog, shell, clipboard, nativeImage } = require('electron');
const { WALLPAPERS } = require('./settings');
const { HOME_OPTIONS, ITEM_STYLE, ANCHORS } = require('./home-catalog');
const { STYLES, THEMES } = require('./themes');
const { resolveInput, matchShortcut, parseUserScript, matchesPattern } = require('./util');
const { siteRule, COSMETIC_CSS } = require('./privacy');
const { isGoogleHost } = require('./google');
// Sign-in pages are left exactly as the site sends them.
const isSignInPage = (url) => hostOf(url) === 'accounts.google.com';
const { fetchIcon, findSiteIcon, MAX_STORED } = require('./icons');
const { maySleep, WOULD_LOSE_WORK } = require('./memory');
const { mainMenu } = require('./menu');
const { logoDataUrl } = require('./logos');

const PRELOAD_DIR = path.join(__dirname, '..', 'preload');
const UI_FILE = path.join(__dirname, '..', 'ui', 'chrome.html');
const isAllowedPageUrl = (url) => /^(https?|karrot|chrome-extension):/i.test(url) || url === 'about:blank';
const isWeb = (url) => /^https?:/i.test(url || '');
const MODE_NAMES = { direct: 'a normal connection', vpn: 'VPN mode', tor: 'Tor mode' };

// Incognito windows always look like this, so they cannot be mistaken for normal ones.
const INCOGNITO_THEME = { ...THEMES.midnight, bg: '#140f1f', surface: '#1f1730', tab: '#2e2347', accent: '#a78bfa', border: '#3a2d59' };
const triedIcons = new Set(); // sites already asked for an icon during this run

// Large touch icons are scaled down so the home screen stays small on disk.
function shrinkIcon(data) {
  const image = nativeImage.createFromDataURL(data);
  return image.isEmpty() ? '' : image.resize({ width: 128, quality: 'best' }).toDataURL();
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

class Browser {
  constructor(opts) {
    this.incognito = false;
    this.extensions = null;
    this.extensionButtons = [];
    Object.assign(this, opts);
    this.tabs = [];
    this.active = null;
    this.closed = [];
    this.nextId = 1;
    this.bounds = { x: 0, y: 0, width: 800, height: 600 };
    this.seed = Math.floor(Math.random() * 2 ** 31);
  }

  // The theme this window is drawn with.
  theme() {
    const theme = this.settings.get('theme');
    return this.incognito ? { ...theme, ...INCOGNITO_THEME, style: theme.style, background: '', css: '' } : theme;
  }

  open() {
    this.win = new BaseWindow({
      width: 1320, height: 860, minWidth: 700, minHeight: 480,
      title: this.incognito ? 'Karrot (Incognito)' : 'Karrot',
      // No system title bar: the interface draws its own window buttons.
      titleBarStyle: 'hidden',
      backgroundColor: this.theme().bg,
    });
    this.win.setMenu(null);

    this.ui = new WebContentsView({
      webPreferences: {
        preload: path.join(PRELOAD_DIR, 'ui.js'), partition: 'karrot-ui',
        sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
      },
    });
    this.win.contentView.addChildView(this.ui);
    const fit = () => {
      const { width, height } = this.win.getContentBounds();
      this.ui.setBounds({ x: 0, y: 0, width, height });
    };
    this.win.on('resize', fit);
    for (const event of ['maximize', 'unmaximize']) this.win.on(event, () => { fit(); this.pushState(); });
    fit();

    this.ui.webContents.on('will-navigate', (e) => e.preventDefault());
    this.ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.watchKeys(this.ui.webContents);
    Browser.all.add(this);
    const saver = setInterval(() => { if (this.settings.get('memory.saver')) this.sleepOtherTabs(false); }, 30000);
    this.win.once('closed', () => clearInterval(saver));
    this.watchResizing();
    this.ui.webContents.once('did-finish-load', () => {
      // Pinned apps load only when opened. Tor mode skips them to avoid linking sessions.
      if (this.state.mode !== 'tor' && !this.incognito) {
        for (const pin of this.settings.get('tabs.pinned')) {
          this.newTab(pin.url, { pinned: true, lazy: true, title: pin.title, favicon: pin.icon });
        }
      }
      this.newTab(this.incognito ? 'karrot://newtab' : this.settings.get('home.page'));
      this.refreshExtensions();
      this.pushState();
    });
    this.ui.webContents.loadFile(UI_FILE);

    this.win.on('closed', () => {
      this.win = null;
      Browser.all.delete(this);
      for (const tab of this.tabs) {
        this.extensions?.api.removeTab(tab.view.webContents);
        tab.view.webContents.close();
      }
      this.tabs = [];
      this.ui.webContents.close();
      this.onClosed?.();
    });
  }

  // ---- Tabs ----

  newTab(url = 'karrot://newtab', { background = false, pinned = false, lazy = false, title = 'New Tab', favicon = '' } = {}) {
    const tab = {
      id: this.nextId++, view: null, wcId: 0, title, url, favicon, iconSource: '', pinned,
      loading: false, blocked: 0, lazy: lazy ? url : null, asleep: false, history: null, lastActive: Date.now(),
    };
    this.makeView(tab, url);
    this.tabs.push(tab);

    if (!lazy) this.load(tab, url);
    if (!lazy && (!background || !this.active)) this.activate(tab.id);
    else this.pushState();
    return tab;
  }

  makeView(tab, url) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.web,
        preload: path.join(PRELOAD_DIR, 'page.js'),
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        nodeIntegrationInSubFrames: true, // runs the preload in iframes; Node stays off
        webviewTag: false, spellcheck: false, safeDialogs: true,
      },
    });
    const wc = view.webContents;
    tab.view = view;
    tab.wcId = wc.id;
    view.setBackgroundColor(url.startsWith('karrot:') ? this.theme().bg : '#ffffff');
    this.extensions?.api.addTab(wc, this.win);

    if (this.state.mode !== 'direct' || this.settings.get('privacy.webrtc') !== 'default') {
      wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    }
    this.watchKeys(wc);

    // Popups become tabs. Only web addresses are accepted.
    wc.setWindowOpenHandler(({ url: target, disposition }) => {
      const fromExtension = wc.getURL().startsWith('chrome-extension:') && target.startsWith('chrome-extension:');
      if (isWeb(target) || fromExtension) this.newTab(target, { background: disposition === 'background-tab' });
      return { action: 'deny' };
    });

    // Block external protocols (mailto:, etc.) and web pages opening karrot:// pages.
    const guard = (event) => {
      const fromWeb = isWeb(event.initiator?.url);
      // Frames may also use inline documents, which make no network request.
      const allowed = isAllowedPageUrl(event.url) || /^blob:/i.test(event.url) ||
        (event.isMainFrame === false && /^(about|data):/i.test(event.url));
      const internal = /^karrot:/i.test(event.url) ||
        (event.isMainFrame !== false && /^chrome-extension:/i.test(event.url));
      if (!allowed || (fromWeb && internal)) event.preventDefault();
    };
    wc.on('will-frame-navigate', guard);
    wc.on('will-redirect', guard);

    const update = () => this.pushState();
    wc.on('page-title-updated', (_e, next) => { tab.title = next; update(); });
    wc.on('page-favicon-updated', (_e, icons) => this.loadFavicon(tab, icons));
    wc.on('did-start-loading', () => { tab.loading = true; update(); });
    wc.on('did-stop-loading', () => { tab.loading = false; update(); });
    wc.on('did-start-navigation', (e) => {
      if (!e.isMainFrame || e.isSameDocument) return;
      this.introduce(wc, e.url);
      tab.blocked = 0;
      if (hostOf(e.url) !== hostOf(tab.url) && !e.url.startsWith('karrot://error')) {
        tab.favicon = '';
        tab.iconSource = '';
      }
      view.setBackgroundColor(e.url.startsWith('karrot:') ? this.theme().bg : '#ffffff');
      update();
    });
    const navigated = (_e, current) => {
      if (!current.startsWith('karrot://error')) {
        tab.url = current;
        tab.errorUrl = null;
      }
      if (isSignInPage(current) && /\/(signin\/)?(v\d\/signin\/)?rejected/.test(current)) this.offerOwnBrowser();
      update();
    };
    wc.on('did-navigate', navigated);
    wc.on('did-navigate-in-page', (e, current, isMainFrame) => { if (isMainFrame) navigated(e, current); });
    wc.on('dom-ready', () => this.applyPageTweaks(tab));
    wc.on('did-fail-load', (_e, errorCode, description, failedUrl, isMainFrame) => {
      // -3 is an aborted load, such as pressing stop.
      if (!isMainFrame || errorCode === -3 || failedUrl.startsWith('karrot:')) return;
      this.showError(tab, failedUrl, tab.blockReason || description);
      tab.blockReason = null;
    });
    wc.on('render-process-gone', () => { tab.title = 'Tab crashed'; update(); });
    wc.on('context-menu', (_e, params) => this.pageMenu(tab, params));
    wc.on('found-in-page', (_e, r) => this.send('find-result', { active: r.activeMatchOrdinal, total: r.matches }));
  }

  // ---- Blur while resizing ----

  watchResizing() {
    let timer = null;
    let blurred = null; // { wc, key: Promise }
    const finish = () => {
      clearTimeout(timer);
      timer = null;
      this.send('resizing', false);
      const done = blurred;
      blurred = null;
      done?.key.then((key) => { if (key && !done.wc.isDestroyed()) return done.wc.removeInsertedCSS(key); return null; }).catch(() => {});
    };
    this.win.on('resize', () => {
      if (!this.settings.get('ui.resizeBlur')) return;
      if (!timer) {
        this.send('resizing', this.settings.get('ui.resizeBlurAmount'));
        const wc = this.current?.view.webContents;
        // Sign-in pages are never touched, and Tor mode adds nothing a site could notice.
        if (wc && this.state.mode !== 'tor' && !isSignInPage(wc.getURL())) {
          const amount = Number(this.settings.get('ui.resizeBlurAmount'));
          blurred = { wc, key: wc.insertCSS(`html { filter: blur(${amount}px) !important; }`).catch(() => null) };
        }
      }
      clearTimeout(timer);
      timer = setTimeout(finish, 260);
    });
    this.win.once('closed', () => clearTimeout(timer));
  }

  // ---- Memory saver ----

  async sleepTab(tab, forced = false) {
    const options = {
      activeId: this.active, now: Date.now(), forced,
      afterMs: this.settings.get('memory.sleepAfter') * 60000, keep: this.settings.get('memory.keepAwake'),
    };
    const old = tab.view.webContents;
    if (!maySleep(tab, options) || old.isCurrentlyAudible() || old.isDevToolsOpened()) return false;
    // A page that cannot be asked stays awake.
    const busy = await Promise.race([
      old.executeJavaScript(WOULD_LOSE_WORK).catch(() => true),
      new Promise((resolve) => setTimeout(() => resolve(true), 3000)),
    ]);
    // Things may have changed while the page answered.
    if (busy || !this.win || !this.tabs.includes(tab) || tab.view.webContents !== old || !maySleep(tab, { ...options, activeId: this.active })) return false;
    const history = old.navigationHistory;
    tab.history = { entries: history.getAllEntries(), index: history.getActiveIndex() };
    this.network.forget(tab.wcId);
    this.extensions?.api.removeTab(old);
    tab.lazy = tab.url;
    tab.asleep = true;
    tab.iconSource = '';
    this.makeView(tab, tab.url);
    old.close();
    this.pushState();
    return true;
  }

  async sleepOtherTabs(forced = true) {
    let count = 0;
    for (const tab of [...this.tabs]) if (await this.sleepTab(tab, forced)) count++;
    if (forced) this.send('toast', count ? `${count} tab${count > 1 ? 's' : ''} put to sleep` : 'No other tabs could sleep');
  }

  // Loads a sleeping or not-yet-opened tab, bringing back its back and forward history.
  wake(tab) {
    const { history, lazy } = tab;
    tab.history = null;
    tab.asleep = false;
    tab.lazy = null;
    if (history?.entries.length) {
      this.introduce(tab.view.webContents, lazy);
      tab.view.webContents.navigationHistory.restore(history).catch(() => this.load(tab, lazy));
    } else this.load(tab, lazy);
  }

  // The browser name pages see: Karrot's true one on Google, if that is switched on.
  introduce(wc, url) {
    const honest = this.state.mode !== 'tor' && this.settings.get('privacy.honestGoogle') && isGoogleHost(hostOf(url));
    const agent = honest ? this.state.honestAgent : app.userAgentFallback;
    if (wc.getUserAgent() !== agent) wc.setUserAgent(agent);
  }

  async loadFavicon(tab, icons) {
    const source = icons.find((i) => /^(https?:|data:image\/)/i.test(i));
    if (!source || source === tab.iconSource) return;
    tab.iconSource = source;
    if (isGoogleHost(hostOf(tab.url)) && isGoogleHost(hostOf(source))) this.network.allow(source);
    const data = await fetchIcon(this.web, source);
    // The tab may have moved on while the icon downloaded.
    if (data && tab.iconSource === source) {
      tab.favicon = data;
      this.pushState();
    }
  }

  // Google refuses to sign in from some browsers, including this one.
  async offerOwnBrowser() {
    if (this.offering || this.state.mode !== 'direct' || this.incognito) return;
    this.offering = true;
    const yes = await this.confirm('Google would not sign you in to Karrot',
      'Google decides which browsers may sign in. You can open Google sign-in in your usual browser instead. Signing in there does not sign you in to Karrot.',
      'Open in my usual browser');
    if (yes) shell.openExternal('https://accounts.google.com/');
    this.offering = false;
  }

  showError(tab, failedUrl, reason) {
    tab.url = failedUrl;
    tab.errorUrl = failedUrl;
    const query = new URLSearchParams({ url: failedUrl, reason });
    tab.view.webContents.loadURL(`karrot://error/?${query}`).catch(() => {});
  }

  load(tab, url) {
    if (!isAllowedPageUrl(url)) return;
    tab.url = url;
    tab.lazy = null;
    this.introduce(tab.view.webContents, url);
    // Failures are reported through did-fail-load.
    tab.view.webContents.loadURL(url).catch(() => {});
  }

  get current() {
    return this.tabs.find((t) => t.id === this.active);
  }

  activate(id) {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return;
    const old = this.current;
    if (old && old !== tab) {
      old.lastActive = Date.now();
      this.win.contentView.removeChildView(old.view);
    }
    this.active = id;
    tab.lastActive = Date.now();
    this.win.contentView.addChildView(tab.view);
    if (tab.lazy) this.wake(tab);
    this.extensions?.api.selectTab(tab.view.webContents);
    this.refreshExtensions();
    this.place();
    this.pushState();
  }

  closeTab(id) {
    const index = this.tabs.findIndex((t) => t.id === id);
    if (index === -1) return;
    if (this.tabs[index].pinned) return this.send('toast', 'Right-click the pinned tab to unpin it');
    const [tab] = this.tabs.splice(index, 1);
    if (isWeb(tab.url)) this.closed = [...this.closed.slice(-24), tab.url];
    if (this.active === id) {
      this.win.contentView.removeChildView(tab.view);
      this.active = null;
    }
    this.network.forget(tab.wcId);
    this.extensions?.api.removeTab(tab.view.webContents);
    tab.view.webContents.close();
    if (!this.tabs.some((t) => !t.pinned)) {
      if (this.active === null) return this.newTab();
    }
    if (this.active === null) this.activate(this.tabs[Math.min(index, this.tabs.length - 1)].id);
    else this.pushState();
  }

  moveTab(id, beforeId) {
    const from = this.tabs.findIndex((t) => t.id === id);
    const target = this.tabs.find((t) => t.id === beforeId);
    if (from === -1 || !target || id === beforeId || this.tabs[from].pinned !== target.pinned) return;
    const [tab] = this.tabs.splice(from, 1);
    this.tabs.splice(this.tabs.indexOf(target), 0, tab);
    this.savePins();
    this.pushState();
  }

  togglePinnedTab(tab) {
    if (!isWeb(tab.url)) return;
    tab.pinned = !tab.pinned;
    // Pinned tabs sit together at the start.
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    const firstUnpinned = this.tabs.findIndex((t) => !t.pinned);
    this.tabs.splice(firstUnpinned === -1 ? this.tabs.length : firstUnpinned, 0, tab);
    tab.pinUrl = tab.pinned ? tab.url : null;
    this.savePins();
    this.pushState();
  }

  savePins() {
    // Tor and incognito windows never write browsing addresses to disk automatically.
    if (this.state.mode === 'tor' || this.incognito) return;
    this.settings.set('tabs.pinned', this.tabs.filter((t) => t.pinned).slice(0, 40).map((t) => ({
      url: t.pinUrl || t.lazy || t.url, title: t.title, icon: t.favicon.length < 90000 ? t.favicon : '',
    })));
  }

  // ---- Menus ----

  tabMenu(id) {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return;
    Menu.buildFromTemplate([
      { label: tab.pinned ? 'Unpin tab' : 'Pin tab', enabled: isWeb(tab.url), click: () => this.togglePinnedTab(tab) },
      { label: 'Add to home screen', enabled: isWeb(tab.url), click: () => this.addToHome(tab) },
      { label: 'Bookmark', enabled: isWeb(tab.url), click: () => this.bookmark(tab) },
      { label: 'Duplicate tab', enabled: isWeb(tab.url), click: () => this.newTab(tab.url) },
      { type: 'separator' },
      { label: 'Reload', click: () => (tab.lazy ? this.activate(tab.id) : tab.view.webContents.reload()) },
      { label: 'Put tab to sleep', enabled: tab.id !== this.active && !tab.lazy && isWeb(tab.url), click: () => this.sleepTab(tab, true).then((ok) => { if (!ok) this.send('toast', 'That tab is busy, or on your keep-awake list'); }) },
      { label: 'Close tab', enabled: !tab.pinned, click: () => this.closeTab(tab.id) },
      { label: 'Close other tabs', click: () => {
        this.activate(tab.id);
        for (const other of [...this.tabs]) if (other !== tab && !other.pinned) this.closeTab(other.id);
      } },
    ]).popup({ window: this.win });
  }

  pageMenu(tab, params) {
    const wc = tab.view.webContents;
    const items = [];
    if (isWeb(params.linkURL)) {
      items.push(
        { label: 'Open link in new tab', click: () => this.newTab(params.linkURL, { background: true }) },
        { label: 'Copy link', click: () => clipboard.writeText(params.linkURL) },
        { type: 'separator' },
      );
    }
    if (params.mediaType === 'image' && isWeb(params.srcURL)) {
      items.push({ label: 'Copy image', click: () => wc.copyImageAt(params.x, params.y) },
        { label: 'Save image…', click: () => wc.downloadURL(params.srcURL) }, { type: 'separator' });
    }
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
    else if (params.selectionText) items.push({ role: 'copy' }, { type: 'separator' });
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
    );
    if (isWeb(tab.url)) {
      items.push({ type: 'separator' }, { label: 'Add to home screen', click: () => this.addToHome(tab) },
        { label: 'Bookmark this page', click: () => this.bookmark(tab) });
    }
    const menu = Menu.buildFromTemplate(items);
    const extra = this.extensions?.items(wc, params) || [];
    if (extra.length) {
      menu.append(new MenuItem({ type: 'separator' }));
      for (const item of extra) menu.append(item);
    }
    menu.popup({ window: this.win });
  }

  addToHome(tab = this.current) {
    if (!tab || !isWeb(tab.url)) return;
    const board = this.settings.get('home.board');
    const existing = board.find((i) => i.kind === 'app' && i.url === tab.url);
    const next = existing
      ? board.filter((i) => i !== existing)
      : [...board, {
        id: randomUUID(), kind: 'app', title: (tab.title || hostOf(tab.url)).slice(0, 60), url: tab.url,
        icon: tab.favicon.length < MAX_STORED ? tab.favicon : '', color: '', dock: false,
      }];
    try {
      this.settings.set('home.board', next);
    } catch {
      return this.send('toast', 'The home screen is full');
    }
    this.settingsChanged();
    this.send('toast', existing ? 'Removed from home screen' : 'Added to home screen');
  }

  bookmark(tab = this.current) {
    if (!tab || !isWeb(tab.url)) return;
    const items = this.settings.get('bookmarks.items');
    const exists = items.some((b) => b.url === tab.url);
    try {
      this.settings.set('bookmarks.items', exists ? items.filter((b) => b.url !== tab.url)
        : [...items, { title: (tab.title || hostOf(tab.url)).slice(0, 300), url: tab.url, folder: '' }]);
    } catch {
      return this.send('toast', 'That page could not be bookmarked');
    }
    this.settingsChanged();
    this.send('toast', exists ? 'Bookmark removed' : 'Bookmarked');
  }

  // Gives pinned apps their site's own icon, once, through this window's connection.
  async refreshAppIcons() {
    if (this.incognito || this.fetchingIcons || !this.settings.get('home.fetchIcons') ||
        this.state.mode === 'tor' || !this.state.ready) return;
    const wanted = this.settings.get('home.board')
      .filter((i) => i.kind === 'app' && !i.icon && !i.glyph && !triedIcons.has(i.url)).slice(0, 40);
    if (!wanted.length) return;
    this.fetchingIcons = true;
    const found = new Map();
    await Promise.all(wanted.map(async (item) => {
      triedIcons.add(item.url);
      const data = await findSiteIcon(this.web, item.url, shrinkIcon);
      if (data) found.set(item.id, { url: item.url, data });
    }));
    this.fetchingIcons = false;
    if (!found.size) return;
    // The board may have changed while the icons downloaded.
    const board = this.settings.get('home.board').map((item) => {
      const match = found.get(item.id);
      return match && match.url === item.url && !item.icon ? { ...item, icon: match.data, color: '' } : item;
    });
    try { this.settings.set('home.board', board); } catch { return; }
    this.settingsChanged();
  }

  siteIcon(url) {
    return isWeb(url) ? findSiteIcon(this.web, url, shrinkIcon) : '';
  }

  async refreshExtensions() {
    if (!this.extensions || !this.current) return;
    const id = this.current.wcId;
    try {
      const next = await this.extensions.toolbar(id);
      if (JSON.stringify(next) === JSON.stringify(this.extensionButtons)) return;
      this.extensionButtons = next;
      this.pushState();
    } catch (err) {
      console.error('Could not draw extension buttons:', err.message);
    }
  }

  // The interface measures the page area, so custom CSS can move it anywhere.
  place() {
    const tab = this.current;
    if (!tab) return;
    let { x, y, width, height } = this.bounds;
    if (this.state.mode === 'tor' && this.settings.get('tor.letterbox')) {
      const w = Math.max(Math.min(width, 200), width - (width % 200));
      const h = Math.max(Math.min(height, 100), height - (height % 100));
      x += Math.floor((width - w) / 2);
      y += Math.floor((height - h) / 2);
      width = w;
      height = h;
    }
    tab.view.setBounds({ x, y, width, height });
  }

  // ---- Page customisation ----

  async applyPageTweaks(tab) {
    const wc = tab.view.webContents;
    const url = wc.getURL();
    wc.setZoomFactor(this.settings.get('page.zoom') / 100);
    if (!isWeb(url) || this.state.mode === 'tor' || isSignInPage(url)) return;
    const host = hostOf(url);
    const rule = siteRule(host, this.settings.get('privacy.siteRules'));
    if (this.settings.get('privacy.hideAds') && this.settings.get('privacy.blockAds') && rule.blockAds !== false) {
      wc.insertCSS(COSMETIC_CSS).catch(() => {});
    }
    const perSite = siteRule(host, this.settings.get('page.siteCss'));
    const css = [this.settings.get('page.customCss'), typeof perSite === 'string' ? perSite : ''].join('\n').trim();
    if (css) wc.insertCSS(css).catch(() => {});
    if (!this.settings.get('page.userScripts')) return;
    for (const script of this.loadUserScripts()) {
      if (script.matches.some((p) => matchesPattern(p, url))) {
        wc.executeJavaScript(`(()=>{\n${script.source}\n})();`).catch(() => {});
      }
    }
  }

  loadUserScripts() {
    try {
      return fs.readdirSync(this.scriptsDir)
        .filter((f) => f.endsWith('.user.js'))
        .map((f) => parseUserScript(fs.readFileSync(path.join(this.scriptsDir, f), 'utf8')))
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  // ---- Events from the network layer and VPN or Tor ----

  onBlocked(wcId, reason, details) {
    const tab = this.tabs.find((t) => t.wcId === wcId);
    if (details.resourceType === 'mainFrame') {
      if (tab) tab.blockReason = reason;
      return;
    }
    if (reason !== 'ad' && reason !== 'tracker') return;
    this.state.blockedTotal += 1;
    if (tab) tab.blocked += 1;
    if (!this.blockedTimer) {
      this.blockedTimer = setTimeout(() => { this.blockedTimer = null; this.pushState(); }, 400);
    }
  }

  onConnectionStatus() {
    this.pushState();
    this.notifyPages('status-changed', /^karrot:\/\/newtab/);
    if (!this.state.ready) return;
    this.refreshAppIcons();
    // Retry pages that were blocked while still connecting.
    for (const tab of this.tabs) {
      if (tab.errorUrl && tab.view.webContents.getURL().startsWith('karrot://error')) this.load(tab, tab.errorUrl);
    }
  }

  // ---- State shared with the interface ----

  send(channel, payload) {
    if (this.win) this.ui.webContents.send(channel, payload);
  }

  notifyPages(channel, pattern, except) {
    for (const tab of this.tabs) {
      const wc = tab.view.webContents;
      if (wc !== except && pattern.test(wc.getURL())) wc.send(channel);
    }
  }

  pushState() {
    if (!this.win) return;
    const tab = this.current;
    const s = this.settings.get();
    let current = null;
    if (tab) {
      const history = tab.view.webContents.navigationHistory;
      const host = isWeb(tab.url) ? hostOf(tab.url) : '';
      current = {
        url: tab.url, host, loading: tab.loading, blocked: tab.blocked, favicon: tab.favicon,
        canBack: history.canGoBack(), canForward: history.canGoForward(),
        onHome: s.home.board.some((i) => i.kind === 'app' && i.url === tab.url),
        rule: host ? siteRule(host, s.privacy.siteRules) : {},
      };
    }
    this.send('state', {
      // Only what the toolbar needs: the home screen data can be large.
      settings: {
        theme: this.theme(), ui: s.ui, layout: s.layout, search: s.search, vpn: { type: s.vpn.type },
        privacy: { blockGoogle: s.privacy.blockGoogle, blockAds: s.privacy.blockAds, blockTrackers: s.privacy.blockTrackers, httpsOnly: s.privacy.httpsOnly, javascript: s.privacy.javascript },
      },
      themes: this.settings.themeList(),
      styles: STYLES,
      logo: logoDataUrl(s.ui.logo),
      mode: this.state.mode,
      connection: this.state.connection,
      blockedTotal: this.state.blockedTotal,
      active: this.active,
      tabs: this.tabs.map((t) => ({
        id: t.id, title: t.title, loading: t.loading, pinned: t.pinned, favicon: t.favicon, asleep: t.asleep,
        internal: t.url.startsWith('karrot:'),
      })),
      current,
      incognito: this.incognito,
      platform: process.platform,
      maximized: this.win.isMaximized(),
      extensions: this.extensionButtons,
    });
  }

  // Settings are shared, so every window is redrawn.
  settingsChanged(exceptPage) {
    for (const browser of Browser.all) browser.redraw(exceptPage);
  }

  redraw(exceptPage) {
    if (!this.win) return;
    this.network.refresh();
    this.win.setBackgroundColor(this.theme().bg);
    this.place();
    this.pushState();
    for (const tab of this.tabs) tab.view.webContents.setZoomFactor(this.settings.get('page.zoom') / 100);
    this.notifyPages('settings-changed', /^karrot:\/\/(newtab|settings|library)/, exceptPage);
  }

  // ---- Actions (toolbar buttons and keyboard shortcuts) ----

  async action(name, arg) {
    const tab = this.current;
    const wc = tab?.view.webContents;
    const history = wc?.navigationHistory;
    const cycle = (step) => {
      const i = this.tabs.indexOf(tab);
      this.activate(this.tabs[(i + step + this.tabs.length) % this.tabs.length].id);
    };
    const zoom = (delta) => wc.setZoomFactor(delta ? Math.min(3, Math.max(0.3, wc.getZoomFactor() + delta)) : this.settings.get('page.zoom') / 100);
    const actions = {
      newTab: () => { this.newTab(); this.focusUi('focus-address'); },
      closeTab: () => this.closeTab(Number.isInteger(arg) ? arg : this.active),
      selectTab: () => this.activate(arg),
      tabMenu: () => this.tabMenu(arg),
      reopenTab: () => { const url = this.closed.pop(); if (url) this.newTab(url); },
      nextTab: () => cycle(1),
      prevTab: () => cycle(-1),
      focusAddress: () => this.focusUi('focus-address'),
      find: () => this.focusUi('open-find'),
      panel: () => this.send('toggle-panel'),
      reload: () => (tab.loading ? wc.stop() : tab.errorUrl ? this.load(tab, tab.errorUrl) : wc.reload()),
      hardReload: () => wc.reloadIgnoringCache(),
      back: () => history.canGoBack() && history.goBack(),
      forward: () => history.canGoForward() && history.goForward(),
      home: () => this.load(tab, this.settings.get('home.page')),
      zoomIn: () => zoom(0.1),
      zoomOut: () => zoom(-0.1),
      zoomReset: () => zoom(0),
      devtools: () => wc.toggleDevTools(),
      settings: () => this.openSettings(),
      pin: () => this.addToHome(),
      bookmark: () => this.bookmark(),
      incognito: () => this.openIncognito(),
      library: () => this.openLibrary(),
      menu: () => mainMenu(this, arg),
      update: () => this.checkForUpdates(),
      sleepOthers: () => this.sleepOtherTabs(),
      winMinimize: () => this.win.minimize(),
      winMaximize: () => (this.win.isMaximized() ? this.win.unmaximize() : this.win.maximize()),
      winClose: () => this.win.close(),
      extension: () => this.activateExtension(arg),
      toggleTor: () => this.switchMode(this.state.mode === 'tor' ? 'direct' : 'tor'),
      toggleVpn: () => this.switchMode(this.state.mode === 'vpn' ? 'direct' : 'vpn'),
      switchMode: () => this.switchMode(arg),
      identity: () => this.newIdentity(),
      clearData: () => this.clearData(),
      toggleSetting: () => this.toggleSetting(arg),
      toggleSite: () => this.toggleSite(arg),
      setSetting: () => this.setFromUi(arg),
    };
    if (Object.hasOwn(actions, name)) await actions[name]();
  }

  // Quick controls in the control centre.
  toggleSetting(key) {
    if (!['privacy.blockAds', 'privacy.blockTrackers', 'privacy.blockGoogle', 'privacy.httpsOnly', 'privacy.javascript'].includes(key)) return;
    this.settings.set(key, !this.settings.get(key));
    this.settingsChanged();
    this.current?.view.webContents.reload();
  }

  setFromUi(change) {
    const allowed = ['search.engine', 'theme.preset', 'theme.accent', 'theme.style', 'layout.tabPosition'];
    if (!change || !allowed.includes(change.key)) return;
    this.settings.set(change.key, change.value);
    this.settingsChanged();
  }

  // "shields" turns blocking off or on for this site; "javascript" does the same for scripts.
  toggleSite(what) {
    const tab = this.current;
    const host = tab && isWeb(tab.url) ? hostOf(tab.url) : '';
    if (!host) return;
    const rules = { ...this.settings.get('privacy.siteRules') };
    const effective = siteRule(host, rules);
    const rule = { ...effective };
    if (what === 'shields') {
      const turnOff = effective.blockAds !== false || effective.blockTrackers !== false;
      rule.blockAds = !turnOff;
      rule.blockTrackers = !turnOff;
      rule.blockGoogle = !turnOff;
    } else if (what === 'javascript') {
      const on = effective.javascript ?? this.settings.get('privacy.javascript');
      rule.javascript = !on;
    } else return;
    rules[host] = rule;
    this.settings.set('privacy.siteRules', rules);
    this.settingsChanged();
    tab.view.webContents.reload();
  }

  activateExtension(request) {
    const rect = request?.rect;
    if (typeof request?.id !== 'string' || !this.current || !rect ||
        !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(rect[k]))) return;
    this.extensions?.activate(request.id, this.current.wcId, rect, !!request.menu);
  }

  openLibrary(section = '') {
    const url = `karrot://library/${section ? `#${section}` : ''}`;
    const open = this.tabs.find((t) => t.url.startsWith('karrot://library'));
    if (!open) return this.newTab(url, { title: 'Library' });
    this.activate(open.id);
    return this.load(open, url);
  }

  focusUi(channel) {
    this.ui.webContents.focus();
    this.send(channel);
  }

  openSettings() {
    const open = this.tabs.find((t) => t.url.startsWith('karrot://settings'));
    if (open) this.activate(open.id);
    else this.newTab('karrot://settings', { title: 'Settings' });
  }

  async confirm(message, detail, label) {
    const { response } = await dialog.showMessageBox(this.win, {
      type: 'question', buttons: ['Cancel', label], defaultId: 1, cancelId: 0, message, detail,
    });
    return response === 1;
  }

  async switchMode(next) {
    if (!Object.hasOwn(MODE_NAMES, next) || next === this.state.mode) return;
    if (await this.confirm(`Restart Karrot with ${MODE_NAMES[next]}?`,
      'Open tabs are closed, so different connections never share cookies.', 'Restart')) {
      this.relaunch(next);
    }
  }

  async newIdentity() {
    if (!(await this.confirm('Start a new identity?',
      'Karrot restarts with no open tabs, cookies or cache. An external Tor or VPN may keep the same route.', 'Restart'))) return;
    await Promise.all([...Browser.all].map((b) => b.network.clearData()));
    this.relaunch(this.state.mode);
  }

  async clearData() {
    if (!(await this.confirm('Clear browsing data?', 'Removes cookies, site storage and cache.', 'Clear'))) return;
    await Promise.all([...Browser.all].map((b) => b.network.clearData()));
    for (const browser of Browser.all) browser.closed = [];
    this.send('toast', 'Browsing data cleared');
  }

  watchKeys(wc) {
    wc.on('before-input-event', (event, input) => {
      const name = matchShortcut(input, this.settings.get('keys'));
      if (!name) return;
      event.preventDefault();
      this.action(name);
    });
  }

  searchUrl(input) {
    const engines = this.settings.get('search.engines');
    const chosen = this.settings.get(this.state.mode === 'tor' ? 'search.torEngine' : 'search.engine');
    return resolveInput(input, engines[chosen] || Object.values(engines)[0]);
  }

  async pickWallpaper() {
    const { filePaths } = await dialog.showOpenDialog(this.win, {
      properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png'] }],
    });
    if (!filePaths[0]) return false;
    let image = nativeImage.createFromPath(filePaths[0]);
    if (image.isEmpty()) throw new Error('That image could not be opened.');
    if (image.getSize().width > 2560) image = image.resize({ width: 2560, quality: 'good' });
    this.settings.set('home.wallpaperImage', `data:image/jpeg;base64,${image.toJPEG(86).toString('base64')}`);
    this.settings.set('home.wallpaper', 'image');
    return true;
  }

  homeData() {
    const s = this.settings.get();
    return {
      theme: this.theme(), themes: this.settings.themeList(), styles: STYLES, ui: s.ui, home: s.home, wallpapers: WALLPAPERS,
      options: HOME_OPTIONS, itemStyle: ITEM_STYLE, anchors: ANCHORS,
      incognito: this.incognito, bookmarks: s.bookmarks.items.slice(0, 300).map(({ title, url }) => ({ title, url })),
      search: { engine: this.state.mode === 'tor' ? s.search.torEngine : s.search.engine, engines: Object.keys(s.search.engines) },
      mode: this.state.mode, connection: this.state.connection, blockedTotal: this.state.blockedTotal,
    };
  }
}

Browser.all = new Set();

module.exports = { Browser, isWeb, hostOf, PRELOAD_DIR };

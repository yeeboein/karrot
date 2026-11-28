'use strict';
// The dropdown next to the window buttons. It is a system menu, so it can open over web pages.
const { Menu, app } = require('electron');

const MENU_BOOKMARKS = 25;
// "&" marks keyboard accelerators in menu labels.
const label = (text) => String(text).slice(0, 60).replace(/&/g, '&&');

function mainMenu(browser, anchor) {
  const { settings, state } = browser;
  const tab = browser.current;
  const web = /^https?:/i.test(tab?.url || '');
  const keys = settings.get('keys');
  // Shortcuts are shown for reference; Karrot handles the key presses itself.
  const item = (text, action, key, more = {}) => ({
    label: text, click: () => browser.action(action),
    ...(key && keys[key] ? { accelerator: keys[key], registerAccelerator: false } : {}), ...more,
  });
  const connection = (mode, text) => ({
    label: text, type: 'radio', checked: state.mode === mode,
    click: () => browser.switchMode(mode),
  });

  const bookmarks = settings.get('bookmarks.items');
  const extensions = browser.extensions?.list() || [];

  const template = [
    item('New tab', 'newTab', 'newTab'),
    item('New incognito window', 'incognito', 'incognito'),
    { type: 'separator' },
    { label: 'Tor and VPN', submenu: [
      connection('direct', 'Normal connection'),
      connection('vpn', 'VPN'),
      connection('tor', 'Tor'),
      { type: 'separator' },
      { label: state.connection.message.slice(0, 80), enabled: false },
      item('New identity (restarts)', 'identity', 'identity'),
      { label: 'VPN and Tor settings', click: () => browser.openSettings() },
    ] },
    { type: 'separator' },
    { label: 'Bookmarks', submenu: [
      item('Bookmark this page', 'bookmark', 'bookmark', { enabled: web }),
      item('All bookmarks', 'library', 'library'),
      ...(bookmarks.length ? [{ type: 'separator' }] : []),
      ...bookmarks.slice(0, MENU_BOOKMARKS).map((b) => ({ label: label(b.title), click: () => browser.newTab(b.url) })),
    ] },
    { label: 'Import from Chrome and other browsers…', click: () => browser.openLibrary('import') },
    { label: 'Extensions', submenu: browser.extensions ? [
      { label: 'Get extensions from the Chrome Web Store', click: () => browser.newTab('https://chromewebstore.google.com/') },
      { label: 'Manage extensions', click: () => browser.openLibrary('extensions') },
      ...(extensions.length ? [{ type: 'separator' }] : []),
      ...extensions.map((e) => ({ label: label(e.name), enabled: e.hasOptions, click: () => browser.extensions.openOptions(e.id) })),
    ] : [{ label: browser.incognito ? 'Off in incognito' : state.mode !== 'direct' ? 'Off in this mode' : 'Off. Turn on in Settings, then restart', enabled: false },
      { label: 'About extensions', click: () => browser.openLibrary('extensions') }] },
    { type: 'separator' },
    { label: 'Sleep other tabs now (frees memory)', click: () => browser.action('sleepOthers') },
    item('Add page to home screen', 'pin', 'pin', { enabled: web }),
    item('Find in page', 'find', 'find'),
    { label: 'Zoom', submenu: [
      item('Zoom in', 'zoomIn', 'zoomIn'), item('Zoom out', 'zoomOut', 'zoomOut'), item('Reset', 'zoomReset', 'zoomReset'),
    ] },
    item('Control centre', 'panel', 'panel'),
    item('Clear browsing data…', 'clearData', 'clearData'),
    item('Developer tools', 'devtools', 'devtools'),
    { type: 'separator' },
    item('Settings', 'settings', 'settings'),
    { label: `Check for updates… (version ${app.getVersion()})`, click: () => browser.action('update') },
    ...(browser.incognito ? [{ label: 'Close incognito window', click: () => browser.win.close() }] : []),
    { label: 'Quit Karrot', click: () => app.quit() },
  ];

  const point = anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
    ? { x: Math.round(anchor.x), y: Math.round(anchor.y) } : {};
  Menu.buildFromTemplate(template).popup({ window: browser.win, ...point });
}

module.exports = { mainMenu };

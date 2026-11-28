'use strict';
// Chrome Web Store extensions, used only in normal-mode, non-incognito windows.
// The store library downloads with its own network code, which would go around a
// VPN or Tor proxy, so this module must never be loaded in those modes.
const fs = require('fs');
const path = require('path');

// `getBrowser` returns the normal window that extension tabs belong to.
async function setupExtensions(ses, { dir, getBrowser, dialog, autoUpdate }) {
  // Loaded only when needed.
  const { ElectronChromeExtensions } = require('electron-chrome-extensions');
  const store = require('electron-chrome-web-store');

  const tabOf = (wc) => getBrowser()?.tabs.find((t) => t.view.webContents === wc);
  const openTabs = (details) => {
    const browser = getBrowser();
    if (!browser) throw new Error('No Karrot window is open.');
    const urls = [details?.url || 'karrot://newtab'].flat();
    const tabs = urls.map((url) => browser.newTab(url, { background: details?.active === false }));
    return { browser, tabs };
  };

  const api = new ElectronChromeExtensions({
    session: ses,
    createTab: async (details) => {
      const { browser, tabs } = openTabs(details);
      return [tabs[0].view.webContents, browser.win];
    },
    selectTab: (wc) => {
      const tab = tabOf(wc);
      if (tab && getBrowser().active !== tab.id) getBrowser().activate(tab.id);
    },
    removeTab: (wc) => {
      const tab = tabOf(wc);
      if (tab) getBrowser().closeTab(tab.id);
    },
    // Karrot opens extension "windows" as tabs. Without removeWindow the library
    // would close Karrot's own window.
    // An extension asking for more than it was installed with needs your yes.
    requestPermissions: async (extension, request) => {
      const browser = getBrowser();
      if (!browser) return false;
      const wanted = [...(request.permissions || []), ...(request.origins || [])];
      const { response } = await dialog.showMessageBox(browser.win, {
        type: 'question', buttons: ['Block', 'Allow'], defaultId: 0, cancelId: 0,
        message: `Give "${extension.name}" more access?`,
        detail: wanted.slice(0, 25).join('\n'),
      });
      return response === 1;
    },
    createWindow: async (details) => openTabs(details).browser.win,
    removeWindow: async () => {},
  });

  // Some popups, Proton Pass among them, have no size of their own here and would open
  // as a speck. Chrome gives them room, so Karrot does too.
  api.on('browser-action-popup-created', (popup) => {
    popup.whenReady().then(() => setTimeout(() => {
      if (popup.isDestroyed() || !popup.browserWindow) return;
      const { width, height } = popup.browserWindow.getBounds();
      if (width >= 120 && height >= 120) return;
      popup.browserWindow.webContents.removeAllListeners('preferred-size-changed');
      popup.setSize({ width: 420, height: 600 });
      popup.updatePosition();
      popup.show();
    }, 600));
  });

  const confirmInstall = async (name, permissions) => {
    const browser = getBrowser();
    const { response } = await dialog.showMessageBox(browser.win, {
      type: 'question', buttons: ['Cancel', 'Add extension'], defaultId: 0, cancelId: 0,
      message: `Add "${name}" to Karrot?`,
      detail: `It asks for: ${permissions.length ? permissions.slice(0, 25).join(', ') : 'no special permissions'}.\n\nExtensions can read and change the pages you visit. Only add ones you trust.`,
    });
    return response === 1;
  };

  await store.installChromeWebStore({
    session: ses,
    extensionsPath: dir,
    // Update checks would contact Google on their own, so they follow "Block Google tracking".
    autoUpdate,
    beforeInstall: async ({ localizedName, manifest }) => {
      const permissions = [...(manifest.permissions || []), ...(manifest.host_permissions || [])];
      return { action: (await confirmInstall(localizedName, permissions)) ? 'allow' : 'deny' };
    },
  });

  // Background scripts of newer extensions have to be started by the browser.
  const startWorker = (extension) => {
    if (extension.manifest.manifest_version !== 3 || !extension.manifest.background?.service_worker) return;
    ses.serviceWorkers.startWorkerForScope(extension.url).catch((err) => console.error('Extension did not start:', err.message));
  };
  ses.extensions.getAllExtensions().forEach(startWorker);
  ses.extensions.on('extension-ready', (_e, extension) => startWorker(extension));

  // ---- Toolbar buttons ----
  // These use parts of the library that are not public, so its version is pinned.
  const actions = api.api.browserAction;
  const icons = new Map();
  let onChange = () => {};
  actions.observers.add({ isDestroyed: () => false, send: () => onChange() });

  const iconFor = async (id, tabId, stamp) => {
    const key = `${id} ${tabId} ${stamp || ''}`;
    if (!icons.has(key)) {
      const response = actions.handleCRXRequest({ url: `crx://extension-icon/${id}/32/2?tabId=${tabId}` });
      const data = response.ok ? `data:image/png;base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}` : '';
      if (icons.size > 300) icons.clear();
      icons.set(key, data);
    }
    return icons.get(key);
  };

  const find = (id) => ses.extensions.getExtension(id);

  return {
    api,
    onChange: (fn) => { onChange = fn; },

    async toolbar(tabId) {
      const { actions: all } = actions.getState();
      return Promise.all(all.filter((a) => find(a.id)).map(async (action) => {
        const info = { ...action, ...(action.tabs[tabId] || {}) };
        return {
          id: action.id,
          title: String(info.title || find(action.id).name),
          badge: String(info.text || '').slice(0, 4),
          color: typeof info.color === 'string' ? info.color : '',
          icon: await iconFor(action.id, tabId, info.iconModified),
        };
      }));
    },

    activate(id, tabId, anchorRect, menu) {
      if (!find(id)) return;
      if (menu) actions.activateContextMenu({ extensionId: id, anchorRect });
      else actions.activateClick({ extensionId: id, tabId, anchorRect, alignment: 'bottom left' });
    },

    list() {
      return ses.extensions.getAllExtensions().map((e) => ({
        id: e.id, name: e.name, version: e.version,
        description: String(e.manifest.description || '').startsWith('__MSG_') ? '' : String(e.manifest.description || ''),
        hasOptions: !!(e.manifest.options_page || e.manifest.options_ui?.page),
      })).sort((a, b) => a.name.localeCompare(b.name));
    },

    openOptions(id) {
      const extension = find(id);
      const page = extension?.manifest.options_page || extension?.manifest.options_ui?.page;
      if (page) getBrowser().newTab(new URL(page, extension.url).toString());
    },

    // Used by import. The Web Store button has its own confirmation.
    async install(id, name, permissions) {
      if (!/^[a-p]{32}$/.test(id)) throw new Error('That is not an extension ID.');
      if (find(id)) return true;
      if (!(await confirmInstall(name, permissions))) return false;
      startWorker(await store.installExtension(id, { session: ses, extensionsPath: dir }));
      return true;
    },

    async remove(id) {
      if (!find(id)) return;
      await store.uninstallExtension(id, { session: ses, extensionsPath: dir });
      onChange();
    },

    items: (wc, params) => api.getContextMenuItems(wc, params),
  };
}

// When cookies are not kept, wipes website data but leaves extension settings.
async function wipeSiteData(ses, extensionsDir) {
  let ids = [];
  try { ids = fs.readdirSync(extensionsDir).filter((n) => /^[a-p]{32}$/.test(n) && fs.statSync(path.join(extensionsDir, n)).isDirectory()); } catch { /* none installed */ }
  try {
    await ses.clearData({ excludeOrigins: ids.map((id) => `chrome-extension://${id}`) });
  } catch (err) {
    console.error('Clearing site data another way:', err.message);
    await ses.clearStorageData({ storages: ['cookies'] });
    await ses.clearCache();
  }
  await ses.clearAuthCache();
  await ses.cookies.flushStore();
}

module.exports = { setupExtensions, wipeSiteData };

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, protocol, session, dialog, shell, Menu } = require('electron');
const { SettingsStore } = require('./settings');
const { TorController, MANAGED_PORT } = require('./tor');
const { VpnController, resolveEndpoint, proxyRule } = require('./vpn');
const { FilterLists } = require('./filters');
const { userAgentFor } = require('./privacy');
const { honestUserAgent } = require('./google');
const { setupSession } = require('./network');
const { Browser } = require('./browser');
const { createUpdater } = require('./updater');
const { registerIpc } = require('./ipc');
const { setupExtensions, wipeSiteData } = require('./extensions');

const MODE_FLAG = '--karrot-mode=';
const MODES = ['direct', 'vpn', 'tor'];
// Where vendor/tor is looked up: in the app's resources when installed, else the project folder.
const APP_ROOT = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..');

app.setName('Karrot');
const settings = new SettingsStore(path.join(app.getPath('userData'), 'karrot-settings.json'));
const userData = app.getPath('userData');
const scriptsDir = path.join(userData, 'userscripts');

const flag = process.argv.find((a) => a.startsWith(MODE_FLAG))?.slice(MODE_FLAG.length);
const mode = MODES.includes(flag) ? flag : settings.get('connection.defaultMode');
const protectedMode = mode !== 'direct';

// The VPN endpoint must be known before Chromium starts. A bad setup blocks browsing.
let vpnEndpoint = null;
let setupError = null;
if (mode === 'vpn') {
  try { vpnEndpoint = resolveEndpoint(settings.get('vpn')); } catch (err) { setupError = err.message; }
}

// ---- Flags that must be set before Chromium starts ----
const sw = (name, value) => app.commandLine.appendSwitch(name, value);
for (const name of [
  'disable-background-networking', 'disable-component-update', 'disable-domain-reliability',
  'disable-sync', 'disable-breakpad', 'no-pings', 'no-first-run',
]) sw(name);
sw('disable-features', [
  'MediaRouter', 'OptimizationHints', 'AutofillServerCommunication', 'Translate',
  'CertificateTransparencyComponentUpdater', 'InterestFeedContentSuggestions',
  ...(settings.get('memory.saver') ? ['SpareRendererForSitePerProcess', 'BackForwardCache'] : []),
].join(','));
if (protectedMode || settings.get('privacy.webrtc') !== 'default') {
  sw('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
}

let tempSessionDir = null;
if (protectedMode) {
  // Chromium must never resolve site names itself; the proxy resolves them.
  const proxyHost = vpnEndpoint?.host.replace(/^\[|\]$/g, '') || '127.0.0.1';
  sw('host-resolver-rules', `MAP * ~NOTFOUND , EXCLUDE ${proxyHost}`);
  sw('disable-quic');
  // VPN and Tor modes keep their Chromium profile in a throwaway folder.
  tempSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), `karrot-${mode}-`));
  app.setPath('sessionData', tempSessionDir);
}
if (mode === 'tor') {
  sw('lang', 'en-US');
  sw('time-zone-for-testing', 'UTC');
  process.env.TZ = 'UTC';
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'karrot', privileges: { standard: true, secure: true } },
]);

app.enableSandbox();

const identity = mode === 'tor' ? 'Chrome' : settings.get('privacy.identity');
// Tor mode uses the same name on every computer, so users do not stand out.
app.userAgentFallback = userAgentFor(identity, process.versions.chrome.split('.')[0], mode === 'tor' ? 'win32' : process.platform);

let connector = null;
let mainBrowser = null;
let beforeQuit = null; // clean-up to finish before the app closes

function relaunch(nextMode) {
  const args = process.argv.slice(1).filter((a) => !a.startsWith(MODE_FLAG));
  args.push(`${MODE_FLAG}${nextMode}`);
  app.relaunch({ args });
  app.quit();
}

const proxyConfig = (rule) => ({
  mode: 'fixed_servers',
  proxyRules: rule, // no DIRECT fallback: fail closed
  proxyBypassRules: '<-loopback>',
});

// Asks which address the outside world sees, through the given proxy.
async function exitInfo(rule) {
  // A separate session lets the check run while normal tabs stay blocked.
  const ses = session.fromPartition('karrot-check');
  await ses.setProxy(proxyConfig(rule));
  const res = await ses.fetch('https://check.torproject.org/api/ip', {
    cache: 'no-store', signal: AbortSignal.timeout(45000),
  });
  return res.json();
}

async function connect(rule, state, torPort) {
  const name = mode === 'tor' ? 'Tor' : 'VPN';
  connector.on('status', (s) => state.setConnection(s));
  connector.on('exit', () => state.setConnection({ state: 'error', message: `${name} stopped. Browsing is blocked.` }));
  try {
    state.setConnection({ state: 'connecting', message: `Connecting to ${name}`, progress: 0 });
    if (mode === 'tor') await connector.startOn(torPort);
    else await connector.start();
    if (!settings.get(`${mode}.verify`)) {
      state.setConnection({ state: 'ready', message: 'Connected (not verified)' });
      return;
    }
    state.setConnection({ state: 'connecting', message: `Checking the ${name} connection`, progress: 100 });
    const info = await exitInfo(rule);
    if (mode === 'tor' && info.IsTor !== true) {
      throw new Error('The proxy answered, but its traffic is not leaving through Tor.');
    }
    state.setConnection({ state: 'ready', message: `Connected. Websites see ${info.IP}`, ip: info.IP });
  } catch (err) {
    state.setConnection({ state: 'error', message: err.message });
  }
}

app.whenReady().then(async () => {
  const provider = settings.get('privacy.secureDns');
  if (!protectedMode && provider !== 'off') {
    app.configureHostResolver({
      secureDnsMode: 'secure',
      secureDnsServers: [{
        quad9: 'https://dns.quad9.net/dns-query',
        cloudflare: 'https://cloudflare-dns.com/dns-query',
        mullvad: 'https://dns.mullvad.net/dns-query',
      }[provider]],
    });
  }

  const keep = !protectedMode && settings.get('privacy.keepCookies');
  // Extensions only work with a session saved on disk. If cookies are not to be
  // kept, website data is wiped at start and on closing.
  const wantExtensions = !protectedMode && settings.get('extensions.enabled');
  const web = session.fromPartition(keep || wantExtensions ? 'persist:karrot' : `karrot-${mode}`);
  const extensionsDir = path.join(userData, 'Extensions');

  const state = {
    mode,
    identity,
    honestAgent: honestUserAgent(app.getVersion(), process.versions.chrome, process.versions.electron),
    blockedTotal: 0,
    connection: protectedMode
      ? { state: 'connecting', message: 'Starting', progress: 0 }
      : { state: 'off', message: 'Normal connection' },
    // In VPN and Tor modes requests stay blocked until the connection is ready.
    get ready() { return !protectedMode || this.connection.state === 'ready'; },
    setConnection(next) {
      this.connection = next;
      for (const browser of Browser.all) browser.onConnectionStatus();
    },
  };

  let rule = null;
  let torPort = null;
  if (mode === 'tor') {
    connector = new TorController({ dataDir: path.join(userData, 'tor-data'), appRoot: APP_ROOT, config: settings.get('tor') });
    torPort = await connector.pickPort();
    rule = `socks5://127.0.0.1:${torPort || MANAGED_PORT}`;
  } else if (mode === 'vpn') {
    connector = new VpnController({ dataDir: path.join(userData, 'vpn-data'), config: settings.get('vpn') });
    // With a broken setup, point at a closed port so nothing can leave.
    rule = vpnEndpoint ? proxyRule(vpnEndpoint) : 'socks5://127.0.0.1:1';
  }
  if (rule) {
    // The proxy is in place before the first tab exists.
    await web.setProxy(proxyConfig(rule));
    await session.defaultSession.setProxy(proxyConfig(rule));
  }

  fs.mkdirSync(scriptsDir, { recursive: true });
  const filters = new FilterLists(path.join(userData, 'filter-lists.json'));
  const network = setupSession(web, { settings, state, filters, dialog, getBrowser: () => mainBrowser });

  if (wantExtensions && !keep) {
    const wipe = () => wipeSiteData(web, extensionsDir).catch((err) => console.error('Could not clear site data:', err.message));
    await wipe();
    beforeQuit = wipe;
  }

  let extensions = null;
  const normalWindow = () => (mainBrowser?.win ? mainBrowser : null);
  if (wantExtensions) {
    try {
      extensions = await setupExtensions(web, {
        dir: extensionsDir, getBrowser: normalWindow, dialog, autoUpdate: !settings.get('privacy.blockGoogle'),
      });
      extensions.onChange(() => normalWindow()?.refreshExtensions());
    } catch (err) {
      console.error('Extensions could not start:', err);
    }
  }

  registerIpc({ settings, state, filters, scriptsDir, seed: Math.floor(Math.random() * 2 ** 31) });

  // A Mac needs an application menu for copy, paste and quit to work.
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));

  // Updates use the browsing session, so they go through the VPN or Tor when one is on.
  const anyWindow = () => [...Browser.all].find((b) => b.win);
  const checkForUpdates = createUpdater({
    app, dialog, shell,
    fetch: (url, init) => web.fetch(url, init),
    getWindow: () => anyWindow()?.win,
    notify: (message) => anyWindow()?.send('toast', message),
  });

  // Each incognito window has its own in-memory session, which is emptied when it closes.
  let incognitoCount = 0;
  const openIncognito = async () => {
    const ses = session.fromPartition(`karrot-incognito-${++incognitoCount}`);
    if (rule) await ses.setProxy(proxyConfig(rule));
    let window = null;
    const isolated = setupSession(ses, { settings, state, filters, dialog, getBrowser: () => window });
    window = new Browser({
      settings, state, web: ses, network: isolated, filters, scriptsDir, relaunch, openIncognito, checkForUpdates,
      incognito: true,
      onClosed: () => isolated.clearData().catch(() => {}),
    });
    window.open();
  };

  mainBrowser = new Browser({ settings, state, web, network, filters, scriptsDir, relaunch, extensions, openIncognito, checkForUpdates });
  mainBrowser.open();
  // The automatic check is skipped in VPN and Tor modes, and when running from the source code.
  if (!protectedMode && app.isPackaged && settings.get('updates.auto')) setTimeout(() => checkForUpdates({ quiet: true }), 20000);

  if (setupError) state.setConnection({ state: 'error', message: setupError });
  else if (protectedMode) connect(rule, state, torPort);
});

app.on('window-all-closed', () => app.quit());

app.on('before-quit', (event) => {
  if (!beforeQuit) return;
  event.preventDefault();
  const finish = beforeQuit;
  beforeQuit = null;
  // Never hang on closing: the next start wipes again.
  Promise.race([finish(), new Promise((resolve) => setTimeout(resolve, 3000))]).finally(() => app.quit());
});

app.on('will-quit', () => {
  connector?.stop();
  if (tempSessionDir) {
    try { fs.rmSync(tempSessionDir, { recursive: true, force: true }); } catch { /* files may still be locked */ }
  }
});

// Certificate errors keep Chromium's default behaviour: the load is rejected.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

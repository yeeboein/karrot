'use strict';
// Applies the privacy rules and the karrot:// pages to the browsing session.
const fs = require('fs');
const path = require('path');
const P = require('./privacy');
const { logoById } = require('./logos');

const PAGES_DIR = path.join(__dirname, '..', 'pages');
const PAGE_FILES = {
  'newtab/': ['newtab.html', 'text/html'],
  'settings/': ['settings.html', 'text/html'],
  'error/': ['error.html', 'text/html'],
  'library/': ['library.html', 'text/html'],
};
const ASSETS = {
  'library.js': 'text/javascript', 'widgets.js': 'text/javascript', 'look.js': 'text/javascript',
  'widgets.css': 'text/css', 'pages.css': 'text/css', 'newtab.js': 'text/javascript',
  'settings.js': 'text/javascript', 'error.js': 'text/javascript', 'newtab.css': 'text/css',
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src data:; base-uri 'none'; form-action 'none'";

function buildContext(settings, state, filters) {
  const s = settings.get();
  const torMode = state.mode === 'tor';
  const adSet = new Set(P.AD_DOMAINS);
  for (const d of P.parseBlocklist(s.privacy.blockedDomains.join('\n'))) adSet.add(d);
  for (const d of filters?.ads || []) adSet.add(d);
  const trackerSet = new Set(P.TRACKER_DOMAINS);
  for (const d of filters?.trackers || []) trackerSet.add(d);
  return {
    torMode,
    protectedMode: state.mode !== 'direct',
    adSet,
    trackerSet,
    blockAds: s.privacy.blockAds,
    hideClientHints: state.identity === 'Firefox' || state.identity === 'Safari',
    allowSet: new Set(P.parseBlocklist(s.privacy.allowedDomains.join('\n'))),
    blockTrackers: s.privacy.blockTrackers,
    blockGoogle: s.privacy.blockGoogle,
    // Tor mode keeps the common browser name, so users do not stand out.
    googleUserAgent: !torMode && s.privacy.honestGoogle ? state.honestAgent : '',
    blockThirdPartyCookies: s.privacy.blockThirdPartyCookies,
    httpsOnly: s.privacy.httpsOnly,
    stripParams: s.privacy.stripParams,
    trackingParams: s.privacy.trackingParams.map((p) => p.toLowerCase()),
    referrerPolicy: s.privacy.referrer,
    sendGpc: s.privacy.sendGpc,
    javascript: s.privacy.javascript && !(torMode && s.tor.securityLevel === 'safest'),
    siteRules: s.privacy.siteRules,
    acceptLanguage: torMode || s.privacy.fingerprintProtection ? 'en-US,en;q=0.9' : '',
  };
}

function setupSession(ses, { settings, state, filters, dialog, getBrowser }) {
  const allowed = new Set(); // single addresses let through, such as a tab's own icon
  const httpAllowed = new Set(); // hosts the user allowed over plain HTTP, this run only
  const topUrls = new Map(); // webContentsId -> address of the page being loaded
  let context = buildContext(settings, state, filters);

  const ctx = () => ({ ...context, httpAllowed, ready: state.ready });
  const refresh = () => { context = buildContext(settings, state, filters); };

  const info = (d) => ({
    url: d.url,
    resourceType: d.resourceType,
    topUrl: d.resourceType === 'mainFrame'
      ? d.url
      : topUrls.get(d.webContentsId) || d.frame?.top?.url || d.referrer || '',
  });

  ses.protocol.handle('karrot', async (request) => {
    const url = new URL(request.url);
    const name = url.pathname.slice(1);
    const page = PAGE_FILES[`${url.host}/`];
    let file = null;
    let type = null;
    if (page && name === '') [file, type] = page;
    else if (page && Object.hasOwn(ASSETS, name)) [file, type] = [name, ASSETS[name]];
    // The logo the user picked.
    if (page && name === 'logo.svg') {
      return new Response(logoById(settings.get('ui.logo')).svg, { headers: { 'content-type': 'image/svg+xml' } });
    }
    // Visual styles are shared with the browser window.
    if (page && name === 'styles.css') [file, type] = ['../ui/styles.css', 'text/css'];
    if (!file) return new Response('Not found', { status: 404 });
    const body = await fs.promises.readFile(path.join(PAGES_DIR, file));
    return new Response(body, {
      headers: { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': CSP },
    });
  });

  ses.webRequest.onBeforeRequest((details, callback) => {
    if (details.url.startsWith('karrot:')) {
      // Websites may not embed or load the browser's own pages.
      const initiator = details.frame?.url || '';
      const fromWeb = details.resourceType !== 'mainFrame' && !initiator.startsWith('karrot:');
      return callback({ cancel: fromWeb });
    }
    if (details.resourceType === 'mainFrame') topUrls.set(details.webContentsId, details.url);
    // The icon of a Google page that is open on screen may be fetched for its tab.
    const decision = allowed.has(details.url) ? {} : P.decideRequest(info(details), ctx());
    if (decision.cancel) {
      getBrowser()?.onBlocked(details.webContentsId, decision.cancel, details);
      return callback({ cancel: true });
    }
    callback(decision.redirectURL ? { redirectURL: decision.redirectURL } : {});
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: P.rewriteRequestHeaders(details.requestHeaders, info(details), ctx()) });
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    if (!/^https?:/.test(details.url)) return callback({});
    callback({ responseHeaders: P.rewriteResponseHeaders(details.responseHeaders || {}, info(details), ctx()) });
  });

  const ALWAYS_OK = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
  const ASKABLE = new Set(['media', 'geolocation', 'notifications', 'clipboard-read']);
  const granted = new Set(); // "origin permission", this run only

  const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };

  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (ALWAYS_OK.has(permission)) return callback(true);
    const origin = originOf(details.requestingUrl || wc.getURL());
    if (state.mode === 'tor' || !ASKABLE.has(permission) || !origin ||
        settings.get('privacy.permissions') !== 'ask') return callback(false);
    const what = permission === 'media' ? (details.mediaTypes || []).join(' and ') || 'camera or microphone' : permission;
    const { response } = await dialog.showMessageBox(getBrowser().win, {
      type: 'question', buttons: ['Block', 'Allow until restart'], defaultId: 0, cancelId: 0,
      message: `Allow ${origin} to use: ${what}?`,
    });
    if (response === 1) granted.add(`${origin} ${permission}`);
    callback(response === 1);
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
    ALWAYS_OK.has(permission) ||
    (state.mode !== 'tor' && granted.has(`${originOf(requestingOrigin)} ${permission}`)));
  ses.setDevicePermissionHandler(() => false);

  // The spell checker downloads dictionaries from a Google server.
  ses.setSpellCheckerEnabled(false);

  return {
    refresh,
    allow: (url) => { if (allowed.size > 200) allowed.clear(); allowed.add(url); },
    allowHttp: (host) => httpAllowed.add(host),
    forget: (id) => topUrls.delete(id),
    async clearData() {
      await ses.clearStorageData();
      await ses.clearCache();
      await ses.clearAuthCache();
      await ses.clearHostResolverCache();
      await ses.closeAllConnections();
      httpAllowed.clear();
      granted.clear();
    },
  };
}

module.exports = { setupSession, buildContext };

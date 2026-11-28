'use strict';
// Which addresses belong to Google, and when "Block Google tracking" stops a request.
const { osToken } = require('./platform');

// Google's own country domains, such as google.com, google.de, google.co.uk and google.com.au.
const COUNTRY = /(^|\.)google(\.com?)?\.[a-z]{2}$|(^|\.)google\.com$|\.google$/;
const DOMAINS = [
  'googleapis.com', 'googleusercontent.com', 'gstatic.com', 'google-analytics.com', 'googletagmanager.com',
  'googletagservices.com', 'googlesyndication.com', 'googleadservices.com', 'doubleclick.net', 'doubleclick.com',
  'adservice.google.com', 'admob.com', 'adsense.com', 'app-measurement.com', 'crashlytics.com', 'firebaseio.com',
  'firebaseapp.com', 'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'ytimg.com', 'googlevideo.com', 'ggpht.com',
  'gmail.com', 'goo.gl', 'g.co', 'g.page', 'recaptcha.net', 'gvt1.com', 'gvt2.com', 'gvt3.com', '1e100.net',
  'chrome.com', 'chromium.org', 'android.com', 'withgoogle.com', 'googleblog.com', 'googleoptimize.com',
  '2mdn.net', 'admeld.com', 'urchin.com',
];

const clean = (host) => String(host || '').toLowerCase().replace(/\.+$/, '');

function isGoogleHost(hostname) {
  const host = clean(hostname);
  return COUNTRY.test(host) || DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

// Google's analytics and advertising, which no page needs in order to work.
const TRACKING_DOMAINS = [
  'google-analytics.com', 'googletagmanager.com', 'googletagservices.com', 'googlesyndication.com',
  'googleadservices.com', 'doubleclick.net', 'doubleclick.com', '2mdn.net', 'app-measurement.com',
  'adservice.google.com', 'admob.com', 'urchin.com', 'googleoptimize.com',
  'csp.withgoogle.com', 'ogads-pa.clients6.google.com', 'adtrafficquality.google',
];
// Addresses on Google's own sites that report what you do.
const TRACKING_PATHS = /^\/(gen_204|client_204|ptracking|pagead\/|pcs\/activeview|ads\/|api\/stats\/|youtubei\/v1\/log_event|log($|\/)|csi($|_))/;

function isGoogleTracking(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const host = clean(u.hostname);
  if (TRACKING_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return true;
  return isGoogleHost(host) && TRACKING_PATHS.test(u.pathname);
}

// Google may load when you open a Google page yourself, but not its tracking. It is
// stopped entirely inside other websites, and in anything with no page behind it.
function blocksGoogle({ url, resourceType, topUrl }) {
  if (!isGoogleHost(hostOf(url)) || resourceType === 'mainFrame') return false;
  const top = hostOf(topUrl);
  if (!isGoogleHost(top)) return true;
  // The sign-in page is left alone, so that Karrot does not interfere with it.
  return top !== 'accounts.google.com' && isGoogleTracking(url);
}

// Karrot's true name and engine, in the form browsers use to introduce themselves.
function honestUserAgent(appVersion, chromeVersion, electronVersion, platform = process.platform) {
  return `Mozilla/5.0 (${osToken(platform)}) AppleWebKit/537.36 (KHTML, like Gecko) ` +
    `Karrot/${appVersion} Chrome/${String(chromeVersion).split('.')[0]}.0.0.0 Electron/${electronVersion} Safari/537.36`;
}

module.exports = { isGoogleHost, isGoogleTracking, blocksGoogle, honestUserAgent };

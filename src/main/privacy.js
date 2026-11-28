'use strict';
const { isGoogleHost, blocksGoogle } = require('./google');
const { osToken } = require('./platform');
// Pure privacy logic: no Electron imports, so it can be unit tested with plain Node.

const AD_DOMAINS = `
doubleclick.net googlesyndication.com googleadservices.com googletagservices.com adservice.google.com
ads-twitter.com ads.linkedin.com amazon-adsystem.com criteo.com criteo.net taboola.com outbrain.com adnxs.com
rubiconproject.com pubmatic.com openx.net casalemedia.com adsafeprotected.com moatads.com adform.net
smartadserver.com bidswitch.net sharethrough.com teads.tv yieldmo.com media.net adroll.com adsrvr.org
ads.tiktok.com ads.pinterest.com ads.reddit.com 33across.com indexww.com lijit.com sovrn.com triplelift.com
gumgum.com contextweb.com spotxchange.com spotx.tv smaato.net inmobi.com applovin.com unityads.unity3d.com
vungle.com adcolony.com mgid.com revcontent.com popads.net popcash.net propellerads.com onclickads.net
exoclick.com trafficjunky.net juicyads.com adsterra.com zedo.com yieldlab.net improvedigital.com
stickyadstv.com serving-sys.com flashtalking.com innovid.com 2mdn.net advertising.com adtech.de
amazonaax.com ad-delivery.net adkernel.com emxdgt.com onetag-sys.com seedtag.com nativo.com
`.trim().split(/\s+/);

const TRACKER_DOMAINS = `
google-analytics.com googletagmanager.com analytics.google.com connect.facebook.net facebook.net
analytics.twitter.com px.ads.linkedin.com snap.licdn.com bat.bing.com clarity.ms scorecardresearch.com
quantserve.com quantcount.com chartbeat.com chartbeat.net hotjar.com hotjar.io fullstory.com mouseflow.com
crazyegg.com mixpanel.com segment.io segment.com amplitude.com heapanalytics.com newrelic.com nr-data.net
demdex.net omtrdc.net 2o7.net everesttech.net bluekai.com krxd.net exelator.com rlcdn.com agkn.com mathtag.com
tapad.com branch.io appsflyer.com adjust.com onesignal.com pushwoosh.com analytics.tiktok.com mc.yandex.ru
sc-static.net ct.pinterest.com events.reddit.com matomo.cloud statcounter.com histats.com
optimizely.com kissmetrics.com inspectlet.com luckyorange.com smartlook.com logrocket.com
parsely.com permutive.com liadm.com id5-sync.com crwdcntrl.net eyeota.net zemanta.com
`.trim().split(/\s+/);

// Hides the empty boxes left behind. Kept narrow to avoid hiding real content.
const COSMETIC_CSS = [
  'ins.adsbygoogle', '[id^="google_ads_iframe"]', '[id^="div-gpt-ad"]', '.ad-banner', '.ad-container',
  '.ad-slot', '.ad-wrapper', '.adsbox', '.advertisement', '[data-ad-slot]', '[data-ad-unit]',
  'iframe[src*="doubleclick.net"]', '[id^="taboola-"]', '.OUTBRAIN', '.trc_related_container',
].join(',') + '{display:none!important}';

const TRACKING_PARAMS = [
  'utm_*', 'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid',
  'twclid', 'ttclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'oly_anon_id',
  'oly_enc_id', 'vero_id', 'wickedid', 'mkt_tok', 's_cid', 'li_fat_id',
];

// Approximation of the Public Suffix List, covering common two-level suffixes.
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'edu.au',
  'gov.au', 'co.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'co.kr', 'co.in', 'net.in',
  'org.in', 'com.br', 'net.br', 'org.br', 'com.cn', 'net.cn', 'org.cn', 'com.mx', 'com.ar',
  'com.tr', 'com.tw', 'com.hk', 'com.sg', 'co.za', 'co.il', 'co.id', 'com.my', 'com.ph',
  'com.pk', 'com.ua', 'com.pl', 'github.io', 'gitlab.io', 'pages.dev', 'workers.dev',
  'netlify.app', 'vercel.app', 'herokuapp.com', 'appspot.com', 'blogspot.com',
  'cloudfront.net', 'web.app', 'firebaseapp.com',
]);

const IDENTITIES = ['Chrome', 'Edge', 'Firefox', 'Safari'];

function userAgentFor(identity, chromeMajor, platform = 'win32') {
  const chrome = `Mozilla/5.0 (${osToken(platform)}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
  if (identity === 'Edge') return `${chrome} Edg/${chromeMajor}.0.0.0`;
  if (identity === 'Firefox') return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  if (identity === 'Safari') return 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  return chrome;
}

function parseUrl(url) {
  try { return new URL(url); } catch { return null; }
}

function isIp(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
}

function normalizeHost(host) {
  return String(host || '').toLowerCase().replace(/\.+$/, '');
}

function siteOf(hostname) {
  const host = normalizeHost(hostname);
  if (isIp(host)) return host;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  return parts.slice(TWO_LEVEL_SUFFIXES.has(lastTwo) ? -3 : -2).join('.');
}

// True if host equals, or is a subdomain of, any entry in the set.
function hostMatches(hostname, set) {
  let host = normalizeHost(hostname);
  while (host) {
    if (set.has(host)) return true;
    const dot = host.indexOf('.');
    if (dot === -1) return false;
    host = host.slice(dot + 1);
  }
  return false;
}

// Accepts plain domains, hosts-file lines, and simple ||domain^ filter rules.
function parseBlocklist(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const abp = line.match(/^\|\|([a-z0-9.-]+)\^(?:\$(?:third-party|3p))?$/i);
    if (abp) line = abp[1];
    else {
      const parts = line.split('#')[0].trim().split(/\s+/);
      if (parts.length > 1 && /^(0\.0\.0\.0|127\.0\.0\.1|::1?)$/.test(parts[0])) line = parts[1];
      else if (parts.length === 1) line = parts[0];
      else continue;
    }
    line = normalizeHost(line);
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(line) && line !== '0.0.0.0' && line !== '127.0.0.1') {
      out.push(line);
    }
  }
  return out;
}

function stripTrackingParams(url, params = TRACKING_PARAMS) {
  const u = parseUrl(url);
  if (!u || !u.search) return url;
  const exact = new Set(params.filter((p) => !p.endsWith('*')));
  const prefixes = params.filter((p) => p.endsWith('*')).map((p) => p.slice(0, -1));
  // Filter the raw query string so untouched parameters keep their exact encoding.
  const pieces = u.search.slice(1).split('&');
  const kept = pieces.filter((piece) => {
    const rawName = piece.split('=')[0];
    let name = rawName;
    try { name = decodeURIComponent(rawName); } catch { /* keep the raw name */ }
    name = name.toLowerCase();
    return !exact.has(name) && !prefixes.some((p) => name.startsWith(p));
  });
  if (kept.length === pieces.length) return url;
  u.search = kept.join('&');
  return u.toString();
}

function isOnion(hostname) {
  return normalizeHost(hostname).endsWith('.onion');
}

function isLocalHost(hostname) {
  const h = normalizeHost(hostname);
  return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' ||
    /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');
}

function isThirdParty(requestUrl, topUrl) {
  const a = parseUrl(requestUrl);
  const b = parseUrl(topUrl);
  if (!a || !b || !/^(https?|wss?):$/.test(b.protocol)) return false;
  return siteOf(a.hostname) !== siteOf(b.hostname);
}

// Per-site rules: the most specific matching domain wins.
function siteRule(hostname, rules) {
  let host = normalizeHost(hostname);
  while (host) {
    if (rules && Object.prototype.hasOwnProperty.call(rules, host)) return rules[host];
    const dot = host.indexOf('.');
    if (dot === -1) break;
    host = host.slice(dot + 1);
  }
  return {};
}

/**
 * Decide what to do with an outgoing request.
 * Returns { cancel: reason } | { redirectURL } | {}.
 */
function decideRequest({ url, resourceType, topUrl }, ctx) {
  const u = parseUrl(url);
  if (!u) return { cancel: 'invalid-url' };
  if (!/^(https?|wss?):$/.test(u.protocol)) return {};

  const isMain = resourceType === 'mainFrame';
  if (ctx.protectedMode && !ctx.ready) return { cancel: 'not-connected' };
  if (!ctx.torMode && isOnion(u.hostname)) return { cancel: 'onion-without-tor' };
  // Stops web pages from probing services on this machine or the local network.
  if (!isMain && isLocalHost(u.hostname)) {
    const top = parseUrl(topUrl);
    if (!top || !isLocalHost(top.hostname)) return { cancel: 'local-network' };
  }
  if (ctx.protectedMode && isLocalHost(u.hostname)) return { cancel: 'local-network' };

  const topHost = parseUrl(isMain ? url : topUrl)?.hostname || '';
  const rule = siteRule(topHost, ctx.siteRules);

  if (ctx.blockGoogle && rule.blockGoogle !== false && blocksGoogle({ url, resourceType, topUrl })) {
    return { cancel: 'tracker' };
  }

  if (!isMain && !hostMatches(u.hostname, ctx.allowSet) && isThirdParty(url, topUrl)) {
    if (ctx.blockAds && rule.blockAds !== false && hostMatches(u.hostname, ctx.adSet)) {
      return { cancel: 'ad' };
    }
    if (ctx.blockTrackers && rule.blockTrackers !== false && hostMatches(u.hostname, ctx.trackerSet)) {
      return { cancel: 'tracker' };
    }
  }

  let next = url;
  if (isMain && ctx.stripParams) next = stripTrackingParams(next, ctx.trackingParams);

  if (ctx.httpsOnly) {
    const n = parseUrl(next);
    if ((n.protocol === 'http:' || n.protocol === 'ws:') && !isOnion(n.hostname) &&
        !isLocalHost(n.hostname) && !ctx.httpAllowed.has(n.hostname)) {
      n.protocol = n.protocol === 'http:' ? 'https:' : 'wss:';
      next = n.toString();
    }
  }

  return next === url ? {} : { redirectURL: next };
}

function getHeaderKey(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).find((k) => k.toLowerCase() === lower);
}

function deleteHeader(headers, name) {
  let key;
  while ((key = getHeaderKey(headers, name))) delete headers[key];
}

function rewriteRequestHeaders(headers, { url, topUrl, resourceType }, ctx) {
  const out = { ...headers };
  const third = resourceType !== 'mainFrame' && isThirdParty(url, topUrl);
  const host = parseUrl(resourceType === 'mainFrame' ? url : topUrl)?.hostname || '';
  const rule = siteRule(host, ctx.siteRules);

  if (third && ctx.blockThirdPartyCookies && rule.allowThirdPartyCookies !== true) {
    deleteHeader(out, 'cookie');
  }

  const refKey = getHeaderKey(out, 'referer');
  if (refKey) {
    const ref = parseUrl(out[refKey]);
    if (ctx.referrerPolicy === 'none' || !ref || isOnion(ref.hostname)) delete out[refKey];
    else if (isThirdParty(url, out[refKey])) {
      if (ctx.referrerPolicy === 'same-site') delete out[refKey];
      else if (ctx.referrerPolicy === 'origin') out[refKey] = ref.origin + '/';
    }
  }

  deleteHeader(out, 'x-client-data');
  if (ctx.googleUserAgent && isGoogleHost(parseUrl(url)?.hostname)) {
    deleteHeader(out, 'user-agent');
    out['User-Agent'] = ctx.googleUserAgent;
  }
  if (ctx.hideClientHints) {
    for (const name of Object.keys(out)) if (/^sec-ch-ua/i.test(name)) delete out[name];
  }
  if (ctx.sendGpc) {
    out['Sec-GPC'] = '1';
    out.DNT = '1';
  }
  if (ctx.acceptLanguage) {
    deleteHeader(out, 'accept-language');
    out['Accept-Language'] = ctx.acceptLanguage;
  }
  return out;
}

function rewriteResponseHeaders(headers, { url, topUrl, resourceType }, ctx) {
  const out = { ...headers };
  const isMain = resourceType === 'mainFrame';
  const third = !isMain && isThirdParty(url, topUrl);
  const host = parseUrl(isMain ? url : topUrl)?.hostname || '';
  const rule = siteRule(host, ctx.siteRules);

  if (third && ctx.blockThirdPartyCookies && rule.allowThirdPartyCookies !== true) {
    deleteHeader(out, 'set-cookie');
  }

  if (isMain || resourceType === 'subFrame') {
    deleteHeader(out, 'x-dns-prefetch-control');
    out['X-DNS-Prefetch-Control'] = ['off'];
    const jsBlocked = rule.javascript === false ||
      (ctx.javascript === false && rule.javascript !== true);
    if (jsBlocked) {
      // An extra CSP header can only tighten the site's own policy.
      const key = getHeaderKey(out, 'content-security-policy') || 'Content-Security-Policy';
      out[key] = [...(out[key] || []), "script-src 'none'; worker-src 'none'"];
    }
  }
  return out;
}

module.exports = {
  isGoogleHost,
  AD_DOMAINS, TRACKER_DOMAINS, COSMETIC_CSS, TRACKING_PARAMS, IDENTITIES, userAgentFor, siteOf, hostMatches, parseBlocklist, stripTrackingParams,
  isOnion, isLocalHost, isThirdParty, siteRule, decideRequest, rewriteRequestHeaders,
  rewriteResponseHeaders,
};

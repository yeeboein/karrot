'use strict';
/* global karrotPage */
const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const failed = query.get('url') || '';
const reason = query.get('reason') || 'Unknown error';

const REASONS = {
  'not-connected': 'The VPN or Tor connection is not ready, so Karrot blocked this request. It retries once connected.',
  'onion-without-tor': '.onion addresses only work in Tor mode. Open the control centre to switch.',
  'local-network': 'Local network addresses are blocked here.',
};

$('reason').textContent = REASONS[reason] || reason;
$('url').textContent = failed;
// HTTPS-only mode may have upgraded this address; offer the plain version for connection errors.
const offerHttp = failed.startsWith('https:') && !Object.hasOwn(REASONS, reason) && !/CERT/.test(reason);
$('http').hidden = !offerHttp;
$('warning').hidden = !offerHttp;
$('retry').addEventListener('click', () => karrotPage.retry());
$('http').addEventListener('click', () => karrotPage.allowHttp());

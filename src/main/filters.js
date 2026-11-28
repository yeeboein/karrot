'use strict';
// Downloads filter lists on request and keeps their domain rules on disk.
const fs = require('fs');
const path = require('path');
const { parseBlocklist } = require('./privacy');

const MAX_BYTES = 20 * 1024 * 1024;

class FilterLists {
  constructor(file) {
    this.file = file;
    this.ads = [];
    this.trackers = [];
    this.updated = null;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      const strings = (list) => list.filter((d) => typeof d === 'string');
      this.ads = strings(saved.ads);
      this.trackers = strings(saved.trackers);
      this.updated = saved.updated;
    } catch { /* no lists downloaded yet */ }
  }

  // `fetcher` is the browsing session's fetch, so downloads use the active VPN or Tor.
  async update(urls, fetcher) {
    const ads = new Set();
    const trackers = new Set();
    const failed = [];
    for (const url of urls) {
      try {
        if (!/^https:\/\//i.test(url)) throw new Error('only https lists are allowed');
        const res = await fetcher(url, { credentials: 'omit', signal: AbortSignal.timeout(60000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.text();
        if (body.length > MAX_BYTES) throw new Error('list is too large');
        // Lists named for privacy or tracking count as tracker rules.
        const target = /privacy|track/i.test(new URL(url).pathname) ? trackers : ads;
        for (const domain of parseBlocklist(body)) target.add(domain);
      } catch (err) {
        failed.push(`${url}: ${err.message}`);
      }
    }
    // Keep the previous rules if any download failed.
    if (!failed.length || !this.count) {
      this.ads = [...ads];
      this.trackers = [...trackers];
      this.updated = new Date().toISOString();
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ updated: this.updated, ads: this.ads, trackers: this.trackers }));
    }
    return { count: this.count, updated: this.updated, failed };
  }

  get count() {
    return this.ads.length + this.trackers.length;
  }

  info() {
    return { count: this.count, updated: this.updated, failed: [] };
  }
}

module.exports = { FilterLists };

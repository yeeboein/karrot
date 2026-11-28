'use strict';
// Memory saver: which tabs may be put to sleep. A sleeping tab gives its memory back
// and loads again when you open it.
const { siteRule } = require('./privacy');

// Runs in a page: true if reloading it could lose something.
const WOULD_LOSE_WORK = `(() => {
  const typed = [...document.querySelectorAll('input, textarea')].some((f) =>
    !['hidden', 'submit', 'button', 'checkbox', 'radio', 'search'].includes(f.type) && f.value !== f.defaultValue && f.value.length > 0);
  const editing = document.activeElement?.isContentEditable && document.activeElement.textContent.trim().length > 0;
  const playing = [...document.querySelectorAll('video, audio')].some((m) => !m.paused && !m.ended);
  return typed || !!editing || playing || !!document.pictureInPictureElement;
})()`;

// The checks that need no look inside the page.
function maySleep(tab, { activeId, now, afterMs, keep, forced = false }) {
  if (tab.id === activeId || tab.lazy || tab.loading || tab.errorUrl) return false;
  if (!/^https?:/i.test(tab.url || '')) return false;
  if (!forced && now - tab.lastActive < afterMs) return false;
  let host = '';
  try { host = new URL(tab.url).hostname; } catch { return false; }
  return Object.keys(siteRule(host, Object.fromEntries(keep.map((k) => [k.toLowerCase(), { keep: true }])))).length === 0;
}

module.exports = { maySleep, WOULD_LOSE_WORK };

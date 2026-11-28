'use strict';
/* global karrotPage */
// Bookmarks, import and extensions. Titles and names come from outside, so they are only ever text.
const $ = (id) => document.getElementById(id);
const SHOWN = 400;
let data = null;
let timer;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

function button(label, onClick) {
  const node = el('button', { type: 'button', textContent: label });
  node.addEventListener('click', async () => {
    node.disabled = true;
    try { await onClick(node); } catch (err) { say(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); }
    node.disabled = false;
  });
  return node;
}

function say(text, bad = false) {
  const box = $('message');
  box.textContent = text;
  box.className = bad ? 'bad' : '';
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { box.hidden = true; }, bad ? 7000 : 2500);
}

const row = (title, detail, ...actions) => el('div', { className: 'entry' },
  el('div', { className: 'entry-text' }, el('b', { textContent: title, title }), el('span', { textContent: detail, title: detail })),
  ...actions);

function drawBookmarks() {
  const query = $('search').value.trim().toLowerCase();
  const matches = data.bookmarks.filter((b) => !query || `${b.title} ${b.url} ${b.folder}`.toLowerCase().includes(query));
  $('count').textContent = !data.bookmarks.length ? 'No bookmarks yet. Press Ctrl+B on a page, or import some above.'
    : `${matches.length.toLocaleString()} of ${data.bookmarks.length.toLocaleString()}${matches.length > SHOWN ? `, showing the first ${SHOWN}. Search to narrow down.` : ''}`;
  $('list').replaceChildren(...matches.slice(0, SHOWN).map((b) => row(b.title, [b.folder, b.url].filter(Boolean).join('  ·  '),
    button('Open', () => karrotPage.open(b.url)),
    button('Add to home', async () => say(await karrotPage.addToHome(b.url) ? 'Added to your home screen' : 'It is already on your home screen')),
    button('Delete', async () => { data = await karrotPage.remove(b.url); render(); }))));
  $('clear').hidden = !data.bookmarks.length;
}

async function showExtensions(profile) {
  const list = await karrotPage.browserExtensions(profile.id);
  const box = $('found');
  box.replaceChildren(el('h3', { textContent: `Extensions in ${profile.browser} (${profile.profile})` }),
    el('p', { className: 'muted', textContent: list.length ? 'Adding one downloads it fresh from the Chrome Web Store. Its settings are not copied.' : 'No extensions were found.' }),
    ...list.map((x) => {
      const add = button(x.installed ? 'Added' : x.supported ? 'Add' : 'Too old', async () => {
        const result = await karrotPage.install(profile.id, x.id);
        if (!result.done) return;
        data = result.data;
        x.installed = true;
        render();
        await showExtensions(profile);
        say(`${x.name} added`);
      });
      const unavailable = x.installed || !x.supported;
      if (unavailable) add.addEventListener('click', (e) => e.stopImmediatePropagation(), true);
      add.className = unavailable ? 'done' : '';
      return row(x.name, x.supported ? x.id : 'Uses an old extension format that cannot be installed', add);
    }));
  box.hidden = false;
}

function drawProfiles() {
  $('profiles').replaceChildren(...(data.profiles.length ? data.profiles.map((p) => row(p.browser, p.profile,
    p.bookmarks && button('Import bookmarks', async () => {
      const result = await karrotPage.importBrowser(p.id);
      data = result.data;
      render();
      say(`${result.added.toLocaleString()} new bookmarks imported`);
    }),
    p.extensions && data.extensions && button('Show extensions', () => showExtensions(p))))
    : [el('p', { className: 'muted', textContent: 'No Chrome, Edge, Brave, Vivaldi or Opera profile was found. You can still import a bookmarks file.' })]));
}

function drawExtensions() {
  $('extensions-off').hidden = !!data.extensions;
  $('extensions-off').textContent = data.extensionsOff;
  $('extensions-on').hidden = !data.extensions;
  if (!data.extensions) return;
  $('installed').replaceChildren(...(data.extensions.length ? data.extensions.map((x) => row(x.name,
    [`Version ${x.version}`, x.description].filter(Boolean).join('  ·  '),
    x.hasOptions && button('Options', () => karrotPage.options(x.id)),
    button('Remove', async () => { data = await karrotPage.uninstall(x.id); render(); })))
    : [el('p', { className: 'muted', textContent: 'No extensions installed.' })]));
}

function applyTheme() {
  const root = document.documentElement.style;
  const { theme, ui } = data;
  document.body.dataset.style = theme.style;
  root.setProperty('--app-bg', theme.background || theme.bg);
  $('theme-css').textContent = theme.css;
  for (const name of ['bg', 'surface', 'tab', 'text', 'muted', 'accent', 'border']) root.setProperty(`--${name}`, theme[name]);
  root.setProperty('--font', ui.font);
  root.setProperty('--radius', `${ui.radius}px`);
}

function render() {
  applyTheme();
  drawProfiles();
  drawBookmarks();
  drawExtensions();
}

async function load() {
  data = await karrotPage.read();
  render();
}

$('search').addEventListener('input', drawBookmarks);
for (const [id, run] of [
  ['clear', async () => { data = await karrotPage.clear(); render(); }],
  ['import-file', async () => {
    const result = await karrotPage.importFile();
    if (!result) return;
    data = result.data;
    render();
    say(`${result.added.toLocaleString()} new bookmarks imported`);
  }],
  ['store', () => karrotPage.store()],
]) {
  // Reuse the same busy and error handling as the other buttons.
  const old = $(id);
  const next = button(old.textContent, run);
  next.id = id;
  old.replaceWith(next);
}
karrotPage.onChanged(load);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load().then(() => { if (location.hash) $(location.hash.slice(1))?.scrollIntoView(); });

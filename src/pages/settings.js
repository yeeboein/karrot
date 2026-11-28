'use strict';
/* global karrotPage */
const $ = (id) => document.getElementById(id);
const controls = new Map();
let values = {};
let themes = {};
let timer;

const get = (dotted) => dotted.split('.').reduce((o, k) => o?.[k], values);

function say(text, bad = false) {
  const box = $('message');
  box.textContent = text;
  box.className = bad ? 'bad' : '';
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { box.hidden = true; }, bad ? 6000 : 1500);
}

function showFilters(info) {
  $('filter-info').textContent = info.updated
    ? `${info.count.toLocaleString()} list rules, updated ${new Date(info.updated).toLocaleDateString()}`
    : 'Using the built-in rules. No lists downloaded yet.';
}

function applyTheme() {
  const root = document.documentElement.style;
  document.body.dataset.style = values.theme.style;
  root.setProperty('--app-bg', values.theme.background || values.theme.bg);
  $('theme-css').textContent = values.theme.css;
  for (const name of ['bg', 'surface', 'tab', 'text', 'muted', 'accent', 'border']) root.setProperty(`--${name}`, values.theme[name]);
  root.setProperty('--font', values.ui.font);
  root.setProperty('--radius', `${values.ui.radius}px`);
}

function show(field, input) {
  const value = get(field.key);
  if (field.type === 'bool') input.checked = value;
  else if (field.type === 'lines') input.value = value.join('\n');
  else if (field.type === 'json') input.value = JSON.stringify(value, null, 2);
  else input.value = value;
}

function refresh(next) {
  values = next;
  applyTheme();
  for (const { field, input } of controls.values()) {
    if (document.activeElement !== input) show(field, input);
  }
  drawThemes();
  markLogo();
}

function markLogo() {
  for (const node of document.querySelectorAll('.logo-choice')) {
    const on = Number(node.dataset.id) === values.ui.logo;
    node.classList.toggle('on', on);
    node.setAttribute('aria-pressed', String(on));
  }
}

function logoPicker(logos) {
  const section = document.createElement('section');
  section.id = 'section-logo';
  section.innerHTML = '<h2>Logo</h2><p class="muted">200 to choose from. #16 is the default. Your choice changes the window, taskbar and in-app icon. ' +
    'The desktop shortcut and Karrot.exe keep the default.</p>' +
    '<div class="theme-tools"><input id="logo-search" placeholder="Search by name or number, e.g. karrot, ring, 16">' +
    '<button id="logo-default">Use default (#16)</button></div><div id="logo-gallery"></div>';
  const choose = async (id) => {
    try { refresh(await karrotPage.set('ui.logo', id)); say(`Logo #${id} selected`); $('brand-logo').src = `logo.svg?${id}`; }
    catch (err) { say(err.message, true); }
  };
  const buttons = logos.map((logo) => {
    const node = document.createElement('button');
    node.className = 'logo-choice';
    node.dataset.id = logo.id;
    node.dataset.search = `${logo.id} ${logo.name}`.toLowerCase();
    node.title = `#${logo.id} ${logo.name}`;
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.alt = node.title;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(logo.svg)}`;
    const label = document.createElement('span');
    label.textContent = logo.id;
    node.append(image, label);
    node.addEventListener('click', () => choose(logo.id));
    return node;
  });
  section.querySelector('#logo-gallery').append(...buttons);
  section.querySelector('#logo-default').addEventListener('click', () => choose(16));
  section.querySelector('#logo-search').addEventListener('input', (e) => {
    const query = e.target.value.trim().toLowerCase();
    const number = /^\d+$/.test(query);
    for (const node of buttons) node.hidden = number ? node.dataset.id !== query : !node.dataset.search.includes(query);
  });
  return section;
}

function drawThemes() {
  const gallery = $('theme-gallery');
  if (!gallery) return;
  gallery.replaceChildren(...Object.entries(themes).map(([name, colors]) => {
    const card = document.createElement('div');
    card.className = `theme-card${values.theme.preset === name ? ' on' : ''}`;
    const apply = document.createElement('button');
    apply.className = 'theme-apply';
    const preview = document.createElement('span');
    preview.className = 'theme-preview';
    preview.style.background = colors.background || colors.bg;
    for (const key of ['surface', 'tab', 'accent', 'text']) {
      const dot = document.createElement('i');
      dot.style.background = colors[key];
      preview.append(dot);
    }
    const label = document.createElement('span');
    label.textContent = name;
    apply.append(preview, label);
    apply.addEventListener('click', () => themeAction(() => karrotPage.applyTheme(name), `Theme: ${name}`));
    card.append(apply);
    if (colors.saved) {
      const remove = document.createElement('button');
      remove.className = 'theme-remove';
      remove.textContent = '✕';
      remove.title = `Delete ${name}`;
      remove.addEventListener('click', () => themeAction(() => karrotPage.deleteTheme(name), 'Done'));
      card.append(remove);
    }
    return card;
  }));
}

async function themeAction(run, message) {
  try {
    const result = await run();
    themes = result.themes;
    refresh(result.values);
    say(message);
  } catch (err) {
    say(err.message, true);
  }
}

function themeStudio() {
  const section = document.createElement('section');
  section.id = 'section-themes';
  section.innerHTML = '<h2>Theme studio</h2><p class="muted">Pick a theme, or change the style, colours, background, fonts and CSS below, then save the result as your own.</p>' +
    '<div id="theme-gallery"></div><div class="theme-tools"><input id="theme-name" maxlength="40" placeholder="Name your theme">' +
    '<button id="theme-save">Save current look</button><button id="theme-export">Export theme</button><button id="theme-import">Import theme</button></div>';
  return section;
}

function wireThemeStudio() {
  $('theme-save').addEventListener('click', () => themeAction(() => karrotPage.saveTheme($('theme-name').value), 'Theme saved'));
  $('theme-import').addEventListener('click', () => themeAction(() => karrotPage.importTheme(), 'Done'));
  $('theme-export').addEventListener('click', async () => {
    try { if (await karrotPage.exportTheme($('theme-name').value)) say('Theme exported'); } catch (err) { say(err.message, true); }
  });
}

async function save(field, input) {
  try {
    let value;
    if (field.type === 'bool') value = input.checked;
    else if (field.type === 'number') value = Number(input.value);
    else if (field.type === 'lines') value = input.value.split('\n');
    else if (field.type === 'json') value = JSON.parse(input.value);
    else value = input.value;
    refresh(await karrotPage.set(field.key, value));
    say('Saved');
  } catch (err) {
    say(`${field.label}: not saved. ${err.message}`, true);
  }
}

function control(field) {
  let input;
  if (field.type === 'select') {
    input = document.createElement('select');
    input.append(...field.options.map((o) => new Option(o, o)));
  } else if (['lines', 'code', 'json'].includes(field.type)) {
    input = document.createElement('textarea');
    input.spellcheck = false;
  } else {
    input = document.createElement('input');
    input.type = { bool: 'checkbox', number: 'number', color: 'color' }[field.type] || 'text';
    if (field.type === 'number') { input.min = field.min; input.max = field.max; }
  }
  if (field.type === 'key') {
    input.readOnly = true;
    input.title = 'Click, then press the new shortcut. Backspace clears it.';
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.ctrlKey) return;
      e.preventDefault();
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const name = e.key.replace(/^Arrow/, '').replace(/^ $/, 'Space');
      input.value = e.key === 'Backspace' && !e.ctrlKey ? '' : [
        e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift',
        name.length === 1 ? name.toUpperCase() : name,
      ].filter(Boolean).join('+');
      save(field, input);
    });
  } else {
    input.addEventListener('change', () => save(field, input));
  }
  input.setAttribute('aria-label', field.label);
  return input;
}

async function build() {
  const data = await karrotPage.read();
  values = data.values;
  themes = data.themes;
  showFilters(data.filters);
  const sections = data.schema.map((section, i) => {
    const el = document.createElement('section');
    el.id = `section-${i}`;
    const heading = document.createElement('h2');
    heading.textContent = section.title;
    el.append(heading);
    for (const field of section.fields) {
      const row = document.createElement('div');
      row.className = `row${['lines', 'code', 'json'].includes(field.type) ? ' wide' : ''}`;
      const label = document.createElement('div');
      const name = document.createElement('div');
      name.textContent = field.label;
      label.append(name);
      if (field.help) {
        const help = document.createElement('div');
        help.className = 'muted';
        help.textContent = field.help;
        label.append(help);
      }
      const input = control(field);
      controls.set(field.key, { field, input });
      row.append(label, input);
      row.dataset.search = `${section.title} ${field.label} ${field.help || ''} ${field.key}`.toLowerCase();
      el.append(row);
    }
    const link = document.createElement('a');
    link.href = `#section-${i}`;
    link.textContent = section.title;
    $('nav').append(link);
    return el;
  });
  $('form').replaceChildren(logoPicker(await karrotPage.logos()), themeStudio(), ...sections);
  const logoLink = document.createElement('a');
  logoLink.href = '#section-logo';
  logoLink.textContent = 'Logo';
  const studioLink = document.createElement('a');
  studioLink.href = '#section-themes';
  studioLink.textContent = 'Theme studio';
  $('nav').prepend(logoLink, studioLink);
  markLogo();
  wireThemeStudio();
  refresh(values);
}

$('filter').addEventListener('input', () => {
  const query = $('filter').value.toLowerCase();
  for (const section of $('form').children) {
    if (section.id === 'section-logo') { section.hidden = !!query && !'logo icon'.includes(query); continue; }
    if (section.id === 'section-themes') { section.hidden = !!query && !'theme studio style'.includes(query); continue; }
    let any = false;
    for (const row of section.querySelectorAll('.row')) {
      row.hidden = !row.dataset.search.includes(query);
      any = any || !row.hidden;
    }
    section.hidden = !any;
  }
});
$('export').addEventListener('click', async () => { if (await karrotPage.exportFile()) say('Exported'); });
$('import').addEventListener('click', async () => {
  try { refresh(await karrotPage.importFile()); } catch (err) { say(`Import failed. ${err.message}`, true); }
});
$('reset').addEventListener('click', async () => refresh(await karrotPage.reset()));
$('filters').addEventListener('click', async () => {
  $('filters').disabled = true;
  say('Downloading filter lists…');
  try {
    const result = await karrotPage.updateFilters();
    showFilters(result);
    if (result.failed.length) say(`Some lists failed. ${result.failed.join(' ')}`, true);
    else say('Filter lists updated');
  } catch (err) {
    say(`Update failed. ${err.message}`, true);
  }
  $('filters').disabled = false;
});
$('scripts').addEventListener('click', () => karrotPage.openScripts());
karrotPage.onChanged(async () => {
  const data = await karrotPage.read();
  themes = data.themes;
  refresh(data.values);
});
build();

'use strict';
/* global karrot, icon */
// Page titles are untrusted: only ever insert them as text.

const $ = (id) => document.getElementById(id);
let state = null;
let toolbarKey = '';
let buttons = {};
let dragged = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function button(className, title, onClick, ...children) {
  const node = el('button', { className, title, type: 'button' }, ...children);
  node.addEventListener('click', onClick);
  return node;
}

function favicon(tab) {
  if (tab.loading) return el('span', { className: 'spinner' });
  if (tab.favicon) return el('img', { className: 'favicon', src: tab.favicon, alt: '', draggable: false });
  if (tab.internal) return el('img', { className: 'favicon', src: state.logo, alt: '', draggable: false });
  const globe = icon('globe');
  globe.classList.add('favicon');
  return globe;
}

// ---- Address bar ----
const address = el('input', { id: 'address', placeholder: 'Search or enter address', spellcheck: false });
const lockSlot = el('span', { id: 'lock' });
const omnibox = el('div', { id: 'omnibox' }, icon('search'), address);
address.addEventListener('focus', () => address.select());
address.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') karrot.navigate(address.value);
  if (e.key === 'Escape') { address.value = displayUrl(); address.select(); }
});

function displayUrl() {
  const url = state?.current?.url || '';
  return url.startsWith('karrot://newtab') ? '' : url;
}

// ---- Toolbar ----
const ITEMS = {
  back: ['back', 'Back', 'back'], forward: ['forward', 'Forward', 'forward'], reload: ['reload', 'Reload', 'reload'],
  home: ['home', 'Home', 'home'], shield: ['shield', 'Shields', 'panel'], pin: ['plus', 'Add to home screen', 'pin'],
  connection: ['globe', 'Privacy Menu', 'panel'], identity: ['identity', 'New identity', 'identity'],
  clear: ['clear', 'Clear browsing data', 'clearData'], newtab: ['plus', 'New tab', 'newTab'],
  panel: ['panel', 'Control centre', 'panel'], settings: ['settings', 'Settings', 'settings'],
};

function buildToolbar(items) {
  buttons = {};
  const nodes = [];
  const wanted = items.includes('address') ? items : [...items, 'address'];
  for (const name of new Set(wanted)) {
    if (name === 'address') { nodes.push(omnibox); continue; }
    if (!Object.hasOwn(ITEMS, name)) continue;
    const [glyph, title, action] = ITEMS[name];
    const node = button('icon-button', title, () => (action === 'panel' ? togglePanel() : karrot.action(action)), icon(glyph));
    node.id = `btn-${name}`;
    buttons[name] = node;
    nodes.push(node);
  }
  // Extension buttons sit before the control centre and settings.
  const after = nodes.findIndex((n) => n.id === 'btn-panel' || n.id === 'btn-settings');
  nodes.splice(after === -1 ? nodes.length : after, 0, extensionBar);
  $('toolbar').replaceChildren(...nodes);
}

const extensionBar = el('div', { id: 'extensions' });
let extensionKey = '';
function renderExtensions() {
  const list = state.extensions || [];
  const key = JSON.stringify(list);
  if (key === extensionKey) return;
  extensionKey = key;
  extensionBar.replaceChildren(...list.map((item) => {
    const node = button('icon-button extension', item.title, () => press(false),
      item.icon ? el('img', { src: item.icon, alt: item.title, draggable: false }) : icon('puzzle'),
      item.badge && el('span', { className: 'extension-badge', textContent: item.badge }));
    if (item.badge && item.color) node.querySelector('.extension-badge').style.background = item.color;
    const press = (menu) => {
      const r = node.getBoundingClientRect();
      karrot.action('extension', { id: item.id, menu, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });
    };
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); press(true); });
    return node;
  }));
}

// ---- Window buttons ----
let maximizedIcon = null;
function renderWindowBar() {
  $('incognito-badge').hidden = !state.incognito;
  // A Mac draws its own window buttons at the top left.
  document.body.classList.toggle('mac', state.platform === 'darwin');
  document.body.classList.toggle('incognito', !!state.incognito);
  if (state.maximized === maximizedIcon) return;
  maximizedIcon = state.maximized;
  $('win-max').replaceChildren(icon(state.maximized ? 'restore' : 'maximize'));
  $('win-max').title = state.maximized ? 'Restore' : 'Maximise';
}
for (const [id, glyph] of [['win-menu', 'down'], ['win-min', 'minimize'], ['win-max', 'maximize'], ['win-close', 'close']]) {
  $(id).append(icon(glyph));
}
$('win-menu').addEventListener('click', () => {
  const r = $('win-menu').getBoundingClientRect();
  karrot.action('menu', { x: r.x, y: r.bottom + 2 });
});
for (const [id, action] of [['win-min', 'winMinimize'], ['win-max', 'winMaximize'], ['win-close', 'winClose']]) {
  $(id).addEventListener('click', () => karrot.action(action));
}

function applySettings(s) {
  const root = document.documentElement.style;
  for (const name of ['bg', 'surface', 'tab', 'text', 'muted', 'accent', 'border']) root.setProperty(`--${name}`, s.theme[name]);
  root.setProperty('--font', s.ui.font);
  root.setProperty('--font-size', `${s.ui.fontSize}px`);
  root.setProperty('--radius', `${s.ui.radius}px`);
  root.setProperty('--space', `${s.ui.spacing}px`);
  root.setProperty('--button', `${s.ui.buttonSize}px`);
  root.setProperty('--side-width', `${s.layout.verticalTabWidth}px`);
  root.setProperty('--tab-max', `${s.layout.tabMaxWidth}px`);
  root.setProperty('--margin', `${s.layout.contentMargin}px`);
  document.body.dataset.tabs = s.layout.tabPosition;
  document.body.dataset.style = s.theme.style;
  root.setProperty('--app-bg', s.theme.background || s.theme.bg);
  if ($('theme-css').textContent !== s.theme.css) $('theme-css').textContent = s.theme.css;
  document.body.dataset.toolbar = s.layout.toolbarPosition;
  document.body.classList.toggle('no-animations', !s.ui.animations);
  if ($('custom-css').textContent !== s.ui.customCss) $('custom-css').textContent = s.ui.customCss;
  const key = s.layout.toolbar.join(',');
  if (key !== toolbarKey) { toolbarKey = key; buildToolbar(s.layout.toolbar); }
}

function renderTabs() {
  const nodes = state.tabs.map((tab) => {
    const node = el('div', {
      className: `tab${tab.id === state.active ? ' active' : ''}${tab.pinned ? ' pinned' : ''}${tab.asleep ? ' asleep' : ''}`,
      title: tab.asleep ? `${tab.title} (asleep: click to reload)` : tab.title, draggable: true,
    }, favicon(tab), el('span', { className: 'tab-title', textContent: tab.title }),
    button('tab-close', 'Close tab', (e) => { e.stopPropagation(); karrot.action('closeTab', tab.id); }, icon('close')));
    // mousedown, because the tab list can be rebuilt between press and release.
    node.addEventListener('mousedown', (e) => {
      if (e.button === 0 && !e.target.closest('button') && tab.id !== state.active) karrot.action('selectTab', tab.id);
    });
    node.addEventListener('auxclick', (e) => { if (e.button === 1) karrot.action('closeTab', tab.id); });
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); karrot.action('tabMenu', tab.id); });
    node.addEventListener('dragstart', () => { dragged = tab.id; });
    node.addEventListener('dragover', (e) => e.preventDefault());
    node.addEventListener('drop', (e) => { e.preventDefault(); karrot.moveTab(dragged, tab.id); });
    return node;
  });
  $('tabs').replaceChildren(...nodes);
}

const MODE_LABEL = { direct: 'Direct', vpn: 'VPN', tor: 'Tor' };

function connectionLabel() {
  const { mode, connection } = state;
  if (mode === 'direct') return 'Privacy Menu';
  if (connection.state === 'ready') return `${MODE_LABEL[mode]} on`;
  if (connection.state === 'error') return `${MODE_LABEL[mode]} error`;
  return mode === 'tor' ? `Tor ${connection.progress || 0}%` : 'VPN…';
}

function renderToolbar() {
  const current = state.current;
  if (document.activeElement !== address || address.dataset.tab !== String(state.active)) {
    address.value = displayUrl();
    address.dataset.tab = String(state.active);
  }
  const url = current?.url || '';
  const kind = url.startsWith('https:') ? 'lock' : url.startsWith('http:') ? 'warning' : 'search';
  omnibox.classList.toggle('insecure', kind === 'warning');
  omnibox.firstChild.replaceWith(icon(kind));

  if (buttons.back) buttons.back.disabled = !current?.canBack;
  if (buttons.forward) buttons.forward.disabled = !current?.canForward;
  if (buttons.reload) buttons.reload.replaceChildren(icon(current?.loading ? 'close' : 'reload'));
  if (buttons.shield) {
    const off = current?.rule.blockAds === false && current?.rule.blockTrackers === false;
    buttons.shield.classList.toggle('off', off || (!state.settings.privacy.blockAds && !state.settings.privacy.blockTrackers));
    buttons.shield.replaceChildren(icon('shield'),
      ...(current?.blocked ? [el('span', { className: 'badge', textContent: current.blocked > 999 ? '999+' : current.blocked })] : []));
  }
  if (buttons.pin) {
    buttons.pin.classList.toggle('on', !!current?.onHome);
    buttons.pin.disabled = !current?.host;
    buttons.pin.title = current?.onHome ? 'Remove from home screen' : 'Add to home screen';
    buttons.pin.replaceChildren(icon(current?.onHome ? 'check' : 'plus'));
  }
  if (buttons.connection) {
    buttons.connection.className = state.connection.state;
    buttons.connection.title = `Privacy Menu: ${state.connection.message}`;
    buttons.connection.replaceChildren(el('span', { className: 'dot' }), connectionLabel());
  }
}

// ---- Control centre ----
function toggleRow(label, on, onClick, disabled = false) {
  const control = button(`switch${on ? ' on' : ''}`, label, onClick);
  control.disabled = disabled;
  control.setAttribute('role', 'switch');
  control.setAttribute('aria-checked', String(on));
  return el('div', { className: 'switch-row' }, el('span', { textContent: label }), control);
}

const card = (title, ...children) => el('section', { className: 'card' }, el('h3', { textContent: title }), ...children);
const stat = (value, label) => el('div', { className: 'stat' }, el('b', { textContent: value }), label);
const wide = (label, onClick) => button('wide-button', label, onClick, label);

function renderPanel() {
  const panel = $('panel');
  if (panel.hidden || !state) return;
  // Do not rebuild while a dropdown is being used.
  if (panel.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  const { current, settings, mode, connection } = state;
  const privacy = settings.privacy;

  const site = [];
  if (current?.host) {
    const shields = current.rule.blockAds !== false || current.rule.blockTrackers !== false;
    const scripts = current.rule.javascript ?? privacy.javascript;
    site.push(card('This site',
      el('div', { className: 'site' }, favicon({ favicon: current.favicon }), el('span', { textContent: current.host })),
      toggleRow('Shields', shields, () => karrot.action('toggleSite', 'shields')),
      toggleRow('JavaScript', scripts, () => karrot.action('toggleSite', 'javascript'))));
  }

  const modes = el('div', { className: 'segments' }, ...['direct', 'vpn', 'tor'].map((m) =>
    button(m === mode ? 'on' : '', `Use ${MODE_LABEL[m]}`, () => karrot.action('switchMode', m), MODE_LABEL[m])));
  const vpnName = { mullvad: 'Mullvad', wireguard: 'WireGuard', proxy: 'your proxy' }[settings.vpn.type];

  const engine = mode === 'tor' ? settings.search.torEngine : settings.search.engine;
  const picker = el('select', { title: 'Search engine', disabled: mode === 'tor' },
    ...Object.keys(settings.search.engines).map((name) => new Option(name, name, false, name === engine)));
  picker.addEventListener('change', () => { picker.blur(); karrot.action('setSetting', { key: 'search.engine', value: picker.value }); });

  const swatches = el('div', { className: 'swatches' }, ...Object.entries(state.themes).map(([name, t]) => {
    const swatch = button(settings.theme.preset === name ? 'on' : '', name,
      () => karrot.action('setSetting', { key: 'theme.preset', value: name }));
    swatch.style.background = `linear-gradient(135deg, ${t.surface} 50%, ${t.accent} 50%)`;
    return swatch;
  }));

  const positions = el('div', { className: 'segments' }, ...['top', 'left', 'right'].map((p) =>
    button(settings.layout.tabPosition === p ? 'on' : '', `Tabs on the ${p}`,
      () => karrot.action('setSetting', { key: 'layout.tabPosition', value: p }), p[0].toUpperCase() + p.slice(1))));

  const style = el('select', { title: 'Style' },
    ...state.styles.map((name) => new Option(`${name[0].toUpperCase()}${name.slice(1)} style`, name, false, name === settings.theme.style)));
  style.addEventListener('change', () => { style.blur(); karrot.action('setSetting', { key: 'theme.style', value: style.value }); });

  const scroll = panel.scrollTop;
  panel.replaceChildren(
    el('div', { className: 'panel-head' }, el('span', { textContent: 'Control centre' }),
      button('icon-button', 'Close', togglePanel, icon('close'))),
    ...site,
    card('Blocking',
      el('div', { className: 'stats' }, stat(current?.blocked || 0, 'on this page'), stat(state.blockedTotal, 'this session')),
      toggleRow('Ad blocker', privacy.blockAds, () => karrot.action('toggleSetting', 'privacy.blockAds')),
      toggleRow('Tracker blocker', privacy.blockTrackers, () => karrot.action('toggleSetting', 'privacy.blockTrackers')),
      toggleRow('Block Google tracking', privacy.blockGoogle, () => karrot.action('toggleSetting', 'privacy.blockGoogle')),
      toggleRow('HTTPS only', privacy.httpsOnly, () => karrot.action('toggleSetting', 'privacy.httpsOnly'))),
    card('Connection', modes,
      el('div', { className: 'note', textContent: connection.message }),
      el('div', { className: 'note', textContent: `VPN uses ${vpnName}, for Karrot only. Switching restarts the browser.` }),
      wide('VPN and Tor settings', () => karrot.action('settings'))),
    card('Search with', picker),
    card('Look', swatches, style, positions, wide('Theme studio and logos', () => karrot.action('settings'))),
    wide('New incognito window', () => karrot.action('incognito')),
    wide('New identity', () => karrot.action('identity')),
    wide('Clear browsing data', () => karrot.action('clearData')),
  );
  panel.scrollTop = scroll;
}

function togglePanel() {
  $('panel').hidden = !$('panel').hidden;
  document.body.classList.toggle('panel-open', !$('panel').hidden);
  renderPanel();
  reportBounds(); // measuring forces layout, so this does not wait for a repaint
}

let drawnLogo = '';
function updateWindowIcon() {
  if (state.logo === drawnLogo) return;
  drawnLogo = state.logo;
  const source = state.logo;
  const image = new Image();
  image.onload = () => {
    if (source !== drawnLogo) return;
    const canvas = el('canvas', { width: 256, height: 256 });
    canvas.getContext('2d').drawImage(image, 0, 0, 256, 256);
    karrot.icon(canvas.toDataURL('image/png'));
  };
  image.src = source;
}

function render() {
  applySettings(state.settings);
  updateWindowIcon();
  renderTabs();
  renderToolbar();
  renderExtensions();
  renderWindowBar();
  renderPanel();
  const { mode, connection } = state;
  const status = $('statusbar');
  status.hidden = mode === 'direct' || connection.state === 'ready';
  status.className = connection.state;
  status.textContent = connection.state === 'error'
    ? `${MODE_LABEL[mode]}: ${connection.message} Browsing is blocked.`
    : `${MODE_LABEL[mode]}: ${connection.message}`;
  status.title = status.textContent;
}

// ---- Tell the main process where the web page belongs ----
let lastBounds = '';
function reportBounds() {
  const r = $('content').getBoundingClientRect();
  const rect = { x: r.x, y: r.y, width: r.width, height: r.height };
  const key = JSON.stringify(rect);
  if (key !== lastBounds) { lastBounds = key; karrot.bounds(rect); }
}
// Custom CSS can move #content without resizing it, so check after every render too.
new ResizeObserver(reportBounds).observe($('content'));
window.addEventListener('resize', reportBounds);

karrot.on('state', (next) => { state = next; render(); reportBounds(); });
karrot.on('focus-address', () => { address.focus(); address.select(); });
karrot.on('toggle-panel', togglePanel);
karrot.on('resizing', (amount) => {
  if (amount) document.documentElement.style.setProperty('--resize-blur', `${amount}px`);
  document.body.classList.toggle('resizing', !!amount);
});

const findInput = $('find-input');
const closeFind = () => { $('findbar').hidden = true; karrot.find(''); };
karrot.on('open-find', () => { $('findbar').hidden = false; findInput.focus(); findInput.select(); });
karrot.on('find-result', (r) => { $('find-count').textContent = `${r.active} / ${r.total}`; });
findInput.addEventListener('input', () => { $('find-count').textContent = ''; karrot.find(findInput.value, true, false); });
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') karrot.find(findInput.value, !e.shiftKey, true);
  if (e.key === 'Escape') closeFind();
});
for (const [id, glyph] of [['find-prev', 'up'], ['find-next', 'down'], ['find-close', 'close'], ['add-tab', 'plus']]) $(id).append(icon(glyph));
$('find-prev').addEventListener('click', () => karrot.find(findInput.value, false, true));
$('find-next').addEventListener('click', () => karrot.find(findInput.value, true, true));
$('find-close').addEventListener('click', closeFind);
$('add-tab').addEventListener('click', () => karrot.action('newTab'));

let toastTimer;
karrot.on('toast', (message) => {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2500);
});

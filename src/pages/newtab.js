'use strict';
/* global karrotPage, KINDS, PRESETS, CATEGORIES, GALLERY, LOOK_PRESETS, applyLook, wallpaperStyle, nearestFreeSpot, greetingText, live */
// The home screen: apps and widgets in a grid, in the dock, or placed anywhere.

const $ = (id) => document.getElementById(id);
let data = null;
let editing = false;
let sheet = null; // which side panel is open
let sheetId = null;
let drag = null; // { kind: 'item', id, dx, dy } or { kind: 'new', preset }
const tickers = []; // functions that refresh live widgets every second
const getData = () => data;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function button(label, onClick, className = '') {
  const node = el('button', { type: 'button', className, textContent: label });
  node.addEventListener('click', onClick);
  return node;
}

const SIZE_NAMES = { s: 'Small', m: 'Wide', l: 'Large' };
const TILE_COLORS = ['#ff7a1a', '#e5342a', '#e0457b', '#8e5cf7', '#3b78e7', '#0aa6a6', '#2f9e5b', '#8a6d3b', '#3a3a3c', '#1c2d5a', '#b5541c', '#35b862'];

const words = (value) => {
  const text = String(value).replace(/-/g, ' ');
  return text ? text[0].toUpperCase() + text.slice(1) : 'Same as the screen';
};
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const cleanError = (err) => err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function say(message) {
  $('message').textContent = message;
  $('message').hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => { $('message').hidden = true; }, 5000);
}

// ---- Saving. Saves run one at a time, so a slow reply cannot undo a newer change. ----
let queue = Promise.resolve();
function send(work, redraw) {
  queue = queue.then(async () => {
    const next = await work();
    if (redraw) { data = next; render(); }
  }).catch(async (err) => {
    say(`Not saved. ${cleanError(err)}`);
    data = await karrotPage.load();
    render();
  });
  return queue;
}
function save(key, value, redraw = true) {
  if (key.startsWith('home.')) data.home[key.slice(5)] = value;
  const copy = JSON.parse(JSON.stringify(value));
  return send(() => karrotPage.set(key, copy), redraw);
}
function saveMany(changes) {
  for (const [key, value] of Object.entries(changes)) if (key.startsWith('home.')) data.home[key.slice(5)] = value;
  return send(() => karrotPage.setMany(changes), true);
}

const saveBoard = (board, redraw = true) => save('home.board', board, redraw);
const saveItem = (item, redraw = false) => saveBoard(data.home.board.map((i) => (i.id === item.id ? item : i)), redraw);
const findItem = (id) => data.home.board.find((i) => i.id === id);
// Changes the latest copy of one item, so text typed into a widget is never lost.
function change(id, edit, redraw = true) {
  const found = findItem(id);
  if (!found) return null;
  const item = JSON.parse(JSON.stringify(found));
  edit(item);
  return saveItem(item, redraw);
}
const removeItem = (id) => {
  if (sheet === 'item' && sheetId === id) closeSheet();
  return saveBoard(data.home.board.filter((i) => i.id !== id));
};

// ---- Placing things anywhere ----
// An anchor such as "top-left" says which point of the item sits at its position.
const anchorShare = (anchor) => ({
  x: anchor.includes('left') ? 0 : anchor.includes('right') ? 1 : 0.5,
  y: anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 1 : 0.5,
});

// Turns a point on screen into a saved position, snapping to the centre and to neighbours.
function positionAt(clientX, clientY, anchor, ignoreId = null) {
  let x = (clientX / document.documentElement.clientWidth) * 100;
  let y = ((clientY + scrollY) / innerHeight) * 100;
  if (data.home.snap) {
    const step = data.home.snapStep;
    x = Math.round(x / step) * step;
    y = Math.round(y / step) * step;
    const others = data.home.board.filter((i) => i.pos && i.id !== ignoreId).map((i) => i.pos);
    const near = (value, targets) => targets.find((t) => Math.abs(value - t) <= 1.5);
    x = near(x, [50, ...others.map((p) => p.x)]) ?? x;
    y = near(y, [50, ...others.map((p) => p.y)]) ?? y;
  }
  return { x: Math.round(clamp(x, 0, 100) * 10) / 10, y: Math.round(clamp(y, 0, 300) * 10) / 10, anchor };
}

function showGuides(pos) {
  const on = !!pos && data.home.guides;
  const others = on ? data.home.board.filter((i) => i.pos && i.id !== drag?.id).map((i) => i.pos) : [];
  $('guide-x').hidden = !(on && (pos.x === 50 || others.some((p) => p.x === pos.x)));
  $('guide-y').hidden = !(on && (pos.y === 50 || others.some((p) => p.y === pos.y)));
  if (!on) return;
  $('guide-x').style.left = `${pos.x}%`;
  $('guide-y').style.top = `${(pos.y / 100) * innerHeight - scrollY}px`;
}

function applyPosition(node, pos) {
  const share = anchorShare(pos.anchor);
  node.style.left = `${pos.x}%`;
  node.style.top = `${pos.y}vh`;
  node.style.translate = `${-share.x * 100}% ${-share.y * 100}%`;
}

// ---- Nothing overlaps ----
// A box on the page. The dock and the buttons stay put on screen, so scrolling is not added.
function boxOf(node, fixed = false) {
  const r = node.getBoundingClientRect();
  return { left: r.left + (fixed ? 0 : scrollX), top: r.top + (fixed ? 0 : scrollY), width: r.width, height: r.height };
}

// Everything freely placed things must keep clear of.
function solidBoxes() {
  const shown = (node) => node && !node.hidden && node.getClientRects().length > 0;
  const flowing = [$('greeting'), $('incognito-note'), $('search'), ...$('grid').children].filter(shown).map((n) => boxOf(n));
  const pinned = [$('dock'), $('edit')].filter((n) => shown(n) && boxOf(n).width > 0 && (n.id !== 'dock' || n.childElementCount))
    .map((n) => boxOf(n, true));
  return [...flowing, ...pinned];
}

// Measures without edit-mode jiggling or opening animations getting in the way.
function measuring(work) {
  document.body.classList.add('measuring');
  try { return work(); } finally { document.body.classList.remove('measuring'); }
}

// Moves each free item to the nearest clear spot. `last` gives way to all the others.
function separate(last = null, again = true) {
  const nodes = [...$('free').children];
  $('free').style.height = '';
  if (!nodes.length) {
    document.documentElement.classList.remove('tall');
    return;
  }
  let bottom = 0;
  measuring(() => {
    for (const node of nodes) {
      const item = findItem(node.dataset.id);
      if (item?.pos) applyPosition(node, item.pos);
    }
    const taken = solidBoxes();
    for (const node of [...nodes.filter((n) => n.dataset.id !== last), ...nodes.filter((n) => n.dataset.id === last)]) {
      const wanted = boxOf(node);
      const spot = nearestFreeSpot(wanted, taken, document.documentElement.clientWidth);
      if (Math.abs(spot.left - wanted.left) > 0.5 || Math.abs(spot.top - wanted.top) > 0.5) {
        node.style.left = `${spot.left}px`;
        node.style.top = `${spot.top}px`;
        node.style.translate = '0 0';
      }
      taken.push({ ...wanted, ...spot });
    }
    // Leave room to scroll the lowest item clear of the dock.
    const lowest = Math.max(...nodes.map((n) => boxOf(n).top + boxOf(n).height));
    if (lowest > innerHeight) $('free').style.height = `${lowest + 130}px`;
    bottom = Math.max(lowest, document.querySelector('main').getBoundingClientRect().height);
  });
  // Showing or hiding the scrollbar moves centred things, so place everything once more.
  const tall = bottom > innerHeight + 1;
  if (document.documentElement.classList.contains('tall') !== tall) {
    document.documentElement.classList.toggle('tall', tall);
    if (again) separate(last, false);
  }
}

// After something is moved or added, remembers the clear spot it ended up in.
async function settle(id) {
  const node = [...$('free').children].find((n) => n.dataset.id === id);
  const item = findItem(id);
  if (!node || !item?.pos) return;
  separate(id);
  const box = measuring(() => boxOf(node));
  const share = anchorShare(item.pos.anchor);
  const round = (v, max) => Math.round(clamp(v, 0, max) * 10) / 10;
  const x = round(((box.left + box.width * share.x) / document.documentElement.clientWidth) * 100, 100);
  const y = round(((box.top + box.height * share.y) / innerHeight) * 100, 300);
  if (Math.abs(x - item.pos.x) < 0.2 && Math.abs(y - item.pos.y) < 0.2) return;
  await saveBoard(data.home.board.map((i) => (i.id === id ? { ...i, pos: { ...i.pos, x, y } } : i)));
}

let resizing = null;
window.addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = setTimeout(() => separate(), 120);
});

// ---- Drawing items ----
function tile(item) {
  const node = el('div', { className: 'tile' });
  if (item.style?.shape) node.dataset.shape = item.style.shape;
  const letter = item.glyph || [...(item.title.trim() || '?')][0].toUpperCase();
  if (item.icon && !item.glyph) {
    node.classList.add('has-icon');
    const image = el('img', { alt: '' });
    image.addEventListener('load', () => image.classList.toggle('full', image.naturalWidth >= 96));
    image.src = item.icon;
    node.append(image);
    if (item.color) node.style.background = item.color;
  } else {
    node.textContent = letter;
    const hash = [...item.title].reduce((n, c) => n + c.codePointAt(0), 0);
    const base = item.color || TILE_COLORS[hash % TILE_COLORS.length];
    node.style.background = `linear-gradient(160deg, color-mix(in srgb, ${base} 78%, white), ${base})`;
  }
  return node;
}

// One item's own style, on top of the screen's.
function applyStyle(node, content, item) {
  const style = item.style || {};
  if (style.font) content.style.fontFamily = `'${style.font}', system-ui`;
  if (style.textColor) content.style.color = style.textColor;
  if (style.opacity < 100) content.style.opacity = style.opacity / 100;
  if (style.scale && style.scale !== 100) {
    // In the grid, only what is inside the space grows; freely placed items grow as a whole.
    if (item.pos) content.style.zoom = style.scale / 100;
    else if (item.kind === 'widget') for (const child of content.children) child.style.zoom = style.scale / 100;
    else content.style.zoom = Math.min(100, style.scale) / 100;
  }
  if (style.rotate) content.style.rotate = `${style.rotate}deg`;
  if (style.shadow) node.dataset.shadow = style.shadow;
  if (item.kind !== 'widget') return;
  if (style.align) content.dataset.align = style.align;
  if (style.valign) content.dataset.valign = style.valign;
  if (style.border >= 0) content.style.borderWidth = `${style.border}px`;
  if (style.borderColor) content.style.borderColor = style.borderColor;
  if (style.radius >= 0) content.style.borderRadius = `${style.radius}px`;
  if (style.hideTitle) content.classList.add('no-title');
}

function itemNode(item) {
  let node;
  if (item.kind === 'app') {
    const link = el('a', { className: 'app', href: item.url, title: `${item.title}\n${item.url}`, draggable: false },
      tile(item), el('span', { className: 'label', textContent: item.title }));
    link.addEventListener('click', (e) => { if (editing) e.preventDefault(); });
    node = el('div', { className: `item${item.style?.hideLabel ? ' hide-label' : ''}` }, link);
    applyStyle(node, link, item);
  } else {
    const box = el('div', { className: `widget kind-${item.type} look-${item.style?.look || data.home.widgetLook}` });
    if (item.color) box.style.background = `color-mix(in srgb, ${item.color} 68%, transparent)`;
    try {
      KINDS[item.type].draw(box, item);
    } catch (err) {
      console.error(item.type, err);
      box.append(el('div', { className: 'sub', textContent: 'This widget could not be shown.' }));
    }
    node = el('div', { className: `item size-${item.size}` }, box);
    applyStyle(node, box, item);
  }
  node.draggable = editing;
  node.dataset.id = item.id;
  node.classList.toggle('selected', sheet === 'item' && sheetId === item.id);
  const remove = button('✕', () => removeItem(item.id), 'badge-button remove');
  const configure = button('✎', () => openSheet('item', item.id), 'badge-button configure');
  remove.title = 'Remove';
  configure.title = 'Edit: position, size and style';
  node.append(remove, configure);

  node.addEventListener('dragstart', (e) => {
    if (!editing) return;
    // Remember where it was picked up, so it does not jump when dropped.
    let dx = 0;
    let dy = 0;
    if (item.pos) {
      const rect = node.getBoundingClientRect();
      const share = anchorShare(item.pos.anchor);
      dx = e.clientX - (rect.left + rect.width * share.x);
      dy = e.clientY - (rect.top + rect.height * share.y);
    }
    drag = { kind: 'item', id: item.id, dx, dy };
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', item.id);
  });
  node.addEventListener('dragend', () => { drag = null; showGuides(null); });
  // Right-click anywhere on an item to start editing, as holding does on a phone.
  node.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea')) return;
    e.preventDefault();
    if (!editing) setEditing(true);
    else openSheet('item', item.id);
  });
  return node;
}

// ---- Dragging: onto another item reorders, onto empty space places it there ----
const pathOf = (event) => event.composedPath().filter((n) => n instanceof Element);
const nearest = (path, selector) => path.find((n) => n.matches(selector));

// Which grid or dock item a drop is aimed at.
function targetOf(path) {
  const node = nearest(path, '#grid .item, #dock .item');
  return node && node.dataset.id !== drag?.id ? node : null;
}

// Where something added at this point belongs in the grid: before the next item.
function indexAt(x, y, board) {
  const next = [...$('grid').children].find((node) => {
    const r = node.getBoundingClientRect();
    return y < r.top || (y <= r.bottom && x < r.left + r.width / 2);
  });
  const index = next ? board.findIndex((i) => i.id === next.dataset.id) : -1;
  return index === -1 ? board.length : index;
}

function newItemFrom(preset) {
  return {
    id: crypto.randomUUID(), kind: 'widget', type: preset.kind, size: preset.size,
    ...(preset.data ? { data: { ...preset.data } } : {}),
  };
}

function drop(e) {
  const current = drag;
  drag = null;
  showGuides(null);
  const path = pathOf(e);
  const board = [...data.home.board];
  const from = current.kind === 'item' ? board.findIndex((i) => i.id === current.id) : -1;
  if (current.kind === 'item' && from === -1) return;
  const item = current.kind === 'new' ? newItemFrom(current.preset) : { ...board[from] };
  drag = current; // so targetOf can skip the item being moved
  const target = targetOf(path);
  drag = null;
  const inDock = !!nearest(path, '#dock');
  if (from !== -1) board.splice(from, 1);

  if (inDock && item.kind === 'app') {
    item.dock = true;
    delete item.pos;
    const at = target ? board.findIndex((i) => i.id === target.dataset.id) : board.length;
    board.splice(at, 0, item);
  } else if (target) {
    item.dock = false;
    delete item.pos;
    const at = board.findIndex((i) => i.id === target.dataset.id);
    // Moving later in the list goes after the target, so a swap works both ways.
    board.splice(from !== -1 && from <= at ? at + 1 : at, 0, item);
  } else if (data.home.dropPlacement === 'free') {
    item.dock = false;
    const anchor = item.pos?.anchor || data.home.defaultAnchor;
    const offset = item.pos ? current : { dx: 0, dy: 0 };
    item.pos = positionAt(e.clientX - (offset.dx || 0), e.clientY - (offset.dy || 0), anchor, item.id);
    board.splice(from === -1 ? board.length : from, 0, item);
  } else {
    item.dock = false;
    delete item.pos;
    board.splice(indexAt(e.clientX, e.clientY, board), 0, item);
  }
  if (item.kind !== 'app') delete item.dock;
  saveBoard(board).then(() => settle(item.id));
}

document.addEventListener('dragover', (e) => {
  if (!drag || !editing) return;
  e.preventDefault();
  const path = pathOf(e);
  for (const node of document.querySelectorAll('.item.over')) node.classList.remove('over');
  const target = targetOf(path);
  target?.classList.add('over');
  const free = !target && !nearest(path, '#dock') && data.home.dropPlacement === 'free';
  const offset = drag.kind === 'item' && findItem(drag.id)?.pos ? drag : { dx: 0, dy: 0 };
  showGuides(free ? positionAt(e.clientX - offset.dx, e.clientY - offset.dy, 'center', drag.id) : null);
});
document.addEventListener('drop', (e) => {
  if (!drag || !editing) return;
  e.preventDefault();
  $('widget-menu').classList.remove('dragging');
  drop(e);
});

// ---- The whole screen ----
function tidyRunningWidgets() {
  const ids = new Set(data.home.board.map((i) => i.id));
  for (const [id, state] of live) {
    if (ids.has(id)) continue;
    state.source?.stop();
    if (typeof state.id === 'number') clearInterval(state.id);
    live.delete(id);
  }
}

function render() {
  const { home, theme, ui, incognito } = data;
  const root = document.documentElement.style;
  applyLook(home, data.options);
  document.body.classList.toggle('incognito', !!incognito);
  $('incognito-note').hidden = !incognito;
  document.body.dataset.style = theme.style;
  // Styles that draw with theme colours need them here too.
  for (const name of ['bg', 'surface', 'tab', 'text']) root.setProperty(`--${name}`, theme[name]);
  if ($('theme-css').textContent !== theme.css) $('theme-css').textContent = theme.css;
  root.setProperty('--accent', theme.accent);
  root.setProperty('--font', ui.font);
  root.setProperty('--columns', home.columns);
  root.setProperty('--icon', `${home.iconSize}px`);
  root.setProperty('--gap', `${home.gap}px`);
  root.setProperty('--icon-radius', `${home.iconRadius}%`);
  root.setProperty('--widget-radius', `${home.widgetRadius}px`);
  root.setProperty('--blur', `${home.glass}px`);
  document.body.classList.toggle('no-labels', !home.showLabels);
  document.body.classList.toggle('no-animations', !ui.animations);
  document.body.classList.toggle('editing', editing);
  document.querySelector('main').style.maxWidth = home.contentWidth ? `${Math.max(20, home.contentWidth)}vw` : '';

  const wall = $('wallpaper');
  const paper = incognito ? 'theme' : home.wallpaper;
  wall.className = `wall-${paper}`;
  wall.style.background = wallpaperStyle({ ...home, wallpaper: paper }, theme);
  if (paper === 'image') {
    if (home.wallpaperImage) wall.style.backgroundImage = `url("${home.wallpaperImage}")`;
    else wall.className = 'wall-graphite';
  }
  $('dim').style.opacity = home.wallpaperDim / 100;
  $('custom-css').textContent = home.customCss;

  $('greeting').textContent = incognito ? 'Incognito' : home.greeting || greetingText(home.greetingName);
  $('greeting').hidden = !incognito && !home.showGreeting;
  $('search').hidden = !incognito && !home.showSearch;
  $('search').className = `look-${home.searchLook}`;
  $('query').placeholder = home.searchPlaceholder || 'Search the web';
  $('engine').replaceChildren(...data.search.engines.map((name) => new Option(name, name, false, name === data.search.engine)));
  $('engine').disabled = data.mode === 'tor';

  tickers.length = 0;
  tidyRunningWidgets();
  const inDock = (i) => i.kind === 'app' && i.dock && home.showDock;
  const rest = home.board.filter((i) => !inDock(i));
  $('grid').replaceChildren(...rest.filter((i) => !i.pos).map(itemNode));
  $('free').replaceChildren(...rest.filter((i) => i.pos).map((item) => {
    const node = itemNode(item);
    node.classList.add('free');
    applyPosition(node, item.pos);
    if (item.w) node.style.width = `${item.w}px`;
    if (item.h && item.kind === 'widget') node.style.height = `${item.h}px`;
    return node;
  }));
  $('dock').replaceChildren(...home.board.filter(inDock).map(itemNode));
  $('dock').className = `look-${home.dockLook}`;
  tick();
  separate();
}

function tick() {
  for (const fn of tickers) fn();
}

// ---- Controls shared by the side panels ----
function field(label, input, inline = false) {
  return el('label', { className: `field${inline ? ' inline' : ''}` }, el('span', { textContent: label }), input);
}

function selectInput(values, selected, onChange, names = words) {
  const input = el('select', {}, ...values.map((v) => new Option(names(v), v, false, v === selected)));
  input.addEventListener('change', () => onChange(input.value));
  return input;
}

// `preview` runs while the slider moves; `commit` when it is let go.
function rangeInput(value, min, max, preview, commit) {
  const input = el('input', { type: 'range', min, max, value });
  const shown = el('output', { textContent: value });
  input.addEventListener('input', () => { shown.textContent = input.value; preview(Number(input.value)); });
  input.addEventListener('change', () => commit(Number(input.value)));
  return el('span', { className: 'range' }, input, shown);
}

function checkInput(checked, onChange) {
  const input = el('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

function textInput(value, onChange, props = {}) {
  const input = el(props.rows ? 'textarea' : 'input', { value: value ?? '', maxLength: 2000, ...props });
  input.addEventListener('change', () => onChange(input.value));
  return input;
}

function colorInput(value, onChange) {
  const input = el('input', { type: 'color', value: value || '#ff7a1a' });
  input.addEventListener('change', () => onChange(input.value));
  return input;
}

const optionalColor = (value, onChange) => el('span', { className: 'colour-pair' },
  colorInput(value, onChange), button(value ? 'Clear' : 'Not set', () => onChange('')));

function swatches(entries, selected, onPick) {
  return el('div', { className: 'swatches' }, ...entries.map(([name, background, className, titleText]) => {
    const node = button('', () => onPick(name), [className, name === selected ? 'on' : ''].filter(Boolean).join(' '));
    node.title = titleText || String(name);
    node.setAttribute('aria-label', node.title);
    if (background) node.style.background = background;
    return node;
  }));
}

// A 3 by 3 grid for choosing how something is centred on its spot.
function anchorPicker(selected, onPick) {
  const picker = el('div', { className: 'anchors', role: 'group' }, ...data.anchors.map((anchor) => {
    const node = button('', () => {
      for (const other of picker.children) other.classList.toggle('on', other === node);
      onPick(anchor);
    }, anchor === selected ? 'on' : '');
    node.title = `Centred by its ${anchor.replace('-', ' ')}${anchor === 'center' ? '' : anchor.includes('-') ? ' corner' : ' edge'}`;
    node.setAttribute('aria-label', node.title);
    return node;
  }));
  return picker;
}

function homeControl(option) {
  const { key, type } = option;
  const value = data.home[key];
  const commit = (next) => save(`home.${key}`, next);
  if (type === 'bool') return field(option.label, checkInput(value, commit), true);
  if (type === 'number') {
    return field(option.label, rangeInput(value, option.min, option.max, (v) => { data.home[key] = v; render(); }, commit));
  }
  if (type === 'select') return field(option.label, selectInput(option.options, value, commit));
  if (type === 'optcolor') return field(option.label, optionalColor(value, commit), true);
  return field(option.label, textInput(value, commit, { maxLength: 100 }));
}

// The settings that existed before the long list, shown first.
const BASICS = [
  { key: 'columns', label: 'Grid columns', type: 'number', min: 4, max: 12 },
  { key: 'iconSize', label: 'Icon size', type: 'number', min: 40, max: 100 },
  { key: 'gap', label: 'Spacing', type: 'number', min: 4, max: 40 },
  { key: 'iconRadius', label: 'Icon roundness (rounded shape)', type: 'number', min: 0, max: 50 },
  { key: 'widgetRadius', label: 'Widget roundness', type: 'number', min: 0, max: 40 },
  { key: 'glass', label: 'Glass blur', type: 'number', min: 0, max: 40 },
  { key: 'wallpaperDim', label: 'Darken wallpaper', type: 'number', min: 0, max: 85 },
  { key: 'showSearch', label: 'Search bar', type: 'bool' },
  { key: 'showLabels', label: 'App names', type: 'bool' },
  { key: 'showDock', label: 'Dock', type: 'bool' },
];

const openGroups = new Set(['Ready-made looks', 'Layout and centring', 'Position', 'Style']);
let customiseSearch = '';

function group(name, ...children) {
  const node = el('details', { className: 'group', open: openGroups.has(name) || !!customiseSearch },
    el('summary', { textContent: name }), el('div', {}, ...children));
  node.addEventListener('toggle', () => {
    if (customiseSearch) return;
    if (node.open) openGroups.add(name); else openGroups.delete(name);
  });
  return node;
}

function applyPreset(name) {
  const changes = {};
  for (const option of data.options) {
    // Your name and placeholder text are yours, not part of a look.
    if (option.type !== 'text') changes[`home.${option.key}`] = option.def;
  }
  for (const [key, value] of Object.entries(LOOK_PRESETS[name])) changes[`home.${key}`] = value;
  return saveMany(changes);
}

let galleryOpen = false;
function wallpaperGroup() {
  const { home } = data;
  const builtIn = swatches(data.wallpapers.filter((w) => !['image', 'solid', 'theme', 'gallery', 'gradient'].includes(w)).map((w) => [w, '', `wall-${w}`]),
    home.wallpaper, (w) => save('home.wallpaper', w));
  const gallery = el('div', { className: 'gallery-list' });
  const paint = () => {
    gallery.replaceChildren(...(galleryOpen ? [swatches(GALLERY.map((w, i) => [i, w.css, '', w.name]),
      home.wallpaper === 'gallery' ? home.wallpaperGallery : -1,
      (i) => saveMany({ 'home.wallpaperGallery': i, 'home.wallpaper': 'gallery' }))] : []));
  };
  const toggle = button(`${galleryOpen ? 'Hide' : 'Show'} all ${GALLERY.length} gallery wallpapers`, () => {
    galleryOpen = !galleryOpen;
    toggle.textContent = `${galleryOpen ? 'Hide' : 'Show'} all ${GALLERY.length} gallery wallpapers`;
    paint();
  });
  paint();
  return group('Wallpaper', builtIn, toggle, gallery,
    button('Surprise me', () => saveMany({ 'home.wallpaperGallery': Math.floor(Math.random() * GALLERY.length), 'home.wallpaper': 'gallery' })),
    button('Use my own gradient (colours are under Wallpaper effects)', () => save('home.wallpaper', 'gradient')),
    button('Match the theme', () => save('home.wallpaper', 'theme')),
    field('Solid colour', colorInput(home.wallpaperColor, (c) => saveMany({ 'home.wallpaperColor': c, 'home.wallpaper': 'solid' })), true),
    button('Choose your own photo…', async () => {
      try { data = await karrotPage.pickWallpaper(); render(); } catch (err) { say(cleanError(err)); }
    }));
}

// The choices for where an item goes and how it is centred there.
function positionControls(item) {
  const id = item.id;
  const controls = [field('Placement', selectInput(['grid', 'free'], item.pos ? 'free' : 'grid', async (v) => {
    await change(id, (i) => {
      if (v === 'grid') delete i.pos;
      else {
        const rect = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
        const centre = rect ? positionAt(rect.x + rect.width / 2, rect.y + rect.height / 2, 'center', id) : { x: 50, y: 50, anchor: 'center' };
        i.pos = centre;
        i.dock = false;
        if (i.kind !== 'app') delete i.dock;
      }
    });
    await settle(id);
    drawSheet();
  }, (v) => (v === 'grid' ? 'In the grid' : 'Anywhere on the page')))];
  if (!item.pos) return controls;
  const move = (axis) => (v) => {
    const node = document.querySelector(`#free .item[data-id="${CSS.escape(id)}"]`);
    if (node) applyPosition(node, { ...findItem(id).pos, [axis]: v });
  };
  const commit = (axis) => async (v) => { await change(id, (i) => { i.pos[axis] = v; }); await settle(id); };
  const centre = (axes) => async () => {
    await change(id, (i) => {
      for (const axis of axes) i.pos[axis] = 50;
      // Centring only looks centred when the item is centred on its own middle.
      const share = anchorShare(i.pos.anchor);
      const x = axes.includes('x') ? 0.5 : share.x;
      const y = axes.includes('y') ? 0.5 : share.y;
      i.pos.anchor = data.anchors.find((a) => anchorShare(a).x === x && anchorShare(a).y === y);
    });
    await settle(id);
    drawSheet();
  };
  controls.push(
    field('Across the page (%)', rangeInput(Math.round(item.pos.x), 0, 100, move('x'), commit('x'))),
    field('Down the page (%)', rangeInput(Math.round(item.pos.y), 0, 100, move('y'), commit('y'))),
    field('Centred by', anchorPicker(item.pos.anchor, async (anchor) => { await change(id, (i) => { i.pos.anchor = anchor; }); settle(id); })),
    el('div', { className: 'row-buttons' }, button('Centre across', centre(['x'])), button('Centre down', centre(['y'])), button('Dead centre', centre(['x', 'y']))),
    field('Width in pixels (0 = automatic)', rangeInput(item.w || 0, 0, 1200, () => {}, async (v) => { await change(id, (i) => { i.w = v && Math.max(60, v); }); settle(id); })),
    ...(item.kind === 'widget' ? [field('Height in pixels (0 = automatic)', rangeInput(item.h || 0, 0, 900, () => {}, async (v) => { await change(id, (i) => { i.h = v && Math.max(40, v); }); settle(id); }))] : []),
    el('p', { className: 'hint', textContent: 'Drag it, or nudge it with the arrow keys (Shift moves further). Things never overlap: it moves to the nearest clear spot.' }));
  return controls;
}

function styleControls(item) {
  const id = item.id;
  const rules = data.itemStyle.filter((r) => r.group === 'both' || r.group === item.kind);
  const set = (key, value) => change(id, (i) => {
    const style = { ...i.style, [key]: value };
    const rule = rules.find((r) => r.key === key);
    if (value === rule.def) delete style[key];
    i.style = style;
  });
  return rules.map((rule) => {
    const value = item.style?.[rule.key] ?? rule.def;
    if (rule.type === 'select') return field(rule.label, selectInput(rule.options, value, (v) => set(rule.key, v)));
    if (rule.type === 'bool') return field(rule.label, checkInput(value, (v) => set(rule.key, v)), true);
    if (rule.type === 'optcolor') return field(rule.label, optionalColor(value, async (v) => { await set(rule.key, v); drawSheet(); }), true);
    const label = rule.min === -1 ? `${rule.label} (-1 = same as the screen)` : rule.label;
    return field(label, rangeInput(value, rule.min, rule.max, () => {}, (v) => set(rule.key, v)));
  });
}

// ---- Side panels: add items, edit one, or customise the screen ----
const SHEETS = {
  add() {
    const name = el('input', { placeholder: 'Name (optional)', maxLength: 60 });
    const url = el('input', { placeholder: 'example.com' });
    const addApp = async () => {
      let address = url.value.trim();
      if (!address) return;
      if (!/^https?:\/\//i.test(address)) address = `https://${address}`;
      let parsed;
      try { parsed = new URL(address); } catch { say('That address is not valid.'); return; }
      const title = name.value.trim() || parsed.hostname.replace(/^www\./, '');
      url.value = '';
      name.value = '';
      await saveBoard([...data.home.board, { id: crypto.randomUUID(), kind: 'app', title, url: parsed.href, icon: '', color: '', dock: false }]);
    };
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter') addApp(); });
    return ['Add', [el('h3', { textContent: 'Pin an app or website' }), field('Address', url), field('Name', name),
      button('Pin app', addApp, 'primary'), el('h3', { textContent: 'Widgets' }),
      button('Open the widget list', () => { closeSheet(); showWidgetMenu(true); })]];
  },

  item(id) {
    const item = findItem(id);
    if (!item) return null;
    const body = [];
    const details = [];
    if (item.kind === 'app') {
      details.push(
        field('Name', textInput(item.title, (v) => change(id, (i) => { i.title = v; }), { maxLength: 60 })),
        field('Address', textInput(item.url, (v) => change(id, (i) => {
          i.url = /^https?:\/\//i.test(v) ? v : `https://${v}`;
        }))),
        field('Emoji or letter instead of the site icon', textInput(item.glyph, (v) => change(id, (i) => { i.glyph = [...v].slice(0, 2).join(''); }), { maxLength: 8 })),
        field('Keep in the dock', checkInput(!!item.dock, async (v) => {
          await change(id, (i) => { i.dock = v; if (v) delete i.pos; });
          drawSheet();
        }), true),
        button('Fetch site icon again', async () => {
          const icon = await karrotPage.icon(item.url);
          if (!icon) { say('No usable icon was found.'); return; }
          change(id, (i) => { i.icon = icon; i.glyph = ''; i.color = ''; });
        }));
    } else {
      details.push(field('Size', selectInput(Object.keys(SIZE_NAMES), item.size, (v) => change(id, (i) => { i.size = v; }), (v) => SIZE_NAMES[v])));
      for (const f of KINDS[item.type].fields || []) {
        const value = item.data?.[f.key] ?? f.def;
        const set = (v) => change(id, (i) => { i.data = { ...i.data, [f.key]: f.type === 'number' ? Number(v) : v }; });
        details.push(field(f.label, f.type === 'select' ? selectInput(f.options, value, set, (v) => v)
          : textInput(value, set, f.type === 'area' ? { rows: 5 } : { type: f.type })));
      }
    }
    body.push(...details);
    body.push(group('Position', ...positionControls(item)));
    body.push(group('Style', ...styleControls(item),
      el('span', { className: 'field-title', textContent: 'Colour' }),
      swatches(TILE_COLORS.map((c) => [c, c]), item.color, (c) => change(id, (i) => { i.color = c; })),
      field('Any colour', colorInput(item.color, (c) => change(id, (i) => { i.color = c; })), true),
      button('Reset this item’s style', async () => { await change(id, (i) => { delete i.style; i.color = ''; }); drawSheet(); })));
    body.push(el('div', { className: 'row-buttons' },
      button('Duplicate', () => {
        const copy = JSON.parse(JSON.stringify(findItem(id)));
        copy.id = crypto.randomUUID();
        if (copy.pos) copy.pos = { ...copy.pos, x: clamp(copy.pos.x + 4, 0, 100), y: clamp(copy.pos.y + 4, 0, 300) };
        saveBoard([...data.home.board, copy]).then(() => settle(copy.id));
      }),
      button('Bring to front', () => saveBoard([...data.home.board.filter((i) => i.id !== id), findItem(id)])),
      button('Remove', () => removeItem(id))));
    return [item.kind === 'app' ? 'Edit app' : `Edit ${KINDS[item.type].label.toLowerCase()}`, body];
  },

  customize() {
    const search = el('input', { id: 'customise-search', type: 'search', placeholder: `Search ${data.options.length + BASICS.length} settings, such as “dock” or “centre”`, value: customiseSearch });
    const results = el('div', { className: 'groups' });
    const draw = () => {
      const query = customiseSearch.trim().toLowerCase();
      const matches = (text) => !query || text.toLowerCase().includes(query);
      const groups = [];
      if (!query) {
        const heading = textInput(data.home.greeting, (v) => save('home.greeting', v), { placeholder: greetingText(data.home.greetingName), maxLength: 100 });
        groups.push(
          group('Ready-made looks', el('p', { className: 'hint', textContent: 'Each one resets the options below, then applies its own. Your apps, widgets and wallpaper stay.' }),
            el('div', { className: 'chips' }, ...Object.keys(LOOK_PRESETS).map((name) => button(name, () => applyPreset(name))))),
          wallpaperGroup(),
          group('Theme for the whole browser',
            swatches(Object.entries(data.themes).map(([n, t]) => [n, `linear-gradient(135deg, ${t.surface} 50%, ${t.accent} 50%)`]),
              data.theme.preset, (n) => save('theme.preset', n)),
            field('Accent colour', colorInput(data.theme.accent, (c) => save('theme.accent', c)), true),
            field('Style', selectInput(data.styles, data.theme.style, (v) => save('theme.style', v))),
            field('Heading text (blank = greeting)', heading),
            button('Theme studio: make, save and share themes', () => karrotPage.openSettings())));
      }
      const all = [...BASICS.map((o) => ({ ...o, group: 'Basics' })), ...data.options];
      for (const name of new Set(all.map((o) => o.group))) {
        const wanted = all.filter((o) => o.group === name && matches(`${name} ${o.label} ${(o.options || []).join(' ')}`));
        if (wanted.length) groups.push(group(name, ...wanted.map(homeControl)));
      }
      if (!groups.length) groups.push(el('p', { className: 'hint', textContent: 'Nothing matches that.' }));
      results.replaceChildren(...groups);
    };
    search.addEventListener('input', () => { customiseSearch = search.value; draw(); });
    draw();
    return ['Customise', [search, results,
      button('Reset all home screen looks', () => applyPreset('Karrot classic')),
      button('All settings, including custom CSS', () => karrotPage.openSettings())]];
  },
};

function drawSheet() {
  const built = sheet && SHEETS[sheet](sheetId);
  if (!built) { closeSheet(); return; }
  $('sheet-title').textContent = built[0];
  const scroll = $('sheet').scrollTop;
  $('sheet-body').replaceChildren(...built[1]);
  $('sheet').hidden = false;
  $('sheet').scrollTop = scroll;
}

function openSheet(name, id = null) {
  showWidgetMenu(false);
  closeQuickAdd();
  sheet = name;
  sheetId = id;
  drawSheet();
  for (const node of document.querySelectorAll('.item')) node.classList.toggle('selected', name === 'item' && node.dataset.id === id);
}

function closeSheet() {
  sheet = null;
  $('sheet').hidden = true;
  for (const node of document.querySelectorAll('.item.selected')) node.classList.remove('selected');
}

function setEditing(on) {
  editing = on;
  $('edit').textContent = on ? 'Done' : 'Edit';
  for (const id of ['add', 'widgets', 'customize', 'edit-hint']) $(id).hidden = !on;
  if (!on) {
    closeSheet();
    showWidgetMenu(false);
    closeQuickAdd();
    showGuides(null);
  }
  render();
}

// ---- Widget dropdown: drag one onto the screen, or click it ----
const SHOWN = 120;
let menuCategory = 'All';

function drawWidgetList() {
  const query = $('widget-search').value.trim().toLowerCase();
  const found = PRESETS.filter((p) => (menuCategory === 'All' || p.category === menuCategory) &&
    (!query || `${p.label} ${p.category} ${p.data?.zone || ''}`.toLowerCase().includes(query)));
  $('widget-count').textContent = `${found.length} of ${PRESETS.length} widgets${found.length > SHOWN ? `. Showing ${SHOWN}; search to see others.` : ''}`;
  $('widget-list').replaceChildren(...found.slice(0, SHOWN).map((preset) => {
    const node = button(preset.label, () => saveBoard([newItemFrom(preset), ...data.home.board]), 'widget-choice');
    node.prepend(el('span', { className: 'emoji', textContent: preset.emoji }));
    node.draggable = true;
    node.addEventListener('dragstart', (e) => {
      drag = { kind: 'new', preset };
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', preset.label);
      // Fading the list shows the screen underneath while dragging.
      setTimeout(() => $('widget-menu').classList.add('dragging'), 0);
    });
    node.addEventListener('dragend', () => {
      drag = null;
      showGuides(null);
      $('widget-menu').classList.remove('dragging');
    });
    return node;
  }));
}

function showWidgetMenu(open) {
  if (open) {
    closeSheet();
    closeQuickAdd();
    $('widget-placement').value = data.home.dropPlacement;
    drawWidgetList();
  }
  $('widget-menu').hidden = !open;
  $('widgets').setAttribute('aria-expanded', String(open));
}

$('widget-category').append(...CATEGORIES.map((c) => new Option(c === 'All' ? 'All categories' : c, c)));
$('widget-category').addEventListener('change', () => { menuCategory = $('widget-category').value; drawWidgetList(); });
$('widget-search').addEventListener('input', drawWidgetList);
$('widget-placement').addEventListener('change', () => save('home.dropPlacement', $('widget-placement').value));
$('widgets').addEventListener('click', () => showWidgetMenu($('widget-menu').hidden));

// ---- Click empty space in edit mode to add a bookmark right there ----
let quick = null; // { x, y, dock, anchor }

function closeQuickAdd() {
  $('quick-add').hidden = true;
  $('quick-marker').hidden = true;
  quick = null;
}

// Where the new bookmark will go, given the choices in the box.
function quickPosition() {
  const pos = positionAt(quick.x, quick.y, quick.anchor);
  const share = anchorShare(pos.anchor);
  const across = $('quick-centre-x').checked;
  const down = $('quick-centre-y').checked;
  if (across) pos.x = 50;
  if (down) pos.y = 50;
  pos.anchor = data.anchors.find((a) => anchorShare(a).x === (across ? 0.5 : share.x) && anchorShare(a).y === (down ? 0.5 : share.y));
  return pos;
}

// A dashed box shows exactly where it will land.
function drawMarker() {
  const free = quick && !quick.dock && $('quick-place').value === 'free';
  $('quick-free').hidden = !free;
  $('quick-marker').hidden = !free;
  if (!free) return;
  const marker = $('quick-marker');
  applyPosition(marker, quickPosition());
  const wanted = boxOf(marker);
  const spot = nearestFreeSpot(wanted, [...solidBoxes(), ...[...$('free').children].map((n) => boxOf(n))], document.documentElement.clientWidth);
  if (spot.left !== wanted.left || spot.top !== wanted.top) {
    marker.style.left = `${spot.left}px`;
    marker.style.top = `${spot.top}px`;
    marker.style.translate = '0 0';
  }
}

function openQuickAdd(x, y, dock) {
  quick = { x, y, dock, anchor: data.home.defaultAnchor };
  const form = $('quick-add');
  $('quick-title').textContent = dock ? 'Add a bookmark to the dock' : 'Add a bookmark here';
  $('quick-url').value = '';
  $('quick-name').value = '';
  $('quick-save').checked = true;
  $('quick-centre-x').checked = false;
  $('quick-centre-y').checked = false;
  $('quick-place').value = 'free';
  $('quick-place-row').hidden = dock;
  $('quick-anchor').replaceChildren(anchorPicker(quick.anchor, (anchor) => { quick.anchor = anchor; drawMarker(); }));
  const saved = data.bookmarks || [];
  $('quick-pick').hidden = !saved.length;
  $('quick-pick').replaceChildren(new Option('…or choose a saved bookmark', ''),
    ...saved.map((b, i) => new Option(b.title.slice(0, 70), String(i))));
  form.hidden = false;
  drawMarker();
  // Open beside the spot, so the marker stays visible.
  const { width, height } = form.getBoundingClientRect();
  const left = x + 70 + width < innerWidth ? x + 70 : x - 70 - width;
  form.style.left = `${clamp(left, 12, Math.max(12, innerWidth - width - 12))}px`;
  form.style.top = `${clamp(y - height / 2, 12, Math.max(12, innerHeight - height - 12))}px`;
  $('quick-url').focus();
}

for (const id of ['quick-place', 'quick-centre-x', 'quick-centre-y']) $(id).addEventListener('change', drawMarker);
$('quick-pick').addEventListener('change', () => {
  const chosen = (data.bookmarks || [])[Number($('quick-pick').value)];
  if (!$('quick-pick').value || !chosen) return;
  $('quick-url').value = chosen.url;
  $('quick-name').value = chosen.title.slice(0, 60);
});
$('quick-cancel').addEventListener('click', closeQuickAdd);
$('quick-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  let address = $('quick-url').value.trim();
  if (!address || !quick) return;
  if (!/^https?:\/\//i.test(address)) address = `https://${address}`;
  let parsed;
  try { parsed = new URL(address); } catch { say('That address is not valid.'); return; }
  const title = ($('quick-name').value.trim() || parsed.hostname.replace(/^www\./, '')).slice(0, 60);
  const item = { id: crypto.randomUUID(), kind: 'app', title, url: parsed.href, icon: '', color: '', dock: quick.dock };
  const board = [...data.home.board];
  if (!quick.dock && $('quick-place').value === 'free') {
    item.pos = quickPosition();
    board.push(item);
  } else {
    board.splice(quick.dock ? board.length : indexAt(quick.x, quick.y, board), 0, item);
  }
  const keepBookmark = $('quick-save').checked;
  closeQuickAdd();
  await saveBoard(board);
  await settle(item.id);
  if (keepBookmark) {
    try {
      await karrotPage.bookmark(parsed.href, title);
      const next = await karrotPage.load();
      data.bookmarks = next.bookmarks;
    } catch (err) { say(cleanError(err)); }
  }
});

document.addEventListener('click', (e) => {
  if (!editing) return;
  // The path is taken when the click happens, so it holds even if a redraw removes the target.
  const path = pathOf(e);
  if (nearest(path, '.item, #toolbar, #sheet, #widget-menu, #quick-add, header, #message')) return;
  if (!$('widget-menu').hidden || sheet || !$('quick-add').hidden) {
    showWidgetMenu(false);
    closeSheet();
    closeQuickAdd();
    return;
  }
  openQuickAdd(e.clientX, e.clientY, !!nearest(path, '#dock'));
});

$('edit').addEventListener('click', () => setEditing(!editing));
$('add').addEventListener('click', () => openSheet('add'));
$('customize').addEventListener('click', () => openSheet('customize'));
$('sheet-close').addEventListener('click', closeSheet);
$('sheet-side').addEventListener('click', () => $('sheet').classList.toggle('on-left'));

let nudge = null;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('quick-add').hidden) closeQuickAdd();
    else if (!$('widget-menu').hidden) showWidgetMenu(false);
    else if (sheet) closeSheet();
    else if (editing) setEditing(false);
    return;
  }
  // Arrow keys move the freely placed item being edited.
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step || sheet !== 'item' || e.target.closest?.('input, textarea, select')) return;
  const item = findItem(sheetId);
  if (!item?.pos) return;
  e.preventDefault();
  const far = e.shiftKey ? 5 : 0.5;
  item.pos = { ...item.pos, x: clamp(item.pos.x + step[0] * far, 0, 100), y: clamp(item.pos.y + step[1] * far, 0, 300) };
  const node = document.querySelector(`#free .item[data-id="${CSS.escape(item.id)}"]`);
  if (node) applyPosition(node, item.pos);
  clearTimeout(nudge);
  nudge = setTimeout(async () => { await saveBoard(data.home.board); await settle(item.id); drawSheet(); }, 400);
});

document.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented || data?.incognito || e.target.closest('input, textarea, #sheet, #quick-add, #widget-menu')) return;
  e.preventDefault();
  setEditing(true);
  openSheet('customize');
});
$('search').addEventListener('submit', (e) => { e.preventDefault(); karrotPage.search($('query').value); });
$('engine').addEventListener('change', () => save('search.engine', $('engine').value));

// Redraw the customise panel after saves, except while it is being used.
const baseRender = render;
render = function renderAll() { // eslint-disable-line no-func-assign
  baseRender();
  if (sheet === 'customize' && !$('sheet').contains(document.activeElement)) drawSheet();
};

async function reload() {
  const next = await karrotPage.load();
  data = next;
  // Do not wipe a note or task while it is being typed.
  if (!document.activeElement?.closest?.('.widget')) render();
}
karrotPage.onChanged(reload);
karrotPage.onStatus(async () => {
  const next = await karrotPage.load();
  data.connection = next.connection;
  tick();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) reload(); });
setInterval(tick, 1000);
reload().then(() => {
  // The opening animation plays once.
  document.body.classList.add('entering');
  setTimeout(() => { document.body.classList.remove('entering'); separate(); }, 4000);
});

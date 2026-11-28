'use strict';
/* exported applyLook, wallpaperStyle, nearestFreeSpot, GALLERY, LOOK_PRESETS */
// Turns the home screen options into CSS, and draws the wallpaper gallery.

// 40 colour sets, each drawn in 8 ways: 320 wallpapers, all made on this computer.
const PALETTES = [
  ['Navy Ember', '#080e22', '#1c2d5a', '#b5541c'], ['Karrot', '#080e22', '#b5541c', '#ff8a1f'], ['Meadow', '#080e22', '#1c2d5a', '#35b862'],
  ['Sunset', '#3b1c4a', '#ff5e62', '#ffb347'], ['Aurora', '#0b1c2c', '#00c9a7', '#845ec2'], ['Lagoon', '#101a33', '#2b5876', '#36d1dc'],
  ['Peach', '#e56b82', '#ff9a8b', '#ffc796'], ['Grape', '#2b1055', '#654ea3', '#9d50bb'], ['Pine', '#07201a', '#185a49', '#56ab2f'],
  ['Graphite', '#16171a', '#2a2c33', '#4a4e58'], ['Candy', '#7b2ff7', '#f107a3', '#ff9ee5'], ['Sky', '#2193b0', '#6dd5ed', '#e0f7ff'],
  ['Lava', '#1a0500', '#8b1e00', '#ff5400'], ['Rose', '#43142d', '#b03a5b', '#ffb3c1'], ['Mint', '#0f3d3e', '#2ec4b6', '#cbf3f0'],
  ['Gold', '#2b1d00', '#b8860b', '#ffe08a'], ['Ocean Deep', '#000814', '#001d3d', '#0077b6'], ['Berry', '#240046', '#7b2cbf', '#ff6d8f'],
  ['Desert', '#4a2c17', '#c1783f', '#f2cc8f'], ['Ice', '#274060', '#8ecae6', '#f1faff'], ['Moss', '#1b2d1b', '#4f6f3a', '#a7c957'],
  ['Dusk', '#14152b', '#4b3f72', '#f7a072'], ['Coral', '#26547c', '#ef476f', '#ffd166'], ['Neon', '#0d0221', '#ff00c8', '#00f0ff'],
  ['Slate', '#0f172a', '#334155', '#94a3b8'], ['Wine', '#17000a', '#590d22', '#a4133c'], ['Citrus', '#2d6a4f', '#ffb703', '#fb8500'],
  ['Lavender', '#3c366b', '#9f86c0', '#e0b1cb'], ['Midnight', '#000000', '#0b132b', '#3a506b'], ['Blush', '#6d597a', '#e56b6f', '#eaac8b'],
  ['Emerald', '#022c22', '#047857', '#6ee7b7'], ['Cobalt', '#020617', '#1d4ed8', '#7dd3fc'], ['Mocha', '#1f130d', '#6f4e37', '#c8a27c'],
  ['Sorbet', '#ff7096', '#ffb3c6', '#fbe4a0'], ['Storm', '#1f2937', '#4b5563', '#9ca3af'], ['Tropic', '#005f73', '#0a9396', '#ee9b00'],
  ['Ultraviolet', '#10002b', '#5a189a', '#c77dff'], ['Maple', '#370617', '#d00000', '#ffba08'], ['Pastel', '#a2d2ff', '#cdb4db', '#ffc8dd'],
  ['Carbon', '#000000', '#111111', '#262626'],
];
const DRAWINGS = {
  Fall: (a, b, c) => `linear-gradient(180deg, ${a}, ${b} 55%, ${c})`,
  Slant: (a, b, c) => `linear-gradient(135deg, ${a}, ${b} 50%, ${c})`,
  Glow: (a, b, c) => `radial-gradient(circle at 50% 110%, ${c}, ${b} 40%, ${a} 75%)`,
  Mesh: (a, b, c) => `radial-gradient(at 12% 14%, ${c} 0, transparent 48%), radial-gradient(at 86% 22%, ${b} 0, transparent 55%), radial-gradient(at 60% 95%, ${c} 0, transparent 50%), ${a}`,
  Spotlight: (a, b, c) => `radial-gradient(ellipse at 50% -10%, ${c} 0, ${b} 30%, ${a} 70%)`,
  Sweep: (a, b, c) => `conic-gradient(from 210deg at 50% 60%, ${a}, ${b}, ${c}, ${b}, ${a})`,
  Bands: (a, b, c) => `linear-gradient(160deg, ${a} 0 38%, ${b} 38% 66%, ${c} 66%)`,
  Waves: (a, b, c) => `radial-gradient(120% 60% at 20% 100%, ${c} 0 34%, transparent 35%), radial-gradient(130% 70% at 85% 105%, ${b} 0 48%, transparent 49%), linear-gradient(${a}, ${a})`,
};
const GALLERY = PALETTES.flatMap(([name, a, b, c]) => Object.entries(DRAWINGS)
  .map(([drawing, draw]) => ({ name: `${name} ${drawing}`, css: draw(a, b, c) })));

function wallpaperStyle(home, theme) {
  if (home.wallpaper === 'solid') return home.wallpaperColor;
  if (home.wallpaper === 'theme') return theme.background || theme.bg;
  if (home.wallpaper === 'gallery') return (GALLERY[home.wallpaperGallery] || GALLERY[0]).css;
  if (home.wallpaper === 'gradient') {
    const stops = [home.gradientFrom || '#1c2d5a', home.gradientMiddle, home.gradientTo || '#b5541c'].filter(Boolean).join(', ');
    if (home.gradientType === 'radial') return `radial-gradient(circle at 50% 40%, ${stops})`;
    if (home.gradientType === 'conic') return `conic-gradient(from ${home.gradientAngle}deg, ${stops}, ${home.gradientFrom || '#1c2d5a'})`;
    return `linear-gradient(${home.gradientAngle}deg, ${stops})`;
  }
  return '';
}

const dashed = (name) => name.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

// Every option becomes --o-name (numbers, colours, fonts) or data-name (choices and switches).
function applyLook(home, options) {
  const root = document.documentElement.style;
  for (const option of options) {
    const value = home[option.key];
    const variable = `--o-${dashed(option.key)}`;
    if (option.type === 'number') root.setProperty(variable, value);
    else if (option.type === 'optcolor') {
      if (value) root.setProperty(variable, value);
      else root.removeProperty(variable);
    } else if (/Font$/.test(option.key)) {
      if (value === 'default') root.removeProperty(variable);
      else root.setProperty(variable, /^(serif|monospace|cursive)$/.test(value) ? value : `'${value}', system-ui`);
    } else if (option.type === 'select') document.body.dataset[option.key] = value;
    else if (option.type === 'bool') document.body.dataset[option.key] = value ? 'on' : 'off';
  }
}

// One click sets several options at once. Anything not named goes back to its default.
const LOOK_PRESETS = {
  'Karrot classic': {},
  'Minimal': { showGreeting: false, widgetLook: 'clear', widgetShadow: 'none', widgetBorder: 0, iconShadow: 'none', dockLook: 'clear', searchLook: 'outline', alignY: 'center' },
  'Focus': { alignY: 'center', greetingSize: 64, greetingWeight: 'thin', searchWidth: 760, dockAutoHide: true },
  'Phone': { iconShape: 'squircle', labelPosition: 'below', dockShape: 'rounded', dockLook: 'frost', widgetLook: 'frost', entrance: 'zoom' },
  'Desktop': { alignX: 'left', headerAlign: 'left', dockShape: 'full-width', dockOffset: 0, dockLabels: true },
  'Neon night': { widgetLook: 'neon', dockLook: 'neon', searchLook: 'neon', iconShadow: 'glow', greetingEffect: 'glow', pattern: 'grid', patternOpacity: 14 },
  'Paper': { widgetLook: 'paper', dockLook: 'paper', searchLook: 'paper', pageFont: 'Georgia', greetingFont: 'Georgia', greetingEffect: 'none' },
  'Glass': { widgetLook: 'frost', dockLook: 'frost', searchLook: 'frost', widgetBorder: 1 },
  'Bold': { greetingSize: 92, greetingWeight: 'black', greetingCase: 'uppercase', widgetLook: 'solid', searchShape: 'rounded' },
  'Terminal': { pageFont: 'Consolas', greetingFont: 'Consolas', widgetLook: 'dark', searchShape: 'square', searchLook: 'dark', iconShape: 'square', iconFilter: 'mono', pattern: 'scanlines' },
  'Retro': { greetingEffect: 'retro', greetingFont: 'Impact', iconShape: 'square', iconBorder: 3, widgetShadow: 'hard', searchShadow: 'hard', widgetLook: 'solid' },
  'Bubbles': { iconShape: 'circle', searchShape: 'pill', dockShape: 'pill', pattern: 'bubbles', iconHover: 'bounce' },
  'Left rail': { dockPosition: 'left', alignX: 'center', topSpace: 10 },
  'Top bar': { dockPosition: 'top', dockShape: 'full-width', dockOffset: 0, topSpace: 14 },
  'Zen': { showGreeting: false, searchButton: false, searchEngineMenu: false, searchTextAlign: 'center', alignY: 'center', widgetTitles: false, vignette: 40 },
  'Handwritten': { greetingFont: 'Ink Free', pageFont: 'Segoe Print', greetingSize: 56 },
  'Magazine': { headerAlign: 'left', greetingFont: 'Palatino Linotype', greetingSize: 72, greetingWeight: 'normal', searchShape: 'underline', searchLook: 'clear' },
  'Big and clear': { textSize: 18, labelSize: 16, greetingSize: 56, searchHeight: 68, searchTextSize: 21, widgetBorder: 3 },
  'Compact': { topSpace: 2, headerSpace: 14, greetingSize: 26, searchHeight: 40, textSize: 12, widgetPadding: 8, dockScale: 75 },
  'Soft pastel': { widgetLook: 'light', dockLook: 'light', searchLook: 'light', iconShadow: 'none', greetingEffect: 'none' },
};

// The spot closest to where something wants to be where it covers nothing else.
// Boxes are { left, top, width, height } in page pixels. There is always room further down.
function nearestFreeSpot(wanted, obstacles, pageWidth, gap = 6) {
  const { width, height } = wanted;
  const clashes = (left, top) => obstacles.some((o) => left < o.left + o.width + gap - 0.5 && left + width > o.left - gap + 0.5 &&
    top < o.top + o.height + gap - 0.5 && top + height > o.top - gap + 0.5);
  const maxLeft = Math.max(0, pageWidth - width);
  const within = (v) => Math.min(maxLeft, Math.max(0, v));
  // Nothing may hang off the sides or the top of the page.
  const start = { left: within(wanted.left), top: Math.max(0, wanted.top) };
  if (!clashes(start.left, start.top)) return start;
  // The best spot lines up with the wanted one, a page edge, or the side of something in the way.
  const lefts = new Set([within(wanted.left), 0, maxLeft]);
  const tops = new Set([Math.max(0, wanted.top), 0]);
  for (const o of obstacles) {
    lefts.add(within(o.left - width - gap));
    lefts.add(within(o.left + o.width + gap));
    tops.add(Math.max(0, o.top - height - gap));
    tops.add(o.top + o.height + gap);
  }
  let best = null;
  let bestDistance = Infinity;
  for (const left of lefts) {
    for (const top of tops) {
      const distance = (left - wanted.left) ** 2 + (top - wanted.top) ** 2;
      if (distance < bestDistance && !clashes(left, top)) {
        best = { left, top };
        bestDistance = distance;
      }
    }
  }
  return best || { left: within(wanted.left), top: Math.max(0, ...obstacles.map((o) => o.top + o.height + gap)) };
}

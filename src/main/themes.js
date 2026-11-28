'use strict';
// A theme is colours, a visual style, an optional background, optional CSS, and
// optionally fonts and sizing. Theme CSS only reaches Karrot's own screens, whose
// security policy blocks all network loads, so a shared theme cannot phone home.

const COLOR_KEYS = ['bg', 'surface', 'tab', 'text', 'muted', 'accent', 'border'];
const STYLES = ['sleek', 'glass', 'flat', 'pill', 'neon', 'retro', 'terminal', 'minimal'];
const UI_RANGES = { fontSize: [10, 22], radius: [0, 20], spacing: [0, 16], buttonSize: [24, 48] };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
// A single CSS value such as a colour or gradient.
const isCssValue = (v) => typeof v === 'string' && v.length <= 2000 && !/[;{}\r\n]/.test(v);

function builtin(colors, { style, background = '', css = '' } = {}) {
  const [bg, surface, tab, text, muted, accent, border] = colors.split(' ');
  return { bg, surface, tab, text, muted, accent, border, background, css, ...(style ? { style } : {}) };
}

// Themes without a style keep whichever style is currently chosen.
const THEMES = {
  karrot: builtin('#121214 #1c1c20 #2a2a30 #f5f5f7 #98989f #ff7a1a #303037'),
  daylight: builtin('#e8e8ed #f7f7f9 #ffffff #1d1d1f #6e6e73 #f26b0f #d8d8de'),
  midnight: builtin('#0f1117 #1a1d27 #262a39 #e6e8ef #8b90a3 #7c5cff #2c3042'),
  amoled: builtin('#000000 #0a0a0a #181818 #f2f2f2 #808080 #00d1b2 #222222'),
  nord: builtin('#2e3440 #3b4252 #434c5e #eceff4 #a3acbf #88c0d0 #4c566a'),
  rose: builtin('#191724 #1f1d2e #2b2840 #e0def4 #908caa #eb6f92 #403d52'),
  terminal: builtin('#020a02 #061406 #0b220b #9dffa0 #4f9c55 #39ff14 #143d14', { style: 'terminal' }),
  frost: builtin('#1b2540 #26335a #3a4a7a #f4f7ff #b4c0e0 #7dd3fc #4a5a8c', { style: 'glass', background: 'linear-gradient(135deg, #1f2a52, #3b2f63 55%, #14505c)' }),
  synthwave: builtin('#1a0b2e #261245 #371b60 #ffe9ff #b99ad6 #ff2bd6 #4d2a80', { style: 'neon', background: 'linear-gradient(180deg, #12062a, #3a0f52 70%, #6b1b5c)' }),
  retro: builtin('#008080 #c0c0c0 #dcdcdc #000000 #404040 #000080 #808080', { style: 'retro' }),
  paper: builtin('#efe8dc #f8f3ea #fffdf8 #3b342a #82776a #b4532a #ddd3c2', { style: 'minimal' }),
};

// Checks a theme from a file or the settings, returning a clean copy or null.
function cleanTheme(input) {
  if (!isObject(input) || !isObject(input.colors)) return null;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 40 || /[\r\n]/.test(name) || name === 'custom' || name === '__proto__') return null;
  if (!COLOR_KEYS.every((k) => isColor(input.colors[k]))) return null;
  const style = input.style ?? 'sleek';
  const background = input.background ?? '';
  const css = input.css ?? '';
  if (!STYLES.includes(style) || !isCssValue(background) || typeof css !== 'string' || css.length > 200000) return null;
  const ui = {};
  if (isObject(input.ui)) {
    const { font } = input.ui;
    if (typeof font === 'string' && font.length <= 300 && isCssValue(font)) ui.font = font;
    for (const [key, [min, max]] of Object.entries(UI_RANGES)) {
      if (Number.isFinite(input.ui[key])) ui[key] = Math.min(max, Math.max(min, Math.round(input.ui[key])));
    }
  }
  return { name, colors: Object.fromEntries(COLOR_KEYS.map((k) => [k, input.colors[k]])), style, background, css, ui };
}

const isSavedThemes = (v) => Array.isArray(v) && v.length <= 60 && v.every((t) => cleanTheme(t) !== null) &&
  new Set(v.map((t) => t.name)).size === v.length && v.every((t) => !Object.hasOwn(THEMES, t.name));

module.exports = { THEMES, STYLES, COLOR_KEYS, cleanTheme, isCssValue, isSavedThemes };

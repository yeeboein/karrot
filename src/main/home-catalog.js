'use strict';
// Every home screen option, in one list. Settings uses it to check values, and the
// Customise panel builds its controls from it. The page applies each option as a CSS
// variable (numbers, colours, fonts) or a body data attribute (choices, switches).

const FONTS = ['default', 'Segoe UI', 'Segoe UI Variable Display', 'Segoe Print', 'Segoe Script', 'Arial', 'Arial Black',
  'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Cascadia Code', 'Cascadia Mono', 'Century Gothic', 'Comic Sans MS',
  'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Ebrima', 'Franklin Gothic Medium', 'Gabriola', 'Georgia', 'Impact',
  'Ink Free', 'Lucida Console', 'Lucida Sans Unicode', 'Malgun Gothic', 'Microsoft Sans Serif', 'MV Boli',
  'Palatino Linotype', 'Sitka Text', 'Sylfaen', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'serif', 'monospace', 'cursive'];

const LOOKS = ['glass', 'frost', 'solid', 'dark', 'light', 'outline', 'clear', 'accent', 'gradient', 'neon', 'paper'];
const SHADOWS = ['soft', 'none', 'strong', 'glow', 'hard'];
const ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'];
const SHAPES = ['rounded', 'circle', 'square', 'squircle', 'hexagon', 'octagon', 'diamond', 'leaf', 'drop', 'ticket', 'shield'];
const PATTERNS = ['none', 'dots', 'grid', 'lines', 'vertical', 'diagonal', 'crosshatch', 'checks', 'rings', 'zigzag', 'stars', 'bubbles', 'scanlines', 'triangles'];

const s = (key, group, label, options, def = options[0]) => ({ key, group, label, type: 'select', options, def });
const n = (key, group, label, def, min, max) => ({ key, group, label, type: 'number', def, min, max });
const b = (key, group, label, def) => ({ key, group, label, type: 'bool', def });
const c = (key, group, label, def = '') => ({ key, group, label, type: 'optcolor', def });
const t = (key, group, label, def = '') => ({ key, group, label, type: 'text', def });

const HOME_OPTIONS = [
  // Where things go, and how they are centred.
  s('alignX', 'Layout and centring', 'Page content sits', ['center', 'left', 'right']),
  s('alignY', 'Layout and centring', 'Vertically', ['top', 'center', 'bottom']),
  s('gridAlign', 'Layout and centring', 'Items in each grid space', ['center', 'start', 'end']),
  s('gridFlow', 'Layout and centring', 'Grid packing', ['dense', 'in-order']),
  s('dropPlacement', 'Layout and centring', 'Dropping on empty space puts items', ['free', 'grid']),
  s('defaultAnchor', 'Layout and centring', 'Freely placed items are centred by their', ANCHORS, 'center'),
  b('snap', 'Layout and centring', 'Snap free items to guides', true),
  n('snapStep', 'Layout and centring', 'Snap step (% of the page)', 1, 1, 10),
  b('guides', 'Layout and centring', 'Show centre lines while dragging', true),
  n('contentWidth', 'Layout and centring', 'Content width (% of window, 0 = automatic)', 0, 0, 100),
  n('topSpace', 'Layout and centring', 'Space above content', 7, 0, 40),
  n('bottomSpace', 'Layout and centring', 'Space below content', 150, 0, 400),
  n('sidePadding', 'Layout and centring', 'Space at the sides', 24, 0, 200),
  n('headerSpace', 'Layout and centring', 'Space under the header', 34, 0, 140),
  n('rowExtra', 'Layout and centring', 'Extra row height', 0, 0, 80),

  b('showGreeting', 'Heading', 'Show the heading', true),
  s('headerAlign', 'Heading', 'Heading and search alignment', ['center', 'left', 'right']),
  s('headerOrder', 'Heading', 'Order', ['heading-first', 'search-first']),
  t('greetingName', 'Heading', 'Your name, added to the greeting'),
  s('greetingFont', 'Heading', 'Heading font', FONTS),
  n('greetingSize', 'Heading', 'Heading size', 40, 14, 140),
  s('greetingWeight', 'Heading', 'Heading weight', ['bold', 'thin', 'light', 'normal', 'medium', 'black']),
  s('greetingCase', 'Heading', 'Heading letters', ['normal', 'uppercase', 'lowercase', 'small-caps']),
  s('greetingEffect', 'Heading', 'Heading effect', ['shadow', 'none', 'glow', 'outline', 'gradient', 'retro', 'lifted']),
  n('greetingSpacing', 'Heading', 'Heading letter spacing', 0, -4, 24),
  c('greetingColor', 'Heading', 'Heading colour'),

  t('searchPlaceholder', 'Search bar', 'Placeholder text'),
  n('searchWidth', 'Search bar', 'Width', 640, 240, 1400),
  n('searchHeight', 'Search bar', 'Height', 52, 36, 96),
  s('searchShape', 'Search bar', 'Shape', ['pill', 'rounded', 'soft', 'square', 'underline']),
  s('searchLook', 'Search bar', 'Look', LOOKS),
  s('searchShadow', 'Search bar', 'Shadow', SHADOWS),
  n('searchTextSize', 'Search bar', 'Text size', 16, 11, 28),
  s('searchTextAlign', 'Search bar', 'Text alignment', ['left', 'center', 'right']),
  b('searchEngineMenu', 'Search bar', 'Show the search engine menu', true),
  b('searchButton', 'Search bar', 'Show the search button', true),
  b('searchFocus', 'Search bar', 'Grow when typing', false),

  s('pageFont', 'Text', 'Home screen font', FONTS),
  n('textSize', 'Text', 'Text size', 14, 10, 24),
  c('textColor', 'Text', 'Text colour'),
  s('textShadow', 'Text', 'Text shadow', ['none', 'soft', 'strong', 'glow']),

  s('pattern', 'Wallpaper effects', 'Pattern on top', PATTERNS),
  n('patternOpacity', 'Wallpaper effects', 'Pattern strength', 18, 0, 100),
  n('patternSize', 'Wallpaper effects', 'Pattern size', 28, 6, 140),
  c('patternColor', 'Wallpaper effects', 'Pattern colour', '#ffffff'),
  n('wallBlur', 'Wallpaper effects', 'Blur', 0, 0, 60),
  n('wallBrightness', 'Wallpaper effects', 'Brightness (%)', 100, 20, 180),
  n('wallContrast', 'Wallpaper effects', 'Contrast (%)', 100, 40, 180),
  n('wallSaturation', 'Wallpaper effects', 'Saturation (%)', 100, 0, 250),
  n('wallHue', 'Wallpaper effects', 'Hue shift', 0, 0, 360),
  n('vignette', 'Wallpaper effects', 'Darkened edges', 0, 0, 90),
  s('wallMotion', 'Wallpaper effects', 'Movement', ['none', 'drift', 'zoom', 'colour-cycle', 'breathe']),
  s('wallFit', 'Wallpaper effects', 'Photo fit', ['cover', 'contain', 'stretch', 'tile', 'actual-size']),
  s('wallPosition', 'Wallpaper effects', 'Photo position', ['center', 'top', 'bottom', 'left', 'right']),
  c('gradientFrom', 'Wallpaper effects', 'Own gradient: first colour', '#1c2d5a'),
  c('gradientMiddle', 'Wallpaper effects', 'Own gradient: middle colour'),
  c('gradientTo', 'Wallpaper effects', 'Own gradient: last colour', '#b5541c'),
  s('gradientType', 'Wallpaper effects', 'Own gradient: shape', ['linear', 'radial', 'conic']),
  n('gradientAngle', 'Wallpaper effects', 'Own gradient: angle', 150, 0, 360),

  s('iconShape', 'App icons', 'Shape', SHAPES),
  s('iconBackground', 'App icons', 'Background behind site icons', ['white', 'none', 'glass', 'dark', 'accent', 'custom']),
  c('iconBackColor', 'App icons', 'Custom background colour', '#1c2d5a'),
  n('iconInner', 'App icons', 'Small icon size inside the tile (%)', 62, 30, 100),
  b('iconFill', 'App icons', 'Large icons fill the tile', true),
  s('iconShadow', 'App icons', 'Shadow', SHADOWS),
  n('iconBorder', 'App icons', 'Border width', 0, 0, 8),
  c('iconBorderColor', 'App icons', 'Border colour', '#ffffff'),
  s('iconFilter', 'App icons', 'Colour filter', ['none', 'mono', 'sepia', 'vivid', 'faded', 'dim', 'invert', 'warm', 'cool']),
  s('iconHover', 'App icons', 'When pointed at', ['lift', 'grow', 'shrink', 'spin', 'wiggle', 'tilt', 'glow', 'bounce', 'flip', 'none']),
  s('labelPosition', 'App icons', 'Name position', ['below', 'above', 'on-hover']),
  n('labelSize', 'App icons', 'Name size', 12, 8, 24),
  s('labelWeight', 'App icons', 'Name weight', ['medium', 'light', 'normal', 'bold']),
  c('labelColor', 'App icons', 'Name colour'),
  b('labelPill', 'App icons', 'Background behind names', false),

  s('widgetLook', 'Widgets', 'Look', LOOKS),
  n('widgetOpacity', 'Widgets', 'Solidness (%)', 100, 0, 100),
  s('widgetShadow', 'Widgets', 'Shadow', SHADOWS),
  n('widgetBorder', 'Widgets', 'Border width', 1, 0, 8),
  c('widgetBorderColor', 'Widgets', 'Border colour'),
  c('widgetColor', 'Widgets', 'Fill colour'),
  c('widgetTextColor', 'Widgets', 'Text colour'),
  s('widgetAlign', 'Widgets', 'Text alignment', ['automatic', 'left', 'center', 'right']),
  s('widgetFont', 'Widgets', 'Font', FONTS),
  b('widgetTitles', 'Widgets', 'Show widget titles', true),
  n('widgetPadding', 'Widgets', 'Padding', 14, 0, 40),
  n('widgetNumberSize', 'Widgets', 'Big number size (%)', 100, 50, 200),
  s('widgetHover', 'Widgets', 'When pointed at', ['none', 'lift', 'grow', 'glow', 'tilt']),
  s('clockHours', 'Widgets', 'Clock style', ['automatic', '12-hour', '24-hour']),
  b('clockSeconds', 'Widgets', 'Show seconds on clocks', false),
  s('dateStyle', 'Widgets', 'Date style', ['long', 'medium', 'short']),

  s('dockPosition', 'Dock', 'Position', ['bottom', 'top', 'left', 'right']),
  s('dockAlign', 'Dock', 'Alignment', ['center', 'start', 'end']),
  s('dockLook', 'Dock', 'Look', LOOKS),
  s('dockShape', 'Dock', 'Shape', ['rounded', 'pill', 'square', 'full-width']),
  n('dockScale', 'Dock', 'Size (%)', 100, 50, 180),
  n('dockGap', 'Dock', 'Space between apps', 14, 0, 48),
  n('dockOffset', 'Dock', 'Distance from the edge', 16, 0, 120),
  b('dockLabels', 'Dock', 'Show names in the dock', false),
  b('dockAutoHide', 'Dock', 'Hide until pointed at', false),
  b('dockMagnify', 'Dock', 'Magnify the app pointed at', true),

  s('entrance', 'Motion', 'When the screen opens', ['none', 'fade', 'rise', 'zoom', 'slide', 'blur-in', 'cascade']),
  s('editMotion', 'Motion', 'In edit mode items', ['jiggle', 'outline', 'still']),
  n('motionSpeed', 'Motion', 'Animation length (%)', 100, 25, 300),
];

// Settings one app or widget can have on its own. Empty means "use the screen's setting".
const ITEM_STYLE = [
  s('look', 'widget', 'Look', ['', ...LOOKS]),
  s('shadow', 'both', 'Shadow', ['', ...SHADOWS]),
  s('shape', 'app', 'Icon shape', ['', ...SHAPES]),
  s('align', 'widget', 'Text alignment', ['', 'left', 'center', 'right']),
  s('valign', 'widget', 'Content sits', ['', 'top', 'middle', 'bottom']),
  s('font', 'both', 'Font', ['', ...FONTS.slice(1)]),
  c('textColor', 'both', 'Text colour'),
  c('borderColor', 'widget', 'Border colour'),
  n('border', 'widget', 'Border width', -1, -1, 8),
  n('radius', 'widget', 'Corner roundness', -1, -1, 60),
  n('opacity', 'both', 'See-through (%)', 100, 10, 100),
  n('scale', 'both', 'Size of contents (%)', 100, 50, 250),
  n('rotate', 'both', 'Tilt (degrees)', 0, -30, 30),
  b('hideTitle', 'widget', 'Hide the title', false),
  b('hideLabel', 'app', 'Hide the name', false),
];

// The kinds of widget. src/pages/widgets.js draws each one; a test keeps the two in step.
const WIDGET_TYPES = ['clock', 'analogclock', 'zoneclock', 'worldclock', 'binaryclock', 'wordclock', 'datecard', 'weeknumber', 'calendar',
  'countdown', 'yearly', 'since', 'age', 'weekend', 'workday', 'progress', 'moon', 'greeting', 'heading', 'label', 'sticker', 'divider',
  'quote', 'search', 'sitesearch', 'links', 'bookmarks', 'shield', 'connection', 'notes', 'todo', 'habit', 'counter', 'goal', 'timer',
  'pomodoro', 'stopwatch', 'breathe', 'noise', 'metronome', 'calculator', 'converter', 'tip', 'percent', 'textcount', 'textcase',
  'password', 'uuid', 'colour', 'palette', 'dice', 'coin', 'randomnumber', 'chooser', 'eightball', 'rps', 'guess', 'tictactoe', 'memory',
  'reaction', 'clicker'];

module.exports = { HOME_OPTIONS, ITEM_STYLE, WIDGET_TYPES, FONTS, LOOKS, SHADOWS, ANCHORS, SHAPES, PATTERNS };

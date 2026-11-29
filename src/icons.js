'use strict';
// Line icons drawn on a 24x24 grid.
const ICON_PATHS = {
  back: 'M15 5l-7 7 7 7', forward: 'M9 5l7 7-7 7', up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7',
  reload: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5', close: 'M6 6l12 12M18 6L6 18',
  home: 'M4 11l8-7 8 7M6 10v10h12V10', plus: 'M12 5v14M5 12h14',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.500-1-8-4-8-9V6z',
  pin: 'M12 4v10M7 9h10M5 20h14', check: 'M5 13l4 4L19 7',
  star: 'M12 4l2.500 5.200 5.700.800-4.100 4 1 5.600L12 17l-5.100 2.600 1-5.600-4.100-4 5.700-.800z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', warning: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  minimize: 'M5 12h14', maximize: 'M6 6h12v12H6z', restore: 'M5 9h10v10H5zM9 9V5h10v10h-4',
  puzzle: 'M9 5a2 2 0 0 1 4 0h5v5a2 2 0 0 1 0 4v5H4v-5a2 2 0 0 0 0-4V5z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  identity: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.500 2.500M15.500 15.500L18 18M18 6l-2.500 2.500M8.500 15.500L6 18',
  clear: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', panel: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  settings: 'M10.3 3h3.4l.5 2.4 1.6.9 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-2.9L6 12v-2L4.200 8.400l1.700-2.900 2.300.800 1.600-.900zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.globe);
  svg.append(path);
  return svg;
}

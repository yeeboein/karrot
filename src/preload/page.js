'use strict';
// Runs in every tab and frame. Sandboxed preloads cannot load local modules.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'karrot:') {
  // The main process re-checks the caller's address for every one of these calls.
  const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
  const apis = {
    newtab: {
      load: call('home:load'), set: call('home:set'), setMany: call('home:set-many'), search: call('home:search'),
      icon: call('home:icon'), bookmark: call('home:bookmark'), pickWallpaper: call('home:wallpaper'), openSettings: call('home:open-settings'),
    },
    settings: {
      read: call('settings:read'), set: call('settings:set'), reset: call('settings:reset'),
      exportFile: call('settings:export'), importFile: call('settings:import'),
      openScripts: call('settings:scripts-folder'), logos: call('logos:list'), updateFilters: call('settings:update-filters'),
      saveTheme: call('themes:save'), applyTheme: call('themes:apply'), deleteTheme: call('themes:delete'),
      exportTheme: call('themes:export'), importTheme: call('themes:import'),
    },
    error: { retry: call('error:retry'), allowHttp: call('error:allow-http') },
    library: {
      read: call('library:read'), importBrowser: call('library:import-browser'), importFile: call('library:import-file'),
      remove: call('library:remove'), clear: call('library:clear'), open: call('library:open'), addToHome: call('library:home'),
      browserExtensions: call('library:browser-extensions'), install: call('library:install'),
      uninstall: call('library:uninstall'), options: call('library:options'), store: call('library:store'),
    },
  };
  if (Object.hasOwn(apis, location.host)) {
    contextBridge.exposeInMainWorld('karrotPage', {
      ...apis[location.host],
      onChanged: (fn) => ipcRenderer.on('settings-changed', () => fn()),
      onStatus: (fn) => ipcRenderer.on('status-changed', () => fn()),
    });
  }
} else if (location.protocol !== 'chrome-extension:' && location.hostname !== 'accounts.google.com') {
  const config = ipcRenderer.sendSync('karrot:page-config');
  if (config && (config.fingerprint || config.disableWebRtc || config.hideUserAgentData)) {
    contextBridge.executeInMainWorld({ func: protect, args: [config] });
  }
}

// Serialised into the page's own JavaScript world, so it must be self-contained.
// Best effort only: workers and determined scripts can get around it.
function protect(config) {
  const define = (obj, name, value) => {
    try { Object.defineProperty(obj, name, { get: () => value, configurable: true }); } catch { /* locked */ }
  };

  if (config.hideUserAgentData) define(Navigator.prototype, 'userAgentData', undefined);
  if (config.disableWebRtc) {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) {
      try { delete window[name]; } catch { /* locked */ }
    }
    if (navigator.mediaDevices) define(MediaDevices.prototype, 'enumerateDevices', () => Promise.resolve([]));
  }
  if (!config.fingerprint) return;

  define(Navigator.prototype, 'hardwareConcurrency', 4);
  define(Navigator.prototype, 'deviceMemory', 8);
  define(Navigator.prototype, 'languages', Object.freeze(['en-US', 'en']));
  define(Navigator.prototype, 'language', 'en-US');
  define(Navigator.prototype, 'getBattery', undefined);
  define(Navigator.prototype, 'globalPrivacyControl', true);

  // Noise is stable for one site in one session, and differs between sites.
  let seed = config.seed >>> 0;
  for (const ch of location.hostname) seed = (Math.imul(seed ^ ch.charCodeAt(0), 16777619)) >>> 0;
  const addNoise = (data) => {
    let state = seed || 1;
    for (let i = 0; i < data.length; i += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      if (state % 16 === 0) data[i + (state >>> 8) % 3] ^= 1;
    }
  };

  const canvasProto = CanvasRenderingContext2D.prototype;
  const getImageData = canvasProto.getImageData;
  canvasProto.getImageData = function (...args) {
    const image = getImageData.apply(this, args);
    addNoise(image.data);
    return image;
  };

  // Exports read from a noisy copy, leaving the visible canvas untouched.
  const noisyCopy = (canvas) => {
    if (!canvas.width || !canvas.height) return canvas;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d');
    context.drawImage(canvas, 0, 0);
    const image = getImageData.call(context, 0, 0, copy.width, copy.height);
    addNoise(image.data);
    context.putImageData(image, 0, 0);
    return copy;
  };
  for (const name of ['toDataURL', 'toBlob']) {
    const original = HTMLCanvasElement.prototype[name];
    HTMLCanvasElement.prototype[name] = function (...args) {
      return original.apply(noisyCopy(this), args);
    };
  }

  for (const GL of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!GL) continue;
    const getParameter = GL.prototype.getParameter;
    GL.prototype.getParameter = function (p) {
      if (p === 0x9245) return 'Google Inc.'; // UNMASKED_VENDOR_WEBGL
      if (p === 0x9246) return 'ANGLE (Generic GPU)'; // UNMASKED_RENDERER_WEBGL
      return getParameter.call(this, p);
    };
  }
}

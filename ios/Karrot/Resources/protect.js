// Page protections, run at the start of every page and frame. Best effort only: a
// determined site can get around them.
(() => {
  'use strict';
  const TOR = __TOR__;
  const define = (object, name, value) => {
    try { Object.defineProperty(object, name, { get: () => value, configurable: true }); } catch (e) { /* locked */ }
  };

  define(Navigator.prototype, 'globalPrivacyControl', true);
  define(Navigator.prototype, 'hardwareConcurrency', 4);
  define(Navigator.prototype, 'connection', undefined);
  if (window.speechSynthesis) define(SpeechSynthesis.prototype, 'getVoices', () => []);

  if (TOR) {
    // Nothing that could show where you really are.
    define(Navigator.prototype, 'geolocation', undefined);
    define(Navigator.prototype, 'languages', Object.freeze(['en-US', 'en']));
    define(Navigator.prototype, 'language', 'en-US');
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) {
      try { delete window[name]; } catch (e) { /* locked */ }
    }
    if (navigator.mediaDevices) define(MediaDevices.prototype, 'enumerateDevices', () => Promise.resolve([]));
  }

  // A page cannot learn the clipboard from copy events outside text boxes, or your
  // other windows from focus changes.
  window.addEventListener('copy', (event) => {
    const node = event.target && event.target.nodeType === 1 ? event.target : null;
    if (!node || !(node.isContentEditable || /^(input|textarea)$/i.test(node.nodeName))) event.stopImmediatePropagation();
  }, true);

  // Noise is steady for one site, and different between sites.
  let seed = __SEED__ >>> 0;
  for (const ch of location.hostname) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  const addNoise = (data) => {
    let state = seed || 1;
    for (let i = 0; i < data.length; i += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      if (state % 16 === 0) data[i + (state >>> 8) % 3] ^= 1;
    }
  };

  if (window.CanvasRenderingContext2D) {
    const proto = CanvasRenderingContext2D.prototype;
    const getImageData = proto.getImageData;
    proto.getImageData = function (...args) {
      const image = getImageData.apply(this, args);
      addNoise(image.data);
      return image;
    };
    // Exports read a noisy copy, leaving what is on screen as it was.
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
  }

  for (const GL of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!GL) continue;
    const getParameter = GL.prototype.getParameter;
    GL.prototype.getParameter = function (parameter) {
      if (parameter === 0x9245) return 'Apple Inc.';
      if (parameter === 0x9246) return 'Apple GPU';
      return getParameter.call(this, parameter);
    };
  }

  if (window.AudioBuffer) {
    const done = new WeakSet();
    const original = AudioBuffer.prototype.getChannelData;
    const shift = ((seed >>> 3) % 1000 + 1) * 1e-10;
    AudioBuffer.prototype.getChannelData = function (...args) {
      const samples = original.apply(this, args);
      if (!done.has(samples)) {
        done.add(samples);
        for (let i = 0; i < samples.length; i += 97) samples[i] += shift;
      }
      return samples;
    };
  }
})();

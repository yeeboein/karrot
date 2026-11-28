'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['state', 'focus-address', 'open-find', 'find-result', 'toast', 'toggle-panel', 'resizing'];

contextBridge.exposeInMainWorld('karrot', {
  on(channel, fn) {
    if (EVENTS.includes(channel)) ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
  action: (name, arg) => ipcRenderer.send('ui:action', name, arg),
  navigate: (input) => ipcRenderer.send('ui:navigate', input),
  moveTab: (id, before) => ipcRenderer.send('ui:move-tab', id, before),
  icon: (png) => ipcRenderer.send('ui:icon', png),
  bounds: (rect) => ipcRenderer.send('ui:bounds', rect),
  find: (text, forward, next) => ipcRenderer.send('ui:find', text, forward, next),
});

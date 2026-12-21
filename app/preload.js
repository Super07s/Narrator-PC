// A narrow bridge between Narrator's pages and the app. Pages only get the
// channels listed here; web/shim.js builds the chrome.* stand-in on top.

const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set(['port-open', 'port-msg', 'port-close', 'player-event', 'pick-event', 'app-cmd']);
const INVOKE = new Set(['storage-get', 'storage-set', 'storage-remove', 'storage-clear', 'runtime-message', 'open-url', 'app-info', 'hotkey-set']);
const ON = new Set(['storage-changed', 'port-msg', 'port-connect', 'port-disconnect', 'to-player', 'pick-data', 'glow-data', 'app-info']);

const roleArg = process.argv.find((a) => a.startsWith('--narrator-role='));

contextBridge.exposeInMainWorld('narratorHost', {
  role: roleArg ? roleArg.split('=')[1] : 'page',
  platform: process.platform,
  send(ch, data) {
    if (SEND.has(ch)) ipcRenderer.send(ch, data);
  },
  invoke(ch, data) {
    return INVOKE.has(ch) ? ipcRenderer.invoke(ch, data) : Promise.reject(new Error(`blocked: ${ch}`));
  },
  on(ch, cb) {
    if (ON.has(ch)) ipcRenderer.on(ch, (_e, data) => cb(data));
  },
});

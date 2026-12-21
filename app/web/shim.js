// The parts of the chrome.* extension API that Narrator's pages use, rebuilt
// on top of the app bridge, so the player, voice engine and settings page run
// unchanged outside the browser.
(() => {
  const host = window.narratorHost;
  if (!host) return;
  const ORIGIN = 'app://narrator/';

  const event = () => {
    const fns = new Set();
    return {
      addListener: (f) => fns.add(f),
      removeListener: (f) => fns.delete(f),
      hasListener: (f) => fns.has(f),
      fire: (...args) => {
        for (const f of [...fns]) {
          try {
            f(...args);
          } catch (e) {
            console.error(e);
          }
        }
      },
      get size() {
        return fns.size;
      },
    };
  };

  // Promise or callback, like Chrome.
  const dual = (p, cb) => {
    if (typeof cb === 'function') {
      p.then((v) => cb(v), () => cb(undefined));
      return undefined;
    }
    return p;
  };

  // ------------------------------------------------------------ storage ---
  const storageChanged = event();
  host.on('storage-changed', (changes) => storageChanged.fire(changes, 'local'));
  const local = {
    get: (keys, cb) => {
      if (typeof keys === 'function') {
        cb = keys;
        keys = null;
      }
      return dual(host.invoke('storage-get', keys === undefined ? null : keys), cb);
    },
    set: (obj, cb) => dual(host.invoke('storage-set', obj).then(() => undefined), cb),
    remove: (keys, cb) => dual(host.invoke('storage-remove', keys).then(() => undefined), cb),
    clear: (cb) => dual(host.invoke('storage-clear').then(() => undefined), cb),
  };

  // -------------------------------------------------------------- ports ---
  const ports = new Map();
  function makePort(id, name) {
    const port = {
      name,
      onMessage: event(),
      onDisconnect: event(),
      closed: false,
      postMessage(msg) {
        if (port.closed) throw new Error('Attempting to use a disconnected port object');
        host.send('port-msg', { id, msg });
      },
      disconnect() {
        if (port.closed) return;
        port.closed = true;
        ports.delete(id);
        host.send('port-close', { id });
      },
    };
    ports.set(id, port);
    return port;
  }
  host.on('port-msg', ({ id, msg }) => {
    const p = ports.get(id);
    if (p) p.onMessage.fire(msg, p);
  });
  host.on('port-disconnect', ({ id }) => {
    const p = ports.get(id);
    if (!p) return;
    p.closed = true;
    ports.delete(id);
    p.onDisconnect.fire(p);
  });

  const onConnect = event();
  const addConnect = onConnect.addListener;
  onConnect.addListener = (f) => {
    addConnect(f);
    host.send('app-cmd', { type: 'listening' });
  };
  host.on('port-connect', ({ id, name }) => onConnect.fire(makePort(id, name)));

  let seq = 0;
  const runtime = {
    id: 'narrator-app',
    lastError: undefined,
    getURL: (p) => ORIGIN + String(p || '').replace(/^\/+/, ''),
    sendMessage: (msg, cb) => dual(host.invoke('runtime-message', msg), cb),
    connect: (info = {}) => {
      const id = `${host.role}-${Date.now().toString(36)}-${++seq}`;
      const p = makePort(id, info.name || '');
      host.send('port-open', { id, name: info.name || '' });
      return p;
    },
    onConnect,
    onMessage: event(),
    onInstalled: event(),
    openOptionsPage: (cb) => dual(host.invoke('open-url', `${ORIGIN}options.html`), cb),
    getManifest: () => ({ name: 'Narrator', version: '1.0.0' }),
  };

  const tabs = {
    create: ({ url } = {}, cb) => dual(host.invoke('open-url', url), cb),
    query: (_q, cb) => dual(Promise.resolve([]), cb),
    sendMessage: () => Promise.reject(new Error('No tabs in the app')),
  };

  const api = { runtime, storage: { local, onChanged: storageChanged }, tabs };
  try {
    window.chrome = Object.assign(window.chrome || {}, api);
  } catch {
    Object.defineProperty(window, 'chrome', { value: api, configurable: true });
  }
  window.narratorApp = { platform: host.platform, role: host.role, invoke: host.invoke, on: host.on, send: host.send };

  // ------------------------------------------------------ player bridge ---
  // In the browser the player lives in an iframe and talks to the page with
  // postMessage. Here the "page" is the app, so those messages are passed on.
  if (host.role === 'player') {
    const UP = new Set(['ready', 'size', 'drag', 'dragEnd', 'highlight', 'close', 'pick']);
    window.addEventListener('message', (e) => {
      const m = e.data;
      if (e.source !== window || !m || m.ns !== 'narrator' || !UP.has(m.type)) return;
      host.send('player-event', m);
    });
    host.on('to-player', (m) => window.postMessage({ ns: 'narrator', ...m }, '*'));
  }
})();

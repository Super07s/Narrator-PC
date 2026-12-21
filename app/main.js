// Narrator for PC: the same player, voices and looks as the browser extension,
// working on any text on the screen.
//
// Windows:
//   engine   hidden page running the voice engine (Kokoro / Gemini / Grok) and playing audio
//   player   the floating player, always on top
//   pick     full-screen "pick text from the screen" layer (frozen screenshot + OCR)
//   glow     click-through layer that highlights the sentence and word on screen
//   settings the settings page

const path = require('path');
const fs = require('fs');
const os = require('os');
const {
  app, BrowserWindow, protocol, ipcMain, screen, desktopCapturer, globalShortcut,
  Tray, Menu, nativeImage, shell, clipboard, session,
} = require('electron');
const { Store } = require('./store');
const { Helper } = require('./helper');

const APP_DIR = __dirname;
const EXT_DIR = path.join(APP_DIR, 'ext');
const WEB_DIR = path.join(APP_DIR, 'web');
const PRELOAD = path.join(APP_DIR, 'preload.js');
const ORIGIN = 'app://narrator';
const TEST = process.env.NARRATOR_TEST === '1';

const DEFAULT_KEYS = { read: 'Control+Alt+R', pick: 'Control+Alt+S', play: 'Control+Alt+P' };
const LOOKS = [
  ['classic', 'Classic'],
  ['quest', 'Quest Log'],
  ['deck', 'Tape Deck'],
  ['expressive', 'Expressive'],
  ['dots', 'Dot Matrix'],
];

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
]);

if (!TEST && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.setAppUserModelId('Narrator.PC');
if (process.env.NARRATOR_USERDATA) app.setPath('userData', process.env.NARRATOR_USERDATA);

let store;
const helper = new Helper();
let engineWin = null;
let playerWin = null;
let settingsWin = null;
let pickWin = null;
let glowWin = null;
let tray = null;
let quitting = false;

// ------------------------------------------------------------ pages ---

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};
const captures = new Map(); // picture of the screen being picked from

function servePage() {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    if (u.hostname !== 'narrator') return new Response('Not found', { status: 404 });
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'player.html';
    const headers = {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-cache',
    };
    if (rel.startsWith('capture/')) {
      const buf = captures.get(rel.slice(8));
      if (!buf) return new Response('Gone', { status: 404 });
      return new Response(buf, { headers: { ...headers, 'content-type': 'image/png' } });
    }
    let base = EXT_DIR;
    if (rel.startsWith('app/')) {
      base = WEB_DIR;
      rel = rel.slice(4);
    }
    const file = path.resolve(base, rel);
    if (!file.startsWith(base + path.sep)) return new Response('Not found', { status: 404 });
    try {
      let body = await fs.promises.readFile(file);
      const ext = path.extname(file).toLowerCase();
      headers['content-type'] = MIME[ext] || 'application/octet-stream';
      if (ext === '.html') {
        body = Buffer.from(body.toString('utf8').replace(/<head>/i, '<head>\n<script src="/app/shim.js"></script>'));
        headers['content-security-policy'] = "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'";
      }
      return new Response(body, { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

// The Gemini and Grok voice services are called straight from the voice
// engine page, as in the extension. Let those two answer it.
function allowVoiceServices() {
  const urls = ['https://generativelanguage.googleapis.com/*', 'https://api.x.ai/*'];
  if (TEST && process.env.NARRATOR_TEST_CORS) urls.push(process.env.NARRATOR_TEST_CORS);
  session.defaultSession.webRequest.onHeadersReceived({ urls }, (d, cb) => {
    const h = {};
    for (const [k, v] of Object.entries(d.responseHeaders || {})) if (!/^access-control-/i.test(k)) h[k] = v;
    h['Access-Control-Allow-Origin'] = [ORIGIN];
    h['Access-Control-Allow-Headers'] = ['*'];
    h['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS'];
    h['Access-Control-Expose-Headers'] = ['*'];
    h['Cross-Origin-Resource-Policy'] = ['cross-origin'];
    if (d.method === 'OPTIONS') cb({ responseHeaders: h, statusLine: 'HTTP/1.1 204 No Content' });
    else cb({ responseHeaders: h });
  });
}

function guardNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openUrl(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(`${ORIGIN}/`)) return;
    e.preventDefault();
    openUrl(url);
  });
}

function openUrl(url) {
  url = String(url || '');
  if (url.startsWith(`${ORIGIN}/options.html`)) return openSettings(url.split('#')[1] || '');
  if (/^https:\/\//i.test(url)) shell.openExternal(url);
}

function web(role, extra = {}) {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    backgroundThrottling: false,
    additionalArguments: [`--narrator-role=${role}`],
    ...extra,
  };
}

// ----------------------------------------------------------- engine ---

let engineListening = null;
let engineHeard = null;

function createEngine() {
  engineListening = new Promise((res) => (engineHeard = res));
  engineWin = new BrowserWindow({
    show: false,
    width: 420,
    height: 320,
    title: 'Narrator voice engine',
    webPreferences: web('engine', { autoplayPolicy: 'no-user-gesture-required' }),
  });
  guardNavigation(engineWin);
  engineWin.loadURL(`${ORIGIN}/offscreen.html`);
  engineWin.webContents.on('render-process-gone', () => {
    closePortsOf(engineWin.webContents);
    if (!quitting) setTimeout(() => {
      try { engineWin.destroy(); } catch {}
      createEngine();
    }, 800);
  });
  engineWin.on('closed', () => {
    engineWin = null;
  });
}

function withTimeout(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

// Ports: the player's line to the voice engine, passed through here.
const ports = new Map();
function closePortsOf(wc) {
  for (const [id, p] of ports) {
    if (p.a !== wc && p.b !== wc) continue;
    ports.delete(id);
    const other = p.a === wc ? p.b : p.a;
    if (other && !other.isDestroyed()) other.send('port-disconnect', { id });
  }
}
const watched = new WeakSet();
function watch(wc) {
  if (watched.has(wc)) return;
  watched.add(wc);
  wc.on('destroyed', () => closePortsOf(wc));
  wc.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) closePortsOf(wc);
  });
}

ipcMain.on('port-open', async (e, { id, name }) => {
  const a = e.sender;
  watch(a);
  ports.set(id, { a, b: null, queue: [] });
  try {
    if (!engineWin) createEngine();
    await withTimeout(engineListening, 60000, 'engine');
  } catch {
    ports.delete(id);
    if (!a.isDestroyed()) a.send('port-disconnect', { id });
    return;
  }
  const p = ports.get(id);
  if (!p) return;
  p.b = engineWin.webContents;
  watch(p.b);
  p.b.send('port-connect', { id, name });
  for (const msg of p.queue) p.b.send('port-msg', { id, msg });
  p.queue = null;
});
ipcMain.on('port-msg', (e, { id, msg }) => {
  const p = ports.get(id);
  if (!p) return;
  if (e.sender === p.a) {
    if (p.b) p.b.send('port-msg', { id, msg });
    else p.queue.push(msg);
  } else if (e.sender === p.b && !p.a.isDestroyed()) p.a.send('port-msg', { id, msg });
});
ipcMain.on('port-close', (e, { id }) => {
  const p = ports.get(id);
  if (!p) return;
  ports.delete(id);
  const other = e.sender === p.a ? p.b : p.a;
  if (other && !other.isDestroyed()) other.send('port-disconnect', { id });
});

ipcMain.on('app-cmd', (e, m) => {
  if (m?.type === 'listening' && engineWin && e.sender === engineWin.webContents) engineHeard();
  if (m?.type === 'startup') setStartup(!!m.on);
  if (m?.type === 'pickFromSettings') startPick();
});

ipcMain.handle('runtime-message', async (_e, msg) => {
  if (msg?.type === 'ensureOffscreen') {
    try {
      if (!engineWin) createEngine();
      await withTimeout(engineListening, 60000, 'timeout');
      return { ok: true };
    } catch {
      return { ok: false, error: 'The voice engine could not start.' };
    }
  }
  return undefined;
});

// ---------------------------------------------------------- storage ---

ipcMain.handle('storage-get', (_e, keys) => store.get(keys));
ipcMain.handle('storage-set', (_e, obj) => store.set(obj));
ipcMain.handle('storage-remove', (_e, keys) => store.remove(keys));
ipcMain.handle('storage-clear', () => store.clear());
ipcMain.handle('open-url', (_e, url) => openUrl(url));

function broadcast(ch, data) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(ch, data);
}

// ----------------------------------------------------------- player ---

let playerReady = false;
let outbox = [];
let playerSize = { w: 380, h: 233 };
let hasDoc = false;

function createPlayer() {
  playerWin = new BrowserWindow({
    width: playerSize.w,
    height: playerSize.h,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Narrator',
    icon: iconPath(),
    webPreferences: web('player'),
  });
  playerWin.setAlwaysOnTop(true, 'screen-saver');
  guardNavigation(playerWin);
  playerWin.webContents.on('did-start-loading', () => {
    playerReady = false;
  });
  playerWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      hidePlayer();
    }
  });
  playerWin.loadURL(`${ORIGIN}/player.html`);
}

function toPlayer(msg) {
  if (playerReady && playerWin && !playerWin.isDestroyed()) playerWin.webContents.send('to-player', msg);
  else outbox.push(msg);
}

function workAreaFor(pt) {
  return screen.getDisplayNearestPoint(pt).workArea;
}

function placePlayerFresh() {
  const saved = store.get('appPlayerPos').appPlayerPos;
  let d = screen.getPrimaryDisplay();
  if (saved) {
    d = screen.getAllDisplays().find((x) => x.id === saved.display) || d;
  }
  const wa = d.workArea;
  const right = saved ? saved.right : 24;
  const bottom = saved ? saved.bottom : 24;
  const { w, h } = playerSize;
  const x = Math.round(Math.min(Math.max(wa.x, wa.x + wa.width - right - w), wa.x + wa.width - w));
  const y = Math.round(Math.min(Math.max(wa.y, wa.y + wa.height - bottom - h), wa.y + wa.height - h));
  playerWin.setBounds({ x, y, width: w, height: h });
}

function showPlayer() {
  if (!playerWin || playerWin.isDestroyed()) createPlayer();
  if (!playerWin.isVisible()) {
    placePlayerFresh();
    playerWin.showInactive();
    playerWin.setAlwaysOnTop(true, 'screen-saver');
  } else playerWin.moveTop();
}

function hidePlayer() {
  hideGlow();
  if (playerWin && !playerWin.isDestroyed()) playerWin.hide();
}

function resizePlayer(w, h) {
  w = Math.max(40, Math.round(w));
  h = Math.max(40, Math.round(h));
  playerSize = { w, h };
  if (!playerWin.isVisible()) return;
  // keep the bottom-right corner where it is, like the extension
  const b = playerWin.getBounds();
  const wa = workAreaFor({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  let x = b.x + b.width - w;
  let y = b.y + b.height - h;
  x = Math.min(Math.max(x, wa.x), wa.x + wa.width - w);
  y = Math.min(Math.max(y, wa.y), wa.y + wa.height - h);
  playerWin.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: h });
}

let dragBounds = null;
function dragPlayer(dx, dy) {
  if (!dragBounds) dragBounds = playerWin.getBounds();
  dragBounds.x += dx;
  dragBounds.y += dy;
  const all = screen.getAllDisplays().map((d) => d.bounds);
  const left = Math.min(...all.map((r) => r.x));
  const top = Math.min(...all.map((r) => r.y));
  const right = Math.max(...all.map((r) => r.x + r.width));
  const bottom = Math.max(...all.map((r) => r.y + r.height));
  const x = Math.min(Math.max(dragBounds.x, left), right - dragBounds.width);
  const y = Math.min(Math.max(dragBounds.y, top), bottom - dragBounds.height);
  playerWin.setBounds({ x: Math.round(x), y: Math.round(y), width: dragBounds.width, height: dragBounds.height });
}

function endDrag() {
  dragBounds = null;
  const b = playerWin.getBounds();
  const d = screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const wa = d.workArea;
  store.set({ appPlayerPos: { display: d.id, right: wa.x + wa.width - (b.x + b.width), bottom: wa.y + wa.height - (b.y + b.height) } });
}

ipcMain.on('player-event', (e, m) => {
  if (!playerWin || e.sender !== playerWin.webContents) return;
  switch (m.type) {
    case 'ready':
      playerReady = true;
      for (const msg of outbox) playerWin.webContents.send('to-player', msg);
      outbox = [];
      if (!hasDoc) toPlayer({ type: 'hint', html: hintHtml() });
      break;
    case 'size':
      resizePlayer(m.w, m.h);
      break;
    case 'drag':
      dragPlayer(m.dx, m.dy);
      break;
    case 'dragEnd':
      endDrag();
      break;
    case 'highlight':
      paintGlow(m);
      break;
    case 'close':
      hidePlayer();
      break;
    case 'pick':
      startPick();
      break;
  }
});

function keyLabel(acc) {
  return String(acc || '')
    .split('+')
    .map((k) => ({ Control: 'Ctrl', CommandOrControl: 'Ctrl', CmdOrCtrl: 'Ctrl', Super: 'Win', Meta: 'Win' })[k] || k)
    .join(' ');
}
function keys() {
  return { ...DEFAULT_KEYS, ...(store.get('appHotkeys').appHotkeys || {}) };
}
function hintHtml() {
  const k = keys();
  const r = k.read ? ` and press <b>${keyLabel(k.read)}</b>` : '';
  const s = k.pick ? ` with <b>${keyLabel(k.pick)}</b>` : '';
  return `Select text in any app${r}, or pick it off the screen${s}.`;
}

let docSeq = 0;
function readText(text, source) {
  text = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return false;
  hasDoc = true;
  current = source || { kind: 'text' };
  if (current.kind !== 'screen') hideGlow();
  showPlayer();
  toPlayer({ type: 'load', text, docId: `pc${Date.now()}-${++docSeq}` });
  return true;
}

function notice(text, opts = {}) {
  showPlayer();
  toPlayer({ type: 'notice', text, ...opts });
}

// ------------------------------------------------- reading a selection ---

let grabbing = false;
async function readSelection() {
  if (grabbing || pickWin) return;
  grabbing = true;
  try {
    await helper.call('waitKeys', { ms: 1500 }, 4000).catch(() => {});
    let text = '';
    try {
      const sel = await helper.call('selection', { ms: 1200 }, 4000);
      text = (sel.text || '').trim();
    } catch {}
    if (!text) text = await copySelection();
    if (!readText(text, { kind: 'text' })) {
      const k = keys();
      notice(`Nothing was selected. Select some text first${k.pick ? `, or press ${keyLabel(k.pick)} to pick it off the screen` : ''}.`, { pick: true });
    }
  } catch (e) {
    notice(`Couldn't read the selection (${e.message}).`, { pick: true, kind: 'error' });
  } finally {
    grabbing = false;
  }
}

// Ctrl+C, read, then put back what was on the clipboard before.
async function copySelection() {
  const saved = {};
  try {
    const formats = clipboard.availableFormats();
    saved.text = clipboard.readText();
    if (formats.some((f) => /html/i.test(f))) saved.html = clipboard.readHTML();
    if (formats.some((f) => /rtf/i.test(f))) saved.rtf = clipboard.readRTF();
    if (formats.some((f) => /image/i.test(f))) {
      const img = clipboard.readImage();
      if (!img.isEmpty()) saved.image = img;
    }
  } catch {}
  let text = '';
  try {
    const r = await helper.call('copy', { ms: 600 }, 4000);
    if (r.copied) text = clipboard.readText();
  } catch {}
  try {
    const out = {};
    for (const k of ['text', 'html', 'rtf', 'image']) if (saved[k]) out[k] = saved[k];
    if (Object.keys(out).length) clipboard.write(out);
    else clipboard.clear();
  } catch {}
  return text.trim();
}

function readClipboard() {
  if (!readText(clipboard.readText(), { kind: 'text' })) notice('There is no text on the clipboard. Copy some text first.');
}

// -------------------------------------------- picking off the screen ---

let pick = null; // { display, sf, words, lines, png, id }
let current = { kind: 'text' };

async function startPick() {
  if (pickWin || grabbing) return;
  const pt = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(pt);
  const sf = display.scaleFactor || 1;
  const size = { width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };

  // keep Narrator's own windows out of the picture
  const playerShown = playerWin && playerWin.isVisible();
  hideGlow();
  if (playerShown) playerWin.setOpacity(0);
  await new Promise((r) => setTimeout(r, playerShown ? 90 : 10));
  let img;
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    img = src?.thumbnail;
  } catch (e) {
    console.error('[Narrator] capture failed', e);
  }
  if (playerShown) playerWin.setOpacity(1);
  if (!img || img.isEmpty()) {
    notice("Couldn't take a picture of the screen to pick from.", { kind: 'error' });
    return;
  }

  const id = `${Date.now().toString(36)}`;
  const png = img.toPNG();
  captures.clear();
  captures.set(`${id}.png`, png);
  const imgSize = img.getSize();
  pick = { id, display, imgW: imgSize.width, imgH: imgSize.height, words: null, lines: null, ocr: null };

  pickWin = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    enableLargerThanScreen: true,
    backgroundColor: '#000000',
    title: 'Pick text to read',
    webPreferences: web('pick'),
  });
  pickWin.setAlwaysOnTop(true, 'screen-saver');
  guardNavigation(pickWin);
  pickWin.on('closed', () => {
    pickWin = null;
  });
  pickWin.once('ready-to-show', () => {
    pickWin.setBounds(display.bounds);
    pickWin.show();
    pickWin.focus();
  });
  pickWin.loadURL(`${ORIGIN}/app/pick.html`);
  runOcr(pick, png);
}

async function runOcr(p, png) {
  const file = path.join(os.tmpdir(), `narrator-pick-${p.id}.png`);
  let result;
  try {
    let scale = 1;
    let data = png;
    fs.writeFileSync(file, data);
    result = await helper.call('ocr', { file }, 30000);
    if (result.tooBig && result.max) {
      // Windows' text recognition has a size limit: shrink the picture to fit.
      scale = Math.min(result.max / p.imgW, result.max / p.imgH) * 0.98;
      const small = nativeImage.createFromBuffer(png).resize({ width: Math.floor(p.imgW * scale), quality: 'best' });
      fs.writeFileSync(file, small.toPNG());
      result = await helper.call('ocr', { file }, 30000);
    }
    const words = [];
    const lines = [];
    (result.lines || []).forEach((l, li) => {
      const ids = [];
      for (const w of l.words || []) {
        if (!w.t) continue;
        ids.push(words.length);
        words.push({ t: String(w.t), x: w.x / scale, y: w.y / scale, w: w.w / scale, h: w.h / scale, line: li });
      }
      if (ids.length) lines.push(ids);
    });
    p.words = words;
    p.lines = lines;
    p.ocr = { ok: true, lang: result.lang };
  } catch (e) {
    p.ocr = { ok: false, error: /no-ocr-language/.test(e.message) ? 'nolang' : e.message };
  } finally {
    fs.promises.unlink(file).catch(() => {});
  }
  if (pick === p) sendPick();
}

function sendPick() {
  if (!pickWin || !pick || !pickReady) return;
  pickWin.webContents.send('pick-data', {
    image: `${ORIGIN}/capture/${pick.id}.png`,
    imgW: pick.imgW,
    imgH: pick.imgH,
    words: pick.words,
    lines: pick.lines,
    ocr: pick.ocr,
    keys: keys(),
  });
}

let pickReady = false;
ipcMain.on('pick-event', (e, m) => {
  if (!pickWin || e.sender !== pickWin.webContents) return;
  if (m.type === 'ready') {
    pickReady = true;
    sendPick();
    return;
  }
  if (m.type === 'cancel') {
    endPick();
    return;
  }
  if (m.type === 'done') {
    const p = pick;
    endPick();
    if (!p || !p.words) return;
    const ids = (m.ids || []).filter((i) => Number.isInteger(i) && p.words[i]);
    if (!ids.length) return;
    const built = compose(p.words, ids);
    readText(built.text, { kind: 'screen', display: p.display, imgW: p.imgW, imgH: p.imgH, words: p.words, map: built.map });
  }
});

function endPick() {
  pickReady = false;
  const w = pickWin;
  pickWin = null;
  if (w && !w.isDestroyed()) w.destroy();
  if (!TEST) captures.clear();
}

// Words in reading order -> text, keeping where each word sits in it.
function compose(words, ids) {
  let text = '';
  const map = [];
  let prev = null;
  for (const id of ids) {
    const w = words[id];
    if (prev) {
      let sep = ' ';
      if (w.line !== prev.line) {
        const lh = Math.max(prev.h, w.h, 1);
        const gap = w.y - (prev.y + prev.h);
        if (gap > lh * 1.1) sep = '\n';
        if (/\p{L}-$/u.test(prev.t) && /^\p{Ll}/u.test(w.t)) {
          // a word broken across lines: "re-" + "member"
          text = text.slice(0, -1);
          map[map.length - 1].b -= 1;
          sep = '';
        }
      }
      text += sep;
    }
    const a = text.length;
    text += w.t;
    map.push({ a, b: text.length, id });
    prev = w;
  }
  return { text, map };
}

// ------------------------------------------------- highlight on screen ---

function glowOn() {
  const v = store.get('appGlow').appGlow;
  return v !== false;
}

function ensureGlow(display) {
  if (glowWin && !glowWin.isDestroyed() && glowWin.displayId === display.id) return glowWin;
  hideGlow(true);
  glowWin = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    title: 'Narrator highlight',
    webPreferences: web('glow'),
  });
  glowWin.displayId = display.id;
  glowWin.setIgnoreMouseEvents(true);
  glowWin.setAlwaysOnTop(true, 'screen-saver');
  guardNavigation(glowWin);
  glowWin.loadURL(`${ORIGIN}/app/glow.html`);
  const made = glowWin;
  made.on('closed', () => {
    if (glowWin === made) glowWin = null;
  });
  return made;
}

function hideGlow(destroy = false) {
  if (!glowWin || glowWin.isDestroyed()) return;
  if (destroy) {
    glowWin.destroy();
    glowWin = null;
    return;
  }
  glowWin.webContents.send('glow-data', { clear: true });
  glowWin.hide();
}

function paintGlow(m) {
  if (current.kind !== 'screen' || !glowOn()) return;
  if (!m.s && !m.w) {
    hideGlow();
    return;
  }
  const c = current;
  const k = c.display.bounds.width / c.imgW; // picture pixels -> screen points
  const box = (w) => ({ x: w.x * k, y: w.y * k, w: w.w * k, h: w.h * k });
  const over = (r, e) => r && e.a < r[1] && e.b > r[0];
  const lineRects = [];
  if (m.s) {
    const byLine = new Map();
    for (const e of c.map) {
      if (!over(m.s, e)) continue;
      const w = c.words[e.id];
      const r = box(w);
      const cur = byLine.get(w.line);
      if (!cur) byLine.set(w.line, { ...r });
      else {
        const x1 = Math.max(cur.x + cur.w, r.x + r.w);
        const y1 = Math.max(cur.y + cur.h, r.y + r.h);
        cur.x = Math.min(cur.x, r.x);
        cur.y = Math.min(cur.y, r.y);
        cur.w = x1 - cur.x;
        cur.h = y1 - cur.y;
      }
    }
    lineRects.push(...byLine.values());
  }
  const wordRects = m.w ? c.map.filter((e) => over(m.w, e)).map((e) => box(c.words[e.id])) : [];
  const win = ensureGlow(c.display);
  const send = () => win.webContents.send('glow-data', { lines: lineRects, words: wordRects });
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
  if (!win.isVisible()) win.showInactive();
}

// ------------------------------------------------------------ settings ---

function openSettings(part = '') {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (part) settingsWin.loadURL(`${ORIGIN}/options.html#${part}`);
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 820,
    height: 900,
    minWidth: 560,
    minHeight: 480,
    title: 'Narrator settings',
    backgroundColor: '#14171f',
    autoHideMenuBar: true,
    icon: iconPath(),
    show: false,
    webPreferences: web('settings'),
  });
  settingsWin.setMenu(null);
  guardNavigation(settingsWin);
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => {
    settingsWin = null;
  });
  settingsWin.loadURL(`${ORIGIN}/options.html${part ? `#${part}` : ''}`);
}

function appInfo() {
  let startup = false;
  try {
    startup = app.getLoginItemSettings().openAtLogin;
  } catch {}
  return {
    keys: keys(),
    defaults: DEFAULT_KEYS,
    failed: hotkeyFailed,
    glow: glowOn(),
    startup,
    version: app.getVersion(),
    platform: process.platform,
  };
}
ipcMain.handle('app-info', () => appInfo());

ipcMain.handle('hotkey-set', (_e, { name, accel }) => {
  if (!(name in DEFAULT_KEYS)) return { ok: false, error: 'unknown' };
  const all = keys();
  accel = String(accel || '');
  if (accel && Object.entries(all).some(([k, v]) => k !== name && v === accel)) return { ok: false, error: 'Narrator already uses that for something else.' };
  if (accel) {
    const old = all[name];
    if (old) globalShortcut.unregister(old);
    let ok = false;
    try {
      ok = globalShortcut.register(accel, () => runHotkey(name));
    } catch {
      ok = false;
    }
    if (!ok) {
      if (old) registerHotkeys();
      return { ok: false, error: 'Another app is already using those keys. Try a different combination.' };
    }
  }
  store.set({ appHotkeys: { ...all, [name]: accel } });
  registerHotkeys();
  return { ok: true, info: appInfo() };
});

function setStartup(on) {
  try {
    app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  } catch {}
  broadcast('app-info', appInfo());
  buildTray();
}

// -------------------------------------------------------------- hotkeys ---

let hotkeyFailed = [];
function runHotkey(name) {
  if (name === 'read') readSelection();
  else if (name === 'pick') startPick();
  else if (name === 'play') {
    if (!hasDoc) return readSelection();
    showPlayer();
    toPlayer({ type: 'toggle' });
  }
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  hotkeyFailed = [];
  for (const [name, accel] of Object.entries(keys())) {
    if (!accel) continue;
    let ok = false;
    try {
      ok = globalShortcut.register(accel, () => runHotkey(name));
    } catch {
      ok = false;
    }
    if (!ok) hotkeyFailed.push(name);
  }
  broadcast('app-info', appInfo());
  buildTray();
}

// ----------------------------------------------------------------- tray ---

function iconPath() {
  return path.join(APP_DIR, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
}

function buildTray() {
  if (!tray) return;
  const s = store.get(['provider', 'theme']);
  const provider = ['gemini', 'grok'].includes(s.provider) ? s.provider : 'kokoro';
  const theme = s.theme || 'classic';
  const k = keys();
  const acc = (a) => (a ? { accelerator: a, registerAccelerator: false } : {});
  let startup = false;
  try {
    startup = app.getLoginItemSettings().openAtLogin;
  } catch {}
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Read selected text', ...acc(k.read), click: () => setTimeout(readSelection, 150) },
      { label: 'Pick text from the screen', ...acc(k.pick), click: () => setTimeout(startPick, 250) },
      { label: 'Read what I copied', click: readClipboard },
      { label: 'Play or pause', ...acc(k.play), click: () => runHotkey('play') },
      { label: 'Show the player', click: showPlayer },
      { type: 'separator' },
      {
        label: 'Voice',
        submenu: [
          ['kokoro', 'Free voice (on this PC)'],
          ['gemini', 'Gemini'],
          ['grok', 'Grok'],
        ].map(([v, label]) => ({ label, type: 'radio', checked: provider === v, click: () => store.set({ provider: v }) })),
      },
      {
        label: 'Look',
        submenu: LOOKS.map(([v, label]) => ({ label, type: 'radio', checked: theme === v, click: () => store.set({ theme: v }) })),
      },
      { label: 'Highlight words on the screen', type: 'checkbox', checked: glowOn(), click: (i) => store.set({ appGlow: i.checked }) },
      { type: 'separator' },
      { label: 'Settings', click: () => openSettings() },
      { label: 'Start with Windows', type: 'checkbox', checked: startup, click: (i) => setStartup(i.checked) },
      { type: 'separator' },
      { label: 'Quit Narrator', click: quit },
    ]),
  );
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(APP_DIR, 'build', process.platform === 'win32' ? 'icon.ico' : 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('Narrator');
  tray.on('click', () => {
    if (playerWin?.isVisible()) hidePlayer();
    else showPlayer();
  });
  buildTray();
}

function quit() {
  quitting = true;
  app.quit();
}

// ---------------------------------------------------------------- start ---

app.on('second-instance', () => showPlayer());
app.on('window-all-closed', () => {}); // lives in the tray
app.on('before-quit', () => {
  quitting = true;
  try {
    store?.saveNow();
  } catch {}
  globalShortcut.unregisterAll();
  helper.stop();
});

app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'settings.json'));
  store.onChange((changes) => {
    broadcast('storage-changed', changes);
    if ('provider' in changes || 'theme' in changes || 'appGlow' in changes) buildTray();
    if ('appGlow' in changes && changes.appGlow.newValue === false) hideGlow();
    if ('appHotkeys' in changes) broadcast('app-info', appInfo());
  });
  servePage();
  allowVoiceServices();
  createEngine();
  createPlayer();
  createTray();
  registerHotkeys();
  helper.start();
  if (!process.argv.includes('--hidden')) showPlayer();
  if (TEST) global.__narrator = { readText, startPick, readSelection, readClipboard, openSettings, toPlayer, store: () => store, state: () => ({ current, pick, hasDoc, glow: !!glowWin && !glowWin.isDestroyed() && glowWin.isVisible() }), wins: () => ({ playerWin, engineWin, pickWin, glowWin, settingsWin }), compose };
});

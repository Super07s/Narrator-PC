// Turns the extension's settings page into the PC app's: shortcuts that work
// in every app, the on-screen highlight, and starting with Windows.
const app = window.narratorApp;
const $ = (id) => document.getElementById(id);

const NAMES = {
  read: 'Read the text you selected, in any app',
  pick: 'Pick text off the screen: click the first word, then the last, or drag a box',
  play: 'Play or pause',
};

// Browser-only reading options don't apply here.
for (const id of ['showButton', 'follow', 'clickJump']) {
  const label = $(id)?.closest('label');
  if (label) label.hidden = true;
}
const readNote = $('read-h')?.closest('section')?.querySelector('.note');
if (readNote) readNote.hidden = true;

const keysSec = $('keys-h')?.closest('section');
keysSec.id = 'shortcuts-pc';
keysSec.innerHTML = `
  <h2 id="keys-h">Shortcuts</h2>
  <p class="note app-lead">These work in every app. To change one, click it and press the new keys.</p>
  <dl class="keys app-keys">
    ${Object.entries(NAMES)
      .map(([k, d]) => `<div><dt><button type="button" class="keycap" data-name="${k}" aria-describedby="kd-${k}"></button></dt><dd id="kd-${k}">${d}</dd></div>`)
      .join('')}
    <div><dt><kbd>Space</kbd></dt><dd>Play or pause, in the player</dd></div>
    <div><dt><kbd>←</kbd><kbd>→</kbd></dt><dd>Skip sentences, in the player</dd></div>
  </dl>
  <p class="note app-warn" id="keyNote" role="status" hidden></p>
  <button type="button" class="link" id="resetKeys">Go back to the usual keys</button>
  <button type="button" id="shortcuts" hidden></button>
`;

const pcSec = document.createElement('section');
pcSec.className = 'block';
pcSec.setAttribute('aria-labelledby', 'pc-h');
pcSec.innerHTML = `
  <h2 id="pc-h">On your PC</h2>
  <label class="toggle"><input type="checkbox" id="appGlow"><span class="sw" aria-hidden="true"></span><span>Highlight the sentence and word on the screen when I pick text</span></label>
  <label class="toggle"><input type="checkbox" id="appStartup"><span class="sw" aria-hidden="true"></span><span>Start Narrator when Windows starts</span></label>
  <p class="note">Narrator sits by the clock on the taskbar. Right-click its icon to read, pick text, change the voice or look, or quit. If the icon is hidden, it's under the <b>^</b> arrow.</p>
  <p class="note">Reading what you select works in most apps. When an app won't share its selection, Narrator copies it for you and puts your clipboard back. For games, pictures and sites that block selecting, use <b>Pick text off the screen</b>.</p>
`;
keysSec.before(pcSec);

let info = null;
let recording = null;

function label(acc) {
  if (!acc) return ['Off'];
  return acc.split('+').map((p) => ({ Control: 'Ctrl', CommandOrControl: 'Ctrl', Super: 'Win', Meta: 'Win', Up: '↑', Down: '↓', Left: '←', Right: '→' })[p] || p);
}

function render() {
  if (!info) return;
  document.querySelectorAll('.keycap').forEach((b) => {
    const name = b.dataset.name;
    if (recording === name) {
      b.innerHTML = '<span class="rec">Press the keys…</span>';
      b.classList.add('recording');
      return;
    }
    b.classList.remove('recording');
    b.innerHTML = label(info.keys[name]).map((p) => `<kbd>${p}</kbd>`).join('');
    b.classList.toggle('off', !info.keys[name]);
    b.classList.toggle('bad', info.failed.includes(name));
    b.title = info.failed.includes(name) ? 'Another app is using these keys, so this shortcut is off. Click to pick others.' : 'Click to change';
  });
  const bad = info.failed.filter((n) => info.keys[n]);
  if (bad.length && !recording) note(`Another app already uses ${bad.map((n) => label(info.keys[n]).join('+')).join(' and ')}, so ${bad.length > 1 ? 'those shortcuts are' : 'that shortcut is'} off. Click ${bad.length > 1 ? 'them' : 'it'} to choose other keys.`);
  $('appGlow').checked = info.glow;
  $('appStartup').checked = info.startup;
}

function note(text) {
  const n = $('keyNote');
  n.textContent = text || '';
  n.hidden = !text;
}

const CODE = {
  Space: 'Space', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backquote: '`', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', Enter: 'Enter', Tab: 'Tab',
};
function keyOf(e) {
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  if (/^Numpad\d$/.test(e.code)) return `num${e.code.slice(6)}`;
  if (/^F\d{1,2}$/.test(e.code)) return e.code;
  return CODE[e.code] || null;
}

async function save(name, accel) {
  const r = await app.invoke('hotkey-set', { name, accel });
  recording = null;
  if (r?.ok) {
    info = r.info;
    note('');
  } else note(r?.error || "Those keys didn't work. Try a different combination.");
  render();
}

addEventListener(
  'keydown',
  (e) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (['Control', 'Alt', 'Shift', 'Meta', 'OS'].includes(e.key)) return;
    const name = recording;
    if (e.key === 'Escape') {
      recording = null;
      note('');
      return render();
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.metaKey) return save(name, '');
    const key = keyOf(e);
    if (!key) return note("Narrator can't use that key. Try a letter, number or F key.");
    const mods = [];
    if (e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    const fkey = /^F\d+$/.test(key);
    if (!fkey && !mods.some((m) => m !== 'Shift')) return note('Hold Ctrl, Alt or the Windows key too, so the shortcut doesn\u2019t get in the way of typing.');
    save(name, [...mods, key].join('+'));
  },
  true,
);

keysSec.addEventListener('click', (e) => {
  const b = e.target.closest('.keycap');
  if (!b) return;
  recording = recording === b.dataset.name ? null : b.dataset.name;
  note(recording ? 'Press the new keys. Esc keeps the old ones; Backspace turns this shortcut off.' : '');
  render();
});
$('resetKeys').addEventListener('click', async () => {
  for (const [name, accel] of Object.entries(info.defaults)) await app.invoke('hotkey-set', { name, accel });
  info = await app.invoke('app-info');
  note('');
  render();
});
$('appGlow').addEventListener('change', (e) => chrome.storage.local.set({ appGlow: e.target.checked }));
$('appStartup').addEventListener('change', (e) => app.send('app-cmd', { type: 'startup', on: e.target.checked }));

app.on('app-info', (i) => {
  info = i;
  render();
});
app.invoke('app-info').then((i) => {
  info = i;
  render();
});

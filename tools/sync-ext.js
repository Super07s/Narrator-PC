// For maintainers: copies the Narrator browser extension's player, voice engine
// and settings page into app/ext and makes the few changes the app needs.
// Usage: node tools/sync-ext.js <path to the extension folder>
const fs = require('fs');
const path = require('path');

const SRC = process.argv[2];
if (!SRC) {
  console.error('Usage: node tools/sync-ext.js <path to the extension folder>');
  process.exit(1);
}
const DST = path.join(__dirname, '..', 'app', 'ext');

const FILES = [
  'player.html', 'player.css', 'player.js', 'themes.css',
  'offscreen.html', 'offscreen.js',
  'gemini.js', 'xai.js', 'spend.js', 'spend.css',
  'options.html', 'options.css', 'options.js',
];
const DIRS = ['fonts', 'icons', 'ort'];

function patch(file, text, pairs) {
  for (const [a, b] of pairs) {
    if (!text.includes(a)) throw new Error(`${file}: patch target not found: ${a.slice(0, 80)}`);
    text = text.replace(a, b);
  }
  return text;
}

fs.rmSync(DST, { recursive: true, force: true });
fs.mkdirSync(DST, { recursive: true });
for (const d of DIRS) fs.cpSync(path.join(SRC, d), path.join(DST, d), { recursive: true });

for (const f of FILES) {
  let t = fs.readFileSync(path.join(SRC, f), f.endsWith('.js') && f === 'offscreen.js' ? null : 'utf8');
  if (f === 'player.js') {
    t = patch(f, t, [
      [
        "    case 'toggle':\n      togglePlay();\n      break;\n",
        "    case 'toggle':\n      togglePlay();\n      break;\n" +
          "    case 'hint':\n      if (!doc) showHint(String(m.html || ''));\n      break;\n" +
          "    case 'notice':\n      showNotice(String(m.text || ''), m.pick ? [{ label: 'Pick from the screen', run: () => toParent({ type: 'pick' }) }] : [], m.kind || 'info');\n      break;\n",
      ],
      ["showHint('Highlight text on the page, then select <b>Read</b>.');", "showHint('Select text in any app and press <b>Ctrl Alt R</b>, or pick it off the screen with <b>Ctrl Alt S</b>.');"],
    ]);
  }
  if (f === 'player.html') {
    t = patch(f, t, [['title="Pick other text on the page to read (Alt+Shift+S)"', 'title="Pick text from the screen"']]);
  }
  if (f === 'options.html') {
    if (!t.includes('stored only in this browser')) throw new Error('options.html: privacy text not found');
    t = t.split('stored only in this browser').join('stored only on this PC (locked to your Windows account)');
    t = patch(f, t, [
      ['<script type="module" src="options.js"></script>', '<script type="module" src="options.js"></script>\n<link rel="stylesheet" href="app/appsettings.css">\n<script type="module" src="app/appsettings.js"></script>'],
    ]);
  }
  fs.writeFileSync(path.join(DST, f), t);
}
console.log('synced', FILES.length, 'files and', DIRS.join(', '));

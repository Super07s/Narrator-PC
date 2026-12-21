// End-to-end check of the PC app on Linux (Xvfb) with a stand-in Windows helper.
const { _electron } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const os = require('os');

const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'nrpc-'));
const OCR = path.join(UD, 'ocr.json');
fs.writeFileSync(path.join(UD, 'settings.json'), JSON.stringify({ engineMode: 'mock', provider: 'kokoro', theme: process.env.LOOK || 'classic' }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(step);
  }
  return null;
}

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron'),
    args: ['--no-sandbox', '--disable-gpu', path.join(__dirname, '..', 'app')],
    env: { ...process.env, NARRATOR_TEST: '1', NARRATOR_USERDATA: UD, NARRATOR_FAKE_OCR: OCR, NARRATOR_FAKE_HELPER: '1' },
  });
  app.process().stderr.on('data', (d) => {
    const s = String(d);
    if (/error|Error|exception/i.test(s) && !/dbus|Gtk|libva|viz|gpu|GPU|StatusNotifier|ozone|Fontconfig|vaapi|sandbox|gl_|GLES|angle|egl|Vulkan/i.test(s)) console.log('[stderr]', s.trim().slice(0, 300));
  });
  const seen = new Set();
  const page = async (pred) => {
    const w = await until(async () => app.windows().find((w) => !seen.has(w) && !w.isClosed() && pred(w.url())));
    if (w && /pick\.html/.test(w.url())) seen.add(w);
    return w;
  };

  const player = await page((u) => u.endsWith('/player.html'));
  player.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log('[player]', m.text().slice(0, 200)));
  const engine = await page((u) => u.endsWith('/offscreen.html'));
  engine.on('console', (m) => (m.type() === 'error') && console.log('[engine]', m.text().slice(0, 200)));
  await player.waitForLoadState('load');
  await sleep(1200);
  const pb = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ t: w.getTitle(), v: w.isVisible(), b: w.getBounds() })));
  console.log('windows at start:', JSON.stringify(pb));
  console.log('player hint:', await player.evaluate(() => document.getElementById('now').innerText));
  await player.screenshot({ path: `${OUT}/p_start.png` });

  // 1. read plain text
  await app.evaluate(() => global.__narrator.readText('The lantern flickered. Somewhere below, a door creaked open and footsteps came up the stairs.', { kind: 'text' }));
  const playing = await until(() => player.evaluate(() => window.__narratorState().clock.playing), 20000);
  console.log('plain text playing:', !!playing, '| units:', await player.evaluate(() => window.__narratorState().units));
  await sleep(1500);
  await player.screenshot({ path: `${OUT}/p_reading.png` });
  const st = await player.evaluate(() => ({ cur: window.__narratorState().cur, engine: window.__narratorState().engine.state }));
  console.log('player cur:', JSON.stringify(st));

  // 2. storage round trip + theme change reaches the player
  await app.evaluate(() => global.__narrator.store().set({ theme: 'quest' }));
  await sleep(500);
  console.log('player theme after change:', await player.evaluate(() => document.documentElement.dataset.theme));

  // 3. pick from the screen: show a chat page full screen, then pick from it
  await app.evaluate(({ BrowserWindow, screen }, file) => {
    const d = screen.getPrimaryDisplay();
    const w = new BrowserWindow({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, frame: false, title: 'chat test', show: true });
    w.loadFile(file);
    global.__chat = w;
  }, path.join(__dirname, 'chat.html'));
  const chat = await page((u) => u.endsWith('chat.html'));
  await chat.waitForLoadState('load');
  await sleep(600);
  const ocr = await chat.evaluate(fs.readFileSync(path.join(__dirname, 'ocr_from_dom.js'), 'utf8'));
  fs.writeFileSync(OCR, JSON.stringify(ocr));
  console.log('fake OCR lines:', ocr.lines.length, 'words:', ocr.lines.reduce((n, l) => n + l.words.length, 0));

  await app.evaluate(() => global.__narrator.startPick());
  const pick = await page((u) => u.endsWith('/app/pick.html'));
  pick.on('console', (m) => m.type() === 'error' && console.log('[pick]', m.text().slice(0, 200)));
  await until(() => pick.evaluate(() => window.__pickTest().data?.words?.length > 0), 15000);
  const pt = await pick.evaluate(() => ({ words: window.__pickTest().data.words.length, lines: window.__pickTest().lineBox, k: window.__pickTest().k, hint: document.getElementById('hintText').textContent }));
  console.log('pick ready:', JSON.stringify(pt));
  await sleep(300);
  await pick.screenshot({ path: `${OUT}/pick_ready.png` });

  // click "Behind" then "wheat." and also hover a sidebar word in between (shouldn't be read)
  const at = (word, nth = 0) => pick.evaluate(([word, nth]) => {
    const t = window.__pickTest();
    const ws = t.data.words.filter((w) => w.t === word);
    const w = ws[nth];
    return { x: (w.x + w.w / 2) * t.k, y: (w.y + w.h / 2) * t.k };
  }, [word, nth]);
  let p1 = await at('Behind');
  await pick.mouse.move(p1.x, p1.y);
  await pick.mouse.click(p1.x, p1.y);
  console.log('after first click:', await pick.evaluate(() => document.getElementById('hintText').textContent));
  const p2 = await at('open.');
  await pick.mouse.move(p2.x, p2.y, { steps: 5 });
  await sleep(200);
  await pick.screenshot({ path: `${OUT}/pick_range.png` });
  await pick.mouse.click(p2.x, p2.y);
  await until(() => app.evaluate(() => !global.__narrator.wins().pickWin), 5000);
  const doc = await until(async () => {
    const t = await player.evaluate(() => window.__narratorState().doc?.text);
    return t && !t.startsWith('The lantern') ? t : null;
  }, 8000);
  console.log('picked text:', JSON.stringify(doc));
  await until(() => player.evaluate(() => window.__narratorState().clock.playing), 15000);
  await sleep(1200);
  const s3 = await app.evaluate(() => global.__narrator.state());
  console.log('current kind:', s3.current.kind, '| glow visible:', s3.glow);
  const glow = await page((u) => u.endsWith('/app/glow.html'));
  if (glow) {
    const g = await glow.evaluate(() => ({ bands: document.querySelectorAll('.band:not([hidden])').length, word: document.querySelector('.word')?.getBoundingClientRect().toJSON() }));
    console.log('glow:', JSON.stringify(g));
  }
  // screenshot of the whole screen with highlight: capture via desktopCapturer
  const shotB64 = await app.evaluate(async ({ desktopCapturer, screen }) => {
    const d = screen.getPrimaryDisplay();
    const s = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: d.size });
    return s[0].thumbnail.toPNG().toString('base64');
  });
  fs.writeFileSync(`${OUT}/screen_glow.png`, Buffer.from(shotB64, 'base64'));

  // 4. box pick
  await app.evaluate(() => global.__narrator.startPick());
  const pick2 = await page((u) => u.endsWith('/app/pick.html'));
  await until(() => pick2.evaluate(() => window.__pickTest().data?.words?.length > 0), 15000);
  const m2 = await chat.evaluate(() => document.getElementById('m2').getBoundingClientRect().toJSON());
  await pick2.mouse.move(m2.left - 6, m2.top - 4);
  await pick2.mouse.down();
  await pick2.mouse.move(m2.right + 6, m2.bottom + 4, { steps: 8 });
  await pick2.mouse.up();
  const doc2 = await until(async () => {
    const t = await player.evaluate(() => window.__narratorState().doc?.text);
    return t && t !== doc ? t : null;
  }, 8000);
  console.log('box text:', JSON.stringify(doc2));

  // 5. escape cancels
  await app.evaluate(() => global.__narrator.startPick());
  const pick3 = await page((u) => u.endsWith('/app/pick.html'));
  await sleep(500);
  console.log('pw windows', app.windows().map((w) => w.url().split('/').pop() + (w.isClosed() ? '(closed)' : '') + (seen.has(w) ? '*' : '')).join(' '), 'same as pick2:', pick3 === pick2, 'eval:', await pick3.evaluate(() => location.href).catch((e) => e.message.slice(0, 60)));
  console.log('pick3 closed?', pick3?.isClosed(), JSON.stringify(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle() + ':' + w.isVisible()))));
  await pick3.keyboard.press('Escape').catch(() => {}); // the window closes on keydown
  console.log('esc closed pick:', !!(await until(() => app.evaluate(() => !global.__narrator.wins().pickWin), 4000)));

  // 6. reading plain text hides the glow
  await app.evaluate(() => global.__narrator.readText('Short line.', { kind: 'text' }));
  await sleep(600);
  console.log('glow after plain text:', (await app.evaluate(() => global.__narrator.state())).glow);

  // 7. settings
  await app.evaluate(() => global.__narrator.openSettings());
  const settings = await page((u) => u.includes('/options.html'));
  settings.on('console', (m) => m.type() === 'error' && console.log('[settings]', m.text().slice(0, 200)));
  await settings.waitForLoadState('load');
  await sleep(900);
  const sinfo = await settings.evaluate(() => ({
    ready: document.body.classList.contains('ready'),
    pc: !!document.getElementById('pc-h'),
    keys: [...document.querySelectorAll('.keycap')].map((b) => b.innerText.replace(/\n/g, ' ')),
    hiddenReading: ['showButton', 'follow', 'clickJump'].every((id) => document.getElementById(id).closest('label').hidden),
    privacy: [...document.querySelectorAll('.privacy')].map((p) => p.textContent.slice(0, 60)),
  }));
  console.log('settings:', JSON.stringify(sinfo));
  // change the pick key
  await settings.click('.keycap[data-name="pick"]');
  await settings.keyboard.press('Control+Alt+KeyK');
  await sleep(500);
  console.log('pick key now:', await settings.evaluate(() => document.querySelector('.keycap[data-name="pick"]').innerText.replace(/\n/g, ' ')), '| note:', await settings.evaluate(() => document.getElementById('keyNote').textContent));
  console.log('stored keys:', JSON.stringify(await app.evaluate(() => global.__narrator.store().get('appHotkeys'))));
  await settings.evaluate(() => document.getElementById('shortcuts-pc').scrollIntoView());
  await sleep(300);
  await settings.screenshot({ path: `${OUT}/settings_keys.png` });
  // glow toggle
  await settings.click('label:has(#appGlow)');
  await sleep(300);
  console.log('appGlow stored:', JSON.stringify(await app.evaluate(() => global.__narrator.store().get('appGlow'))));

  // 8. close button hides the player
  await player.click('#closeBtn');
  await sleep(500);
  console.log('player visible after close:', await app.evaluate(() => global.__narrator.wins().playerWin.isVisible()));

  await app.close();
  console.log('done');
})().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});

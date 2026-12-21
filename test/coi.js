const { _electron } = require('playwright-core'); const path = require('path'); const fs = require('fs'); const os = require('os');
(async () => {
  const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'nrpc-')); fs.writeFileSync(path.join(UD, 'settings.json'), '{"engineMode":"mock","theme":"expressive"}');
  const app = await _electron.launch({ executablePath: path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron'), args: ['--no-sandbox', path.join(__dirname, '..', 'app')], env: { ...process.env, NARRATOR_TEST: '1', NARRATOR_USERDATA: UD, NARRATOR_FAKE_HELPER: '1' } });
  let eng, pl; for (let i = 0; i < 60 && !(eng && pl); i++) { eng = app.windows().find((w) => w.url().endsWith('offscreen.html')); pl = app.windows().find((w) => w.url().endsWith('player.html')); if (!(eng && pl)) await new Promise((r) => setTimeout(r, 200)); }
  await eng.waitForLoadState('load'); await pl.waitForLoadState('load'); await new Promise((r) => setTimeout(r, 1200));
  console.log('engine:', JSON.stringify(await eng.evaluate(() => ({ coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, gpu: !!navigator.gpu, caches: typeof caches }))));
  await pl.screenshot({ path: path.join(__dirname, 'out', 'p_expressive.png') });
  await pl.click('#miniBtn'); await new Promise((r) => setTimeout(r, 600));
  console.log('mini bounds:', JSON.stringify(await app.evaluate(() => global.__narrator.wins().playerWin.getBounds())));
  await pl.screenshot({ path: path.join(__dirname, 'out', 'p_mini.png') });
  await pl.click('#expandBtn'); await new Promise((r) => setTimeout(r, 600));
  console.log('full bounds:', JSON.stringify(await app.evaluate(() => global.__narrator.wins().playerWin.getBounds())));
  // drag the player by its top bar
  const before = await app.evaluate(() => global.__narrator.wins().playerWin.getBounds());
  const g = await pl.evaluate(() => document.getElementById('grip').getBoundingClientRect().toJSON());
  await pl.mouse.move(g.left + 150, g.top + 10); await pl.mouse.down();
  const sx = before.x + g.left + 150, sy = before.y + g.top + 10;
  for (let i = 1; i <= 20; i++) {
    const wb = await app.evaluate(() => global.__narrator.wins().playerWin.getBounds());
    await pl.mouse.move(sx - i * 5 - wb.x, sy - i * 3 - wb.y);
  }
  await pl.mouse.up(); await new Promise((r) => setTimeout(r, 400));
  const after = await app.evaluate(() => global.__narrator.wins().playerWin.getBounds());
  console.log('drag moved by', after.x - before.x, after.y - before.y, '| saved pos', JSON.stringify(await app.evaluate(() => global.__narrator.store().get('appPlayerPos'))));
  await app.close();
})();

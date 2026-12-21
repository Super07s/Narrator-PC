// Checks that a voice service with no CORS support can still be called from the engine page.
const { _electron } = require('playwright-core');
const http = require('http'); const path = require('path'); const fs = require('fs'); const os = require('os');
let preflights = 0, posts = 0;
const srv = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { preflights++; res.writeHead(405); return res.end('no'); }
  let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => { posts++; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ got: JSON.parse(body), key: req.headers['x-goog-api-key'] })); });
}).listen(8765, '127.0.0.1', async () => {
  const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'nrpc-')); fs.writeFileSync(path.join(UD, 'settings.json'), '{"engineMode":"mock"}');
  const app = await _electron.launch({ executablePath: path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron'), args: ['--no-sandbox', '--disable-gpu', path.join(__dirname, '..', 'app')], env: { ...process.env, NARRATOR_TEST: '1', NARRATOR_USERDATA: UD, NARRATOR_FAKE_HELPER: '1', NARRATOR_TEST_CORS: 'http://127.0.0.1:8765/*' } });
  let eng; for (let i = 0; i < 50 && !eng; i++) { eng = app.windows().find((w) => w.url().endsWith('offscreen.html')); if (!eng) await new Promise((r) => setTimeout(r, 200)); }
  await eng.waitForLoadState('load');
  const r = await eng.evaluate(async () => { try { const x = await fetch('http://127.0.0.1:8765/v1/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': 'TEST' }, body: JSON.stringify({ a: 1 }) }); return { status: x.status, json: await x.json() }; } catch (e) { return { error: String(e) }; } });
  console.log('fetch result:', JSON.stringify(r), '| preflights:', preflights, 'posts:', posts);
  await app.close(); srv.close();
});

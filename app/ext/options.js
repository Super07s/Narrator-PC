import { geminiSpeak, encodeWav, GEMINI_MODELS, STYLES, nextReset } from './gemini.js';
import { grokSpeak } from './xai.js';
import { loadSpend, recordUsage, renderSpend } from './spend.js';

const $ = (id) => document.getElementById(id);
const defaults = {
  geminiKey: '',
  geminiModel: 'flash',
  geminiVoice: 'Sulafat',
  geminiStyleId: 'story',
  geminiCustomStyle: '',
  geminiOnLimit: 'switch',
  geminiTier: 'free',
  grokKey: '',
  grokVoice: 'orion',
  provider: 'kokoro',
  soundTags: true,
  theme: 'classic',
  engineMode: 'auto',
  showButton: true,
  follow: true,
  clickJump: true,
  geminiUsage: null,
};
const s = { ...defaults, ...(await chrome.storage.local.get(Object.keys(defaults))) };
const set = (patch) => {
  Object.assign(s, patch);
  return chrome.storage.local.set(patch);
};

// ---------------------------------------------------------------- key ---

const keyIn = $('key');
const status = $('keyStatus');
keyIn.value = s.geminiKey;
$('removeKey').hidden = !s.geminiKey;

function say(text, tone = '') {
  status.textContent = text;
  status.className = `status ${tone}`;
}
if (s.geminiKey) say('A key is saved. Select Save and test to check it.');

$('showKey').addEventListener('click', () => {
  const show = keyIn.type === 'password';
  keyIn.type = show ? 'text' : 'password';
  $('showKey').textContent = show ? 'Hide' : 'Show';
  $('showKey').setAttribute('aria-pressed', String(show));
});

const styleText = () =>
  s.geminiStyleId === 'custom' ? s.geminiCustomStyle.trim() || STYLES.story.text : (STYLES[s.geminiStyleId] || STYLES.story).text;

let testAudio = null;
async function testKey() {
  const key = keyIn.value.trim();
  if (!key) {
    say('Paste your key first.', 'bad');
    keyIn.focus();
    return;
  }
  await set({ geminiKey: key });
  $('removeKey').hidden = false;
  $('saveKey').disabled = true;
  say('Saved. Testing it with a short sample…');
  const models = s.geminiModel === 'lite' ? [GEMINI_MODELS.lite] : [GEMINI_MODELS.flash, GEMINI_MODELS.lite];
  let lastErr = null;
  for (const model of models) {
    try {
      const pcm = await geminiSpeak({ key, model, voice: s.geminiVoice, style: styleText(), text: 'Your Gemini key works. Happy reading.' });
      await recordUsage({ provider: 'gemini', model, requests: 1, seconds: pcm.length / 24000, chars: 40 });
      testAudio?.pause();
      testAudio = new Audio(URL.createObjectURL(new Blob([encodeWav(pcm)], { type: 'audio/wav' })));
      testAudio.play().catch(() => {});
      say(model === GEMINI_MODELS.flash
        ? 'Your key works. You should hear a short sample now.'
        : 'Your key works with Flash-Lite. Flash is at its daily limit right now, so Narrator will use Flash-Lite until it resets.', 'ok');
      $('saveKey').disabled = false;
      return;
    } catch (e) {
      lastErr = e;
      if (e.kind !== 'daily') break;
    }
  }
  $('saveKey').disabled = false;
  const e = lastErr;
  const msg = {
    key: 'Google didn’t accept that key. Check you copied all of it, then try again.',
    daily: `The key is fine, but today’s Gemini allowance is used up. It comes back at ${resetTime()}.`,
    rate: 'The key is fine, but Gemini asked to slow down. Wait a minute and try again.',
    network: 'Couldn’t reach Google. Check your connection and try again.',
    region: 'Google says Gemini isn’t available in your region with this key.',
  }[e?.kind] || `Gemini didn’t accept the test: ${e?.apiMessage || e?.message || e}`;
  say(msg, 'bad');
}
$('saveKey').addEventListener('click', testKey);
keyIn.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') testKey();
});
$('removeKey').addEventListener('click', async () => {
  await set({ geminiKey: '', ...(s.provider === 'gemini' ? { provider: 'kokoro' } : {}) });
  keyIn.value = '';
  $('removeKey').hidden = true;
  say(s.provider === 'grok' ? 'Key removed.' : 'Key removed. Narrator is back to your free voice.');
});

function resetTime() {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(nextReset());
}
$('resetLocal').textContent = resetTime();

// --------------------------------------------------------------- grok ---

const grokIn = $('grokKey');
const grokStatus = $('grokStatus');
grokIn.value = s.grokKey;
$('removeGrokKey').hidden = !s.grokKey;
function sayGrok(text, tone = '') {
  grokStatus.textContent = text;
  grokStatus.className = `status ${tone}`;
}
if (s.grokKey) sayGrok('A key is saved. Select Save and test to check it.');

$('showGrokKey').addEventListener('click', () => {
  const show = grokIn.type === 'password';
  grokIn.type = show ? 'text' : 'password';
  $('showGrokKey').textContent = show ? 'Hide' : 'Show';
  $('showGrokKey').setAttribute('aria-pressed', String(show));
});

async function testGrok() {
  const key = grokIn.value.trim();
  if (!key) {
    sayGrok('Paste your key first.', 'bad');
    grokIn.focus();
    return;
  }
  await set({ grokKey: key });
  $('removeGrokKey').hidden = false;
  renderLimit();
  $('saveGrokKey').disabled = true;
  sayGrok('Saved. Testing it with a short sample…');
  const text = 'Your Grok key works. Happy reading.';
  try {
    const { pcm } = await grokSpeak({ key, voice: s.grokVoice, text });
    await recordUsage({ provider: 'grok', requests: 1, seconds: pcm.length / 24000, chars: text.length });
    testAudio?.pause();
    testAudio = new Audio(URL.createObjectURL(new Blob([encodeWav(pcm)], { type: 'audio/wav' })));
    testAudio.play().catch(() => {});
    let extra = '';
    if (s.geminiOnLimit === 'switch') {
      await set({ geminiOnLimit: 'grok' });
      renderLimit();
      extra = ' From now on, Grok reads when Gemini’s daily allowance runs out. You can change that under Gemini voices.';
    }
    sayGrok(`Your key works. You should hear a short sample now.${extra}`, 'ok');
  } catch (e) {
    const msg = {
      key: 'xAI didn’t accept that key. Check you copied all of it, then try again.',
      credits: 'The key works, but your xAI account has no credits left. Add some under Billing at console.x.ai, then test again.',
      rate: 'The key is fine, but Grok asked to slow down. Wait a minute and try again.',
      network: 'Couldn’t reach xAI. Check your connection and try again.',
      server: 'xAI is having trouble right now. Try again in a minute.',
    }[e?.kind] || `Grok didn’t accept the test: ${e?.message || e}`;
    sayGrok(msg, 'bad');
  }
  $('saveGrokKey').disabled = false;
}
$('saveGrokKey').addEventListener('click', testGrok);
grokIn.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') testGrok();
});
$('removeGrokKey').addEventListener('click', async () => {
  const patch = { grokKey: '' };
  if (s.provider === 'grok') patch.provider = 'kokoro';
  if (s.geminiOnLimit === 'grok') patch.geminiOnLimit = 'switch';
  await set(patch);
  grokIn.value = '';
  $('removeGrokKey').hidden = true;
  renderLimit();
  sayGrok(patch.provider ? 'Key removed. Narrator is back to your free voice.' : 'Key removed.');
});

// -------------------------------------------------------------- model ---

const modelNotes = {
  flash: 'The most expressive. When its daily allowance runs out, Narrator moves to Flash-Lite, then does what you choose below.',
  lite: 'Lighter and cheaper, a little less expressive. When its daily allowance runs out, Narrator does what you choose below.',
};
for (const r of document.querySelectorAll('input[name="model"]')) {
  r.checked = r.value === s.geminiModel;
  r.addEventListener('change', () => {
    if (!r.checked) return;
    set({ geminiModel: r.value });
    $('modelNote').textContent = modelNotes[r.value];
  });
}
$('modelNote').textContent = modelNotes[s.geminiModel] || modelNotes.flash;

// ----------------------------------------------------- daily allowance ---

const limitNotes = {
  grok: 'Grok carries on reading, then Gemini picks up again when its allowance comes back. Grok also steps in if Gemini is busy or won’t read a part. This costs Grok credits.',
  switch: 'Reading carries on with your free voice, then Gemini picks up again when the allowance comes back.',
  ask: 'Reading pauses and tells you, so you can choose what to do.',
};
function renderLimit() {
  const grokReady = !!s.grokKey;
  let v = s.geminiOnLimit;
  if (v === 'grok' && !grokReady) v = 'switch';
  for (const r of document.querySelectorAll('input[name="onLimit"]')) {
    r.checked = r.value === v;
    if (r.value === 'grok') {
      r.disabled = !grokReady;
      r.closest('label').classList.toggle('off', !grokReady);
      r.closest('label').title = grokReady ? '' : 'Add a Grok key below to use this';
    }
  }
  $('limitNote').textContent = (limitNotes[v] || limitNotes.switch) + (grokReady ? '' : ' To have Grok take over instead, add a Grok key below.');
}
for (const r of document.querySelectorAll('input[name="onLimit"]')) {
  r.addEventListener('change', () => {
    if (!r.checked) return;
    set({ geminiOnLimit: r.value });
    renderLimit();
  });
}
renderLimit();

// -------------------------------------------------------------- style ---

function renderStyles() {
  const box = $('styleChips');
  box.textContent = '';
  for (const id of ['story', 'drama', 'gentle', 'custom']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = id === 'custom' ? 'Your own' : STYLES[id].name;
    b.setAttribute('aria-pressed', String(s.geminiStyleId === id));
    b.addEventListener('click', () => {
      set({ geminiStyleId: id });
      renderStyles();
      if (id === 'custom') $('custom').focus();
    });
    box.append(b);
  }
  $('customBox').hidden = s.geminiStyleId !== 'custom';
  $('stylePreview').textContent = s.geminiStyleId === 'custom' ? '' : `Sounds like ${STYLES[s.geminiStyleId]?.text || STYLES.story.text}.`;
}
$('custom').value = s.geminiCustomStyle;
let customTimer = null;
$('custom').addEventListener('input', () => {
  clearTimeout(customTimer);
  customTimer = setTimeout(() => set({ geminiCustomStyle: $('custom').value.slice(0, 400) }), 400);
});
renderStyles();

for (const r of document.querySelectorAll('input[name="theme"]')) {
  r.checked = r.value === (s.theme || 'classic');
  r.addEventListener('change', () => r.checked && set({ theme: r.value }));
}

const tags = $('soundTags');
tags.checked = s.soundTags !== false;
tags.addEventListener('change', () => set({ soundTags: tags.checked }));

// ----------------------------------------------------------- spending ---

async function drawSpend() {
  try {
    const st = await loadSpend();
    renderSpend($('spendBody'), st, { controls: true });
  } catch {}
}
drawSpend();
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local') return;
  if ('geminiOnLimit' in c) {
    s.geminiOnLimit = c.geminiOnLimit.newValue || 'switch';
    renderLimit();
  }
  if ('provider' in c) s.provider = c.provider.newValue || 'kokoro';
  if ('theme' in c) for (const r of document.querySelectorAll('input[name="theme"]')) r.checked = r.value === (c.theme.newValue || 'classic');
  if ('grokVoice' in c) s.grokVoice = c.grokVoice.newValue || 'orion';
  const keys = ['geminiLog', 'geminiTier', 'geminiBudget', 'geminiBudgetStop', 'geminiModel', 'grokKey', 'geminiOnLimit'];
  // don't redraw under the cursor while the budget is being typed
  if (keys.some((k) => k in c) && !(document.activeElement && document.activeElement.id === 'spBudget' && !('geminiLog' in c) && !('geminiTier' in c))) drawSpend();
});

// -------------------------------------------------------- free voice ---

const engineNotes = {
  auto: 'Uses your graphics card when it sounds right there, and switches to your processor if it doesn’t.',
  gpu: 'Fastest. If you hear static, switch to Processor.',
  cpu: 'Works everywhere. Can pause briefly between sentences on slower computers.',
};
for (const r of document.querySelectorAll('input[name="engine"]')) {
  r.checked = r.value === s.engineMode;
  r.addEventListener('change', () => {
    if (!r.checked) return;
    set({ engineMode: r.value, gpuNoise: false });
    $('engineNote').textContent = engineNotes[r.value];
  });
}
$('engineNote').textContent = engineNotes[s.engineMode] || engineNotes.auto;

// ----------------------------------------------------------- reading ---

for (const id of ['showButton', 'follow', 'clickJump']) {
  const box = $(id);
  box.checked = s[id] !== false;
  box.addEventListener('change', () => set({ [id]: box.checked }));
}

$('shortcuts').addEventListener('click', () => {
  const edge = navigator.userAgent.includes('Edg/');
  chrome.tabs.create({ url: edge ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts' });
});

const part = location.hash.slice(1);
if (part === 'gemini' && !s.geminiKey) keyIn.focus();
if (part === 'grok') {
  setTimeout(() => $('grok').scrollIntoView({ block: 'start' }), 50);
  if (!s.grokKey) grokIn.focus({ preventScroll: true });
}
if (['spending', 'limit', 'delivery'].includes(part)) setTimeout(() => $(part).scrollIntoView({ block: 'start' }), 50);
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('ready')));

// Narrator player: the floating panel shown on the page (runs in an
// extension iframe). Splits the text into sentences and words, drives the
// voice engine, and keeps the highlight in step with the audio.
import { GEMINI_VOICES, STYLES, resetLabel } from './gemini.js';
import { GROK_VOICES, grokName } from './xai.js';
import { loadSpend, recordUsage, markExhausted, renderSpend, summarize, pillText, allowance, limitFor, costOf, money, dayKey, XAI_URL } from './spend.js';

const $ = (id) => document.getElementById(id);
const card = $('card');
const nowEl = $('now');
const transcriptEl = $('transcript');
const playBtn = $('playBtn');
const fillEl = $('fill');
const RING = 150.8; // length of the mini player's progress ring
const ringFill = $('ringFill');
let miniOn = false;
const countEl = $('count');
const statusEl = $('status');
const rateIn = $('rate');
const volIn = $('vol');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const VOICES = [
  // [id, name, accent, gender]
  ['af_heart', 'Heart', 'American', 'Female'],
  ['af_bella', 'Bella', 'American', 'Female'],
  ['af_nicole', 'Nicole', 'American', 'Female'],
  ['af_aoede', 'Aoede', 'American', 'Female'],
  ['af_kore', 'Kore', 'American', 'Female'],
  ['af_sarah', 'Sarah', 'American', 'Female'],
  ['af_nova', 'Nova', 'American', 'Female'],
  ['af_alloy', 'Alloy', 'American', 'Female'],
  ['af_sky', 'Sky', 'American', 'Female'],
  ['af_jessica', 'Jessica', 'American', 'Female'],
  ['af_river', 'River', 'American', 'Female'],
  ['am_michael', 'Michael', 'American', 'Male'],
  ['am_fenrir', 'Fenrir', 'American', 'Male'],
  ['am_puck', 'Puck', 'American', 'Male'],
  ['am_echo', 'Echo', 'American', 'Male'],
  ['am_eric', 'Eric', 'American', 'Male'],
  ['am_liam', 'Liam', 'American', 'Male'],
  ['am_onyx', 'Onyx', 'American', 'Male'],
  ['am_adam', 'Adam', 'American', 'Male'],
  ['am_santa', 'Santa', 'American', 'Male'],
  ['bf_emma', 'Emma', 'British', 'Female'],
  ['bf_isabella', 'Isabella', 'British', 'Female'],
  ['bf_alice', 'Alice', 'British', 'Female'],
  ['bf_lily', 'Lily', 'British', 'Female'],
  ['bm_george', 'George', 'British', 'Male'],
  ['bm_fable', 'Fable', 'British', 'Male'],
  ['bm_lewis', 'Lewis', 'British', 'Male'],
  ['bm_daniel', 'Daniel', 'British', 'Male'],
];
const voiceById = Object.fromEntries(VOICES.map((v) => [v[0], v]));
const geminiByName = Object.fromEntries(GEMINI_VOICES.map((v) => [v[0], v]));
const grokById = Object.fromEntries(GROK_VOICES.map((v) => [v[0], v]));

const settings = {
  voice: 'af_heart', // free (Kokoro) voice; also used when Gemini can't read
  provider: 'kokoro', // 'kokoro' | 'gemini' | 'grok'
  geminiVoice: 'Sulafat',
  geminiStyleId: 'story',
  geminiCustomStyle: '',
  geminiKey: '',
  geminiModel: 'flash',
  geminiOnLimit: 'switch', // when Gemini can't read: 'grok', 'switch' (free voice) or 'ask'
  geminiTier: 'free',
  grokKey: '',
  grokVoice: 'orion',
  soundTags: true,
  rate: 1,
  volume: 0.85,
  engineMode: 'auto',
  transcriptOpen: false,
  playerMini: false,
  theme: 'classic', // 'classic' | 'quest' | 'deck' | 'expressive' | 'dots'
  gpuNoise: false,
};
const skipGpu = () => settings.engineMode === 'auto' && !!settings.gpuNoise;
const usingGemini = () => settings.provider === 'gemini';
const usingGrok = () => settings.provider === 'grok';
const usingCloud = () => usingGemini() || usingGrok();
const activeVoice = () => (usingGemini() ? `gemini:${settings.geminiVoice}` : usingGrok() ? `grok:${settings.grokVoice}` : settings.voice);
const hasGrok = () => !!settings.grokKey.trim();
const styleText = () =>
  settings.geminiStyleId === 'custom'
    ? settings.geminiCustomStyle.trim() || STYLES.story.text
    : (STYLES[settings.geminiStyleId] || STYLES.story).text;
const config = () => ({
  gemini: {
    key: settings.geminiKey.trim(),
    model: settings.geminiModel,
    style: styleText(),
    onLimit: settings.geminiOnLimit,
    // The free tier allows only a few requests a day, so each passage goes in one.
    batch: settings.geminiTier === 'paid' ? 'quick' : 'saver',
  },
  grok: { key: settings.grokKey.trim(), voice: settings.grokVoice, allowed: !overBudget() },
  fallbackVoice: settings.voice,
  engineMode: settings.engineMode,
  skipGpu: skipGpu(),
});

// ------------------------------------------------------------ text model ---

const MAX_UNIT = 260;
const wordSeg = new Intl.Segmenter('en', { granularity: 'word' });
const sentSeg = new Intl.Segmenter('en', { granularity: 'sentence' });

function cleanForSpeech(s) {
  return s
    .replace(/\p{Extended_Pictographic}|️|‍/gu, ' ')
    .replace(/[*_~`#|<>{}[\]^\\]/g, ' ')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\.{3,}/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

// Roleplay actions like *sighs* or (laughs) become real sounds for Gemini.
const SOUNDS = {
  sigh: 'sigh', sighs: 'sigh', laugh: 'laugh', laughs: 'laugh', chuckle: 'chuckle', chuckles: 'chuckle',
  giggle: 'giggle', giggles: 'giggle', gasp: 'gasp', gasps: 'gasp', groan: 'groan', groans: 'groan',
  cough: 'cough', coughs: 'cough', yawn: 'yawn', yawns: 'yawn', sob: 'sob', sobs: 'sob',
  whimper: 'whimper', whimpers: 'whimper', snicker: 'snicker', snickers: 'snicker', exhale: 'exhales',
  exhales: 'exhales', growl: 'growl', growls: 'growl', grunt: 'grunt', grunts: 'grunt', scream: 'scream',
  screams: 'scream', snort: 'snort', snorts: 'snort', cackle: 'cackle', cackles: 'cackle', phew: 'phew',
  'clears throat': 'throat-clearing', 'clears his throat': 'throat-clearing', 'clears her throat': 'throat-clearing',
  'clears their throat': 'throat-clearing',
};
const SOUND_RE = new RegExp(`[*(]\\s*(${Object.keys(SOUNDS).sort((a, b) => b.length - a.length).join('|')})\\s*[*)]`, 'gi');
function forGemini(slice) {
  let s = settings.soundTags ? slice.replace(SOUND_RE, (_, w) => `\u0001${SOUNDS[w.toLowerCase()]}\u0002`) : slice;
  s = cleanForSpeech(s);
  return s.replace(/\u0001([\w-]+)\u0002/g, '<$1>');
}

// Grok has its own, smaller set of sounds, written in square brackets.
const GROK_SOUNDS = {
  sigh: 'sigh', sighs: 'sigh', laugh: 'laugh', laughs: 'laugh', cackle: 'laugh', cackles: 'laugh',
  chuckle: 'chuckle', chuckles: 'chuckle', snicker: 'chuckle', snickers: 'chuckle', giggle: 'giggle', giggles: 'giggle',
  sob: 'cry', sobs: 'cry', cry: 'cry', cries: 'cry', whimper: 'cry', whimpers: 'cry',
  exhale: 'exhale', exhales: 'exhale', phew: 'exhale', inhale: 'inhale', inhales: 'inhale', gasp: 'inhale', gasps: 'inhale',
  breathes: 'breath', 'takes a breath': 'breath', 'takes a deep breath': 'breath',
  hum: 'hum-tune', hums: 'hum-tune', tsk: 'tsk', tsks: 'tsk',
};
const GROK_RE = new RegExp(`[*(]\\s*(${Object.keys(GROK_SOUNDS).sort((a, b) => b.length - a.length).join('|')})\\s*[*)]`, 'gi');
function forGrok(slice) {
  let s = settings.soundTags ? slice.replace(GROK_RE, (_, w) => `\u0001${GROK_SOUNDS[w.toLowerCase()]}\u0002`) : slice;
  s = cleanForSpeech(s);
  return s.replace(/\u0001([\w-]+)\u0002/g, '[$1]');
}

function syllables(word) {
  const w = word.toLowerCase();
  if (/\d/.test(w)) return w.replace(/\D/g, '').length * 0.9 + 0.6;
  const groups = w.match(/[aeiouy]+/g);
  let n = groups ? groups.length : 1;
  if (n > 1 && /[^aeiouy]e$/.test(w) && !/le$/.test(w)) n--;
  return Math.max(1, n);
}

function splitLong(text, a, b) {
  if (b - a <= MAX_UNIT) return [[a, b]];
  const slice = text.slice(a, b);
  const mid = (b - a) / 2;
  let best = -1;
  let bestScore = Infinity;
  const re = /[,;:—–…)]["”']?\s+|\s+/g;
  let m;
  while ((m = re.exec(slice))) {
    const pos = m.index + m[0].length;
    if (pos < 30 || b - a - pos < 20) continue;
    if (pos > MAX_UNIT) break;
    const punct = /[,;:—–…)]/.test(m[0]);
    const s = Math.abs(pos - mid) * (punct ? 0.4 : 1.6);
    if (s < bestScore) {
      bestScore = s;
      best = pos;
    }
  }
  if (best < 0) best = MAX_UNIT;
  let left = a + best;
  let right = left;
  while (left > a && /\s/.test(text[left - 1])) left--;
  while (right < b && /\s/.test(text[right])) right++;
  return [...splitLong(text, a, left), ...splitLong(text, right, b)];
}

function segment(text) {
  const units = [];
  const para = /[^\n]+/g;
  let m;
  let p = 0;
  while ((m = para.exec(text))) {
    for (const s of sentSeg.segment(m[0])) {
      let a = m.index + s.index;
      let b = a + s.segment.length;
      while (a < b && /\s/.test(text[a])) a++;
      while (b > a && /\s/.test(text[b - 1])) b--;
      if (b <= a) continue;
      for (const [x, y] of splitLong(text, a, b)) addUnit(units, text, x, y, p);
    }
    p++;
  }
  return units;
}

function addUnit(units, text, a, b, p) {
  const slice = text.slice(a, b);
  const words = [];
  for (const s of wordSeg.segment(slice)) {
    if (!s.isWordLike) continue;
    words.push({ a: a + s.index, b: a + s.index + s.segment.length, t: s.segment, weight: syllables(s.segment) + 0.35, brk: false });
  }
  if (!words.length) return;
  for (let i = 0; i < words.length - 1; i++) {
    const gap = text.slice(words[i].b, words[i + 1].a);
    if (/[,;:…—–()[\]!?]|\.(?!\w)|\s-\s/.test(gap)) words[i].brk = true;
  }
  const tts = cleanForSpeech(slice);
  if (!/[\p{L}\p{N}]/u.test(tts)) return;
  units.push({ a, b, p, words, tts, gtts: forGemini(slice), xtts: forGrok(slice) });
}

// ------------------------------------------------------------- engine io ---

let port = null;
let connecting = null;
let engine = { state: 'idle', device: null, progress: 0, detail: '', error: null };
let sentVoice = null;

async function connect() {
  if (port) return port;
  if (connecting) return connecting;
  connecting = (async () => {
    const r = await chrome.runtime.sendMessage({ type: 'ensureOffscreen' });
    if (!r?.ok) throw new Error(r?.error || 'The voice engine could not start.');
    const p = chrome.runtime.connect({ name: 'narrator' });
    p.onMessage.addListener(onEngine);
    p.onDisconnect.addListener(() => {
      if (port === p) {
        port = null;
        lostEngine = true;
      }
    });
    port = p;
    sentVoice = activeVoice();
    p.postMessage({ type: 'hello', voice: sentVoice, rate: settings.rate, volume: settings.volume, ...config() });
    return p;
  })();
  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

async function post(msg) {
  try {
    const p = await connect();
    p.postMessage(msg);
  } catch (e) {
    showNotice(String(e.message || e), [{ label: 'Retry', run: () => post(msg) }]);
  }
}

// ----------------------------------------------------------------- state ---

let doc = null;
let unitData = new Map();
let clock = { unit: 0, t: 0, wall: Date.now(), rate: 1, playing: false, waiting: false, intent: false };
let cur = { unit: -1, word: -1 };
let finished = false;
let displaced = false;
let lostEngine = false;
let fellBack = false; // the free voice stood in for Gemini on this text
let nowWords = [];
let tWords = [];
let tUnits = [];
let level = 0;
let lastTranscriptScroll = 0;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function appendText(parent, s, after) {
  const target = after === undefined ? parent : el('span', 'g');
  if (after !== undefined) {
    target.dataset.after = after;
    parent.append(target);
  }
  const parts = s.split('\n');
  parts.forEach((p, i) => {
    if (i) target.append(document.createElement('br'));
    if (p) target.append(p);
  });
}

function buildUnit(i, wordRefs) {
  const u = doc.units[i];
  const span = el('span', 'u');
  span.dataset.u = i;
  let pos = u.a;
  u.words.forEach((w, j) => {
    if (w.a > pos) appendText(span, doc.text.slice(pos, w.a), j - 1);
    const ws = el('span', 'w', doc.text.slice(w.a, w.b));
    ws.dataset.u = i;
    ws.dataset.w = j;
    span.append(ws);
    wordRefs.push(ws);
    pos = w.b;
  });
  if (u.b > pos) appendText(span, doc.text.slice(pos, u.b), u.words.length - 1);
  return span;
}

function renderNow(i) {
  nowEl.textContent = '';
  nowWords = [];
  if (!doc || i < 0) return;
  nowEl.append(buildUnit(i, nowWords));
  nowEl.scrollTop = 0;
}

function renderTranscript() {
  transcriptEl.textContent = '';
  tWords = [];
  tUnits = [];
  if (!doc) return;
  let pos = 0;
  doc.units.forEach((u, i) => {
    if (u.a > pos) appendText(transcriptEl, doc.text.slice(pos, u.a));
    const refs = [];
    const span = buildUnit(i, refs);
    tWords.push(refs);
    tUnits.push(span);
    transcriptEl.append(span);
    pos = u.b;
  });
  if (pos < doc.text.length) appendText(transcriptEl, doc.text.slice(pos));
}

function showHint(html) {
  nowEl.innerHTML = `<div class="hint">${html}</div>`;
  nowWords = [];
}

function load(text, docId) {
  const units = segment(text);
  finished = false;
  displaced = false;
  fellBack = false;
  reading = { r: 0, s: 0, gc: 0, xc: 0 };
  hideNotice();
  if (!units.length) {
    doc = null;
    showHint('There are no words to read in that selection. Highlight some story text and select <b>Read</b>.');
    updateCount();
    return;
  }
  doc = { id: docId || `d${Date.now()}`, text, units };
  unitData = new Map();
  cur = { unit: -1, word: -1 };
  clock = { unit: 0, t: 0, wall: Date.now(), rate: settings.rate, playing: false, waiting: true, intent: true };
  renderTranscript();
  setCurrent(0, -1);
  sendDoc(0, 0);
  renderStatus();
}

function sendDoc(unit, word) {
  lostEngine = false;
  displaced = false;
  sentVoice = activeVoice();
  post({
    type: 'load',
    doc: {
      id: doc.id,
      units: doc.units.map((u) => ({ text: u.tts, gtext: u.gtts, xtext: u.xtts, p: u.p, words: u.words.map((w) => ({ t: w.t, weight: w.weight, brk: w.brk })) })),
    },
    voice: sentVoice,
    rate: settings.rate,
    volume: settings.volume,
    ...config(),
    autoplay: true,
    unit,
    word,
  });
}

function currentTime() {
  let t = clock.t;
  if (clock.playing) t += ((Date.now() - clock.wall) / 1000) * clock.rate;
  return t;
}

function setCurrent(u, w) {
  if (!doc) return;
  if (u !== cur.unit) {
    if (cur.unit >= 0 && tUnits[cur.unit]) tUnits[cur.unit].classList.remove('cur');
    if (tWords[cur.unit]?.[cur.word]) tWords[cur.unit][cur.word].classList.remove('cur');
    renderNow(u);
    if (u >= 0 && tUnits[u]) {
      tUnits[u].classList.add('cur');
      if (!transcriptEl.hidden && Date.now() - lastTranscriptScroll > 3000) {
        const top = tUnits[u].offsetTop - transcriptEl.offsetTop;
        if (top < transcriptEl.scrollTop + 8 || top > transcriptEl.scrollTop + transcriptEl.clientHeight - 48) {
          transcriptEl.scrollTo({ top: top - 40, behavior: reduced ? 'auto' : 'smooth' });
        }
      }
    }
    cur.word = -1;
    cur.unit = u;
    renderStatus();
  }
  if (tWords[cur.unit]?.[cur.word]) tWords[cur.unit][cur.word].classList.remove('cur');
  cur.unit = u;
  cur.word = w;
  nowWords.forEach((ws, j) => {
    ws.classList.toggle('done', j < w || finished);
    ws.classList.toggle('cur', j === w && !finished);
  });
  nowEl.querySelectorAll('.g').forEach((g) => g.classList.toggle('done', +g.dataset.after < w || finished));
  if (w >= 0 && !finished && tWords[u]?.[w]) tWords[u][w].classList.add('cur');
  const cw = nowWords[w];
  if (cw) {
    const bottom = cw.offsetTop - nowEl.offsetTop + cw.offsetHeight;
    if (bottom > nowEl.scrollTop + nowEl.clientHeight - 4) nowEl.scrollTop = cw.offsetTop - nowEl.offsetTop - 26;
  }
  const unit = doc.units[u];
  const word = unit && w >= 0 ? unit.words[w] : null;
  toParent({
    type: 'highlight',
    unit: finished ? -1 : u,
    s: unit && !finished ? [unit.a, unit.b] : null,
    w: word && !finished ? [word.a, word.b] : null,
  });
  updateCount();
}

function updateCount() {
  countEl.textContent = doc ? `${Math.min(cur.unit + 1, doc.units.length) || 1} / ${doc.units.length}` : '';
}

function frame() {
  requestAnimationFrame(frame);
  if (!doc) return;
  const u = Math.max(0, Math.min(clock.unit, doc.units.length - 1));
  const data = unitData.get(u);
  const t = currentTime();
  let w = -1;
  if (data && !clock.waiting && !finished && (clock.playing || t > 0.05)) {
    const s = data.starts;
    for (let i = s.length - 1; i >= 0; i--) {
      if (s[i] <= t + 0.03) {
        w = i;
        break;
      }
    }
  }
  if (u !== cur.unit || w !== cur.word) setCurrent(u, w);
  const frac = finished ? 1 : data ? Math.min(1, t / Math.max(0.1, data.duration)) : 0;
  const done = (finished ? doc.units.length : u + frac) / doc.units.length;
  fillEl.style.width = `${done * 100}%`;
  if (miniOn) ringFill.style.strokeDashoffset = (RING * (1 - done)).toFixed(1);
  let target = 0;
  if (clock.playing && data?.env && !reduced) target = (data.env[Math.floor(t / 0.04)] || 0) / 255;
  level += (target - level) * 0.3;
  if (Math.abs(target - level) > 0.002 || level > 0.002) card.style.setProperty('--level', level.toFixed(3));
}
requestAnimationFrame(frame);

function kokoroActive() {
  return !usingCloud() || fellBack;
}

function renderPlay() {
  const loading = engine.state === 'loading' && kokoroActive();
  const busy = clock.intent && (clock.waiting || loading) && !finished;
  card.classList.toggle('is-playing', clock.intent && !finished && !busy);
  for (const b of [playBtn, $('miniPlay')]) {
    b.classList.toggle('playing', clock.intent && !finished);
    b.classList.toggle('busy', busy);
    b.setAttribute('aria-label', clock.intent && !finished ? 'Pause' : 'Play');
  }
}

function renderChip() {
  if (usingGemini()) {
    $('voiceName').textContent = settings.geminiVoice;
    $('voiceChip').title = `Gemini voice: ${settings.geminiVoice}. Choose voice`;
  } else if (usingGrok()) {
    $('voiceName').textContent = grokName(settings.grokVoice);
    $('voiceChip').title = `Grok voice: ${grokName(settings.grokVoice)}. Choose voice`;
  } else {
    $('voiceName').textContent = voiceById[settings.voice][1];
    $('voiceChip').title = 'Choose voice';
  }
  $('voiceChip').classList.toggle('gem', usingCloud());
}

function renderStatus() {
  statusEl.classList.remove('warn');
  if (usingCloud()) {
    // the top bar is full with the spending figure; the notice explains the stand-in
    statusEl.textContent = '';
    statusEl.title = '';
  } else if (engine.state === 'loading') {
    statusEl.textContent = 'Loading voice';
    statusEl.title = '';
  } else if (engine.state === 'error') {
    statusEl.textContent = 'Needs attention';
    statusEl.title = '';
    statusEl.classList.add('warn');
  } else if (engine.state === 'ready') {
    statusEl.textContent = engine.device || '';
    statusEl.title = engine.device === 'GPU' ? 'The voice runs on your graphics card' : engine.device === 'CPU' ? 'The voice runs on your processor' : '';
  } else {
    statusEl.textContent = '';
    statusEl.title = '';
  }

  const loading = $('loading');
  if (engine.state === 'loading' && kokoroActive()) {
    loading.hidden = false;
    const bar = loading.querySelector('.loadbar');
    if (engine.detail === 'download') {
      $('loadingText').textContent = `Downloading the voice, ${Math.round(engine.progress * 100)}%. This only happens the first time.`;
      bar.classList.remove('indeterminate');
      $('loadFill').style.width = `${Math.round(engine.progress * 100)}%`;
    } else {
      $('loadingText').textContent = engine.detail === 'warmup' ? 'Warming up the voice' : 'Preparing the voice';
      bar.classList.add('indeterminate');
      $('loadFill').style.width = '';
    }
  } else loading.hidden = true;
  renderPlay();
}

// notices: a short message with up to two actions
let noticeKind = null;
function showNotice(text, actions = [], kind = 'info') {
  $('noticeText').textContent = text;
  const acts = $('noticeActs');
  acts.textContent = '';
  actions.forEach((a, i) => {
    const b = el('button', i === 0 ? 'act primary' : 'act', a.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      hideNotice();
      a.run?.();
    });
    acts.append(b);
  });
  acts.hidden = !actions.length;
  noticeKind = kind;
  $('notice').hidden = false;
  if (miniOn) {
    // Problems open the full player; anything else just marks the expand button.
    if (kind === 'error') setMini(false, false);
    else {
      $('miniBadge').hidden = false;
      $('expandBtn').title = `${text} Select to see the full player.`;
    }
  }
}
function hideNotice() {
  $('notice').hidden = true;
  noticeKind = null;
  $('miniBadge').hidden = true;
  $('expandBtn').title = 'Show the full player';
}
$('noticeX').addEventListener('click', hideNotice);

const openSettings = (part = '') => chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${part ? `#${part}` : ''}`) });
const openXai = () => chrome.tabs.create({ url: XAI_URL });
function useFreeVoice() {
  setProvider('kokoro');
  if (doc) seek(Math.max(0, cur.unit), 0);
}
function useGrok() {
  setProvider('grok');
  if (doc) seek(Math.max(0, cur.unit), 0);
}

function errorActions(kind, source = 'gemini') {
  const free = { label: 'Use free voice', run: useFreeVoice };
  if (source === 'grok') {
    switch (kind) {
      case 'nokey':
        return [{ label: 'Set up Grok', run: () => openSettings('grok') }, free];
      case 'key':
        return [{ label: 'Open settings', run: () => openSettings('grok') }, free];
      case 'credits':
        return [{ label: 'Add credits', run: openXai }, free];
      case 'autoplay':
        return [];
      default:
        return [{ label: 'Retry', run: () => togglePlay() }, free];
    }
  }
  switch (kind) {
    case 'nokey':
      return [{ label: 'Set up Gemini', run: () => openSettings('gemini') }, free];
    case 'key':
    case 'region':
    case 'billing':
      return [{ label: 'Open settings', run: () => openSettings('gemini') }, free];
    case 'daily':
      return hasGrok() && !overBudget() ? [{ label: 'Use Grok', run: useGrok }, free] : [free];
    case 'other':
    case 'blocked':
    case 'network':
    case 'server':
    case 'rate':
      return [{ label: 'Retry', run: () => togglePlay() }, free];
    case 'autoplay':
      return [];
    default:
      return [{ label: 'Retry', run: () => post({ type: 'retry', ...config() }) }];
  }
}

// What to say when another voice takes over part of the reading.
function noteText({ kind, source, target }) {
  const who = target === 'grok' ? 'Grok' : 'your free voice';
  const name = source === 'grok' ? 'Grok' : 'Gemini';
  switch (kind) {
    case 'daily':
      return `Gemini’s daily allowance is used up, so ${who} is reading until it comes back ${resetLabel()}.`;
    case 'blocked':
      return `${name} wouldn’t read part of this, so ${who} read that part.`;
    case 'credits':
      return `Your xAI credits have run out, so ${who} is reading.`;
    case 'network':
      return `${name} can’t be reached right now, so ${who} is reading.`;
    default:
      return `${name} is busy right now, so ${who} is reading.`;
  }
}
function noteActions({ kind, source }) {
  if (source === 'grok' && kind === 'credits') return [{ label: 'Add credits', run: openXai }];
  if (kind === 'daily') return [{ label: 'Change this', run: () => openSettings('limit') }];
  return [];
}

// ---------------------------------------------------------- spending ---

let spend = null; // { log, tier, budget, budgetStop, model, grokKey, onLimit }
let reading = { r: 0, s: 0, gc: 0, xc: 0 }; // requests, seconds, Gemini cost, Grok cost

async function refreshSpend() {
  try {
    spend = await loadSpend();
  } catch {
    return;
  }
  renderSpendBits();
}

const spendState = () => ({ ...spend, tier: settings.geminiTier, model: settings.geminiModel, grokKey: hasGrok(), onLimit: settings.geminiOnLimit });

// The monthly budget counts only what costs money: Grok, and Gemini on the paid tier.
function overBudget() {
  if (!spend || !spend.budgetStop || !(spend.budget > 0)) return false;
  return summarize(spend.log, settings.geminiTier).month.spent >= spend.budget;
}

function renderSpendBits() {
  if (!spend) return;
  const st = spendState();
  const sum = summarize(spend.log, st.tier);
  const btn = $('spendBtn');
  btn.hidden = !usingCloud();
  const text = pillText(sum, st, settings.provider);
  $('spendText').textContent = text.replace(/^under 1¢/, '<1¢');
  const out = text === 'Used up';
  btn.classList.toggle('out', out);
  const geminiOut = usingGemini() && !out && !text.includes(' of ') && st.tier !== 'paid';
  btn.title = usingGrok()
    ? 'What Grok has cost today. Select for details.'
    : out
    ? `Gemini’s daily allowance is used up. It comes back ${resetLabel()}. Select for details.`
    : geminiOut
    ? `Gemini’s allowance is used up, so Grok is standing in. This is what Grok has cost today. Select for details.`
    : st.tier === 'paid'
    ? 'What your voices have cost today. Select for details.'
    : `Gemini requests used today, out of ${allowance(st.model, st.tier)}. Google’s allowance comes back ${resetLabel()}. Select for details.`;
  const r = { r: reading.r, s: reading.s, c: reading.gc + reading.xc, spent: reading.xc + (st.tier === 'paid' ? reading.gc : 0) };
  if (!$('spendPanel').hidden) renderSpend($('spendBody'), { ...st, reading: doc ? r : null }, { controls: true });
}

async function onUsage(m) {
  if (!m.preview && !m.saved) {
    reading.r += m.requests || 0;
    reading.s += m.seconds || 0;
    if (m.provider === 'grok') reading.xc += costOf(m);
    else reading.gc += costOf(m);
  }
  try {
    const log = await recordUsage(m);
    if (spend) spend.log = log;
    else await refreshSpend();
  } catch {}
  renderSpendBits();
  checkBudget();
}

// With a monthly budget: warn at 80%, and at 100% stop the paid voices if asked.
async function checkBudget() {
  if (!spend || !(spend.budget > 0)) return;
  const month = dayKey().slice(0, 7);
  const used = summarize(spend.log, settings.geminiTier).month.spent;
  if (!(used > 0)) return;
  const flags = await chrome.storage.local.get(['geminiBudgetHit', 'geminiBudgetWarned']);
  const cap = money(spend.budget);
  const see = [{ label: 'See spending', run: () => setSpendPanel(true) }];
  if (used >= spend.budget && flags.geminiBudgetHit !== month) {
    await chrome.storage.local.set({ geminiBudgetHit: month, geminiBudgetWarned: month });
    if (spend.budgetStop) {
      post({ type: 'config', ...config() }); // Grok no longer stands in
      const paidVoice = usingGrok() || (usingGemini() && settings.geminiTier === 'paid');
      if (paidVoice) {
        setProvider('kokoro');
        showNotice(`You’ve reached your ${cap} budget for this month, so Narrator switched to your free voice.`, see, 'budget');
      } else {
        showNotice(`You’ve reached your ${cap} budget for this month, so Grok won’t stand in for Gemini until next month.`, see, 'budget');
      }
    } else {
      showNotice(`You’ve reached your ${cap} budget for this month.`, see, 'budget');
    }
  } else if (used >= spend.budget * 0.8 && used < spend.budget && flags.geminiBudgetWarned !== month) {
    await chrome.storage.local.set({ geminiBudgetWarned: month });
    showNotice(`You’ve used ${Math.round((used / spend.budget) * 100)}% of your ${cap} budget this month.`, see, 'budget');
  }
}

function setSpendPanel(open) {
  $('spendPanel').hidden = !open;
  $('spendBtn').setAttribute('aria-expanded', String(open));
  if (open) {
    setDrawer(false);
    renderSpendBits();
  }
}
$('spendBtn').addEventListener('click', () => setSpendPanel($('spendPanel').hidden));
$('spendDone').addEventListener('click', () => setSpendPanel(false));

function onEngine(msg) {
  switch (msg.type) {
    case 'engine':
      engine = msg;
      renderStatus();
      if (msg.state === 'ready' && msg.gpuNoise && !settings.gpuNoise && settings.engineMode === 'auto') save({ gpuNoise: true });
      if (msg.state === 'error' && kokoroActive()) {
        showNotice(msg.error || 'The voice could not load.', errorActions('kokoro'), 'engine');
      } else if (msg.state === 'ready' && noticeKind === 'engine') hideNotice();
      break;
    case 'unitReady':
      if (doc && msg.docId === doc.id) {
        unitData.set(msg.unit, msg);
        window.__narratorUnits = unitData;
        if (msg.unit === cur.unit) renderStatus();
      }
      break;
    case 'clock':
      if (!doc || msg.docId !== doc.id) return;
      clock = { ...msg, intent: msg.intent };
      if (msg.playing) finished = false;
      renderPlay();
      break;
    case 'finished':
      if (!doc || msg.docId !== doc.id) return;
      finished = true;
      clock.intent = false;
      clock.playing = false;
      setCurrent(doc.units.length - 1, -1);
      renderPlay();
      break;
    case 'error':
      clock.intent = false;
      renderPlay();
      showNotice(msg.kind === 'daily'
        ? `Gemini’s daily allowance is used up. It comes back ${resetLabel()}.`
        : msg.message, errorActions(msg.kind, msg.source), 'error');
      break;
    case 'note': {
      if (msg.target !== 'grok') fellBack = true;
      const text = noteText(msg);
      if (noticeKind !== 'note' || $('noticeText').textContent !== text) showNotice(text, noteActions(msg), 'note');
      renderStatus();
      break;
    }
    case 'exhausted':
      markExhausted(msg.model).then((log) => {
        if (spend) spend.log = log;
        renderSpendBits();
      }).catch(() => {});
      break;
    case 'usage':
      onUsage(msg);
      break;
    case 'displaced':
      displaced = true;
      clock = { ...clock, t: currentTime(), wall: Date.now(), playing: false, intent: false, waiting: false };
      renderPlay();
      showNotice('Reading moved to another tab. Select play to continue here.');
      break;
    case 'preview':
      document.querySelectorAll('.hear').forEach((b) => {
        const on = b.dataset.v === msg.voice && msg.state !== 'done';
        b.classList.toggle('on', on);
        b.setAttribute('aria-label', on ? 'Stop sample' : `Hear ${b.dataset.label}`);
      });
      if (msg.state === 'done' && msg.error && msg.kind) {
        const part = msg.source === 'grok' ? 'grok' : 'gemini';
        const acts = msg.kind === 'key' || msg.kind === 'nokey' ? [{ label: 'Open settings', run: () => openSettings(part) }] : msg.kind === 'credits' ? [{ label: 'Add credits', run: openXai }] : [];
        showNotice(msg.error, acts, 'preview');
      }
      break;
    case 'selftest':
      window.__selftest = msg;
      break;
  }
}

// -------------------------------------------------------------- controls ---

function seek(u, w = 0) {
  if (!doc) return;
  u = Math.max(0, Math.min(doc.units.length - 1, u));
  finished = false;
  if (noticeKind !== 'note') hideNotice();
  const starts = unitData.get(u)?.starts;
  clock = { ...clock, unit: u, t: starts ? starts[w] ?? 0 : 0, wall: Date.now(), playing: false, waiting: true, intent: true };
  setCurrent(u, -1);
  renderPlay();
  if (displaced || lostEngine) sendDoc(u, w);
  else post({ type: 'seek', unit: u, word: w, play: true });
}

function togglePlay() {
  if (!doc) return;
  if (finished) return seek(0, 0);
  if (clock.intent) {
    clock = { ...clock, t: currentTime(), wall: Date.now(), playing: false, intent: false };
    renderPlay();
    post({ type: 'pause' });
  } else {
    if (noticeKind !== 'note') hideNotice();
    clock = { ...clock, intent: true };
    renderPlay();
    if (displaced || lostEngine) {
      const w = Math.max(0, cur.word);
      sendDoc(Math.max(0, cur.unit), w);
    } else post({ type: 'play' });
  }
}

function prev() {
  if (!doc) return;
  const data = unitData.get(cur.unit);
  const t = currentTime();
  if (cur.unit > 0 && (!data || t - (data.starts[0] || 0) < 1.0)) seek(cur.unit - 1, 0);
  else seek(Math.max(0, cur.unit), 0);
}

function next() {
  if (doc && cur.unit + 1 < doc.units.length) seek(cur.unit + 1, 0);
}

playBtn.addEventListener('click', togglePlay);
$('prevBtn').addEventListener('click', prev);
$('nextBtn').addEventListener('click', next);

$('track').addEventListener('click', (e) => {
  if (!doc) return;
  const r = e.currentTarget.getBoundingClientRect();
  const f = Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width));
  seek(Math.floor(f * doc.units.length), 0);
});

transcriptEl.addEventListener('click', (e) => {
  const w = e.target.closest('.w');
  const u = e.target.closest('.u');
  if (w) seek(+w.dataset.u, +w.dataset.w);
  else if (u) seek(+u.dataset.u, 0);
});
transcriptEl.addEventListener('wheel', () => (lastTranscriptScroll = Date.now()), { passive: true });

nowEl.addEventListener('click', (e) => {
  const w = e.target.closest('.w');
  if (w) seek(+w.dataset.u, +w.dataset.w);
});

function paintRange(input) {
  const min = +input.min;
  const max = +input.max;
  input.style.setProperty('--pct', `${((+input.value - min) / (max - min)) * 100}%`);
}

let saveTimer = null;
let pending = {};
function save(patch) {
  Object.assign(settings, patch);
  Object.assign(pending, patch);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const p = pending;
    pending = {};
    chrome.storage.local.set(p).catch(() => {});
  }, 250);
}

function setRate(v) {
  v = Math.round(Math.max(0.5, Math.min(2, v)) * 100) / 100;
  rateIn.value = v;
  $('rateOut').textContent = `${v.toFixed(2)}×`;
  paintRange(rateIn);
  if (doc) clock = { ...clock, t: currentTime(), wall: Date.now(), rate: v };
  save({ rate: v });
  post({ type: 'rate', value: v });
}

function setVolume(v) {
  v = Math.max(0, Math.min(1, v));
  volIn.value = v;
  $('volOut').textContent = `${Math.round(v * 100)}%`;
  paintRange(volIn);
  save({ volume: v });
  post({ type: 'volume', value: v });
}

rateIn.addEventListener('input', () => setRate(+rateIn.value));
volIn.addEventListener('input', () => setVolume(+volIn.value));

// ---------------------------------------------------------------- voices ---

let drawerTab = 'kokoro';
const SPEAKER = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 8v4h3l4 3.5v-11L7 8z"/><path d="M14 7.5a3.5 3.5 0 0 1 0 5M16.2 5.3a6.6 6.6 0 0 1 0 9.4"/></svg>';

function voiceRow({ value, name, detail, selected, onPick }) {
  const row = el('div', `voice${selected ? ' sel' : ''}`);
  row.dataset.v = value;
  const pick = el('button', 'pick');
  pick.type = 'button';
  pick.setAttribute('aria-pressed', String(selected));
  pick.append(el('span', 'dot'), el('span', 'vn', name), el('span', 'vd', detail));
  pick.addEventListener('click', onPick);
  const hear = el('button', 'hear');
  hear.type = 'button';
  hear.dataset.v = value;
  hear.dataset.label = name;
  hear.setAttribute('aria-label', `Hear ${name}`);
  hear.innerHTML = SPEAKER;
  hear.addEventListener('click', () => {
    if (hear.classList.contains('on')) post({ type: 'stopPreview', voice: value });
    else {
      if (clock.intent) togglePlay();
      hear.classList.add('on');
      post({ type: 'preview', voice: value, ...config() });
    }
  });
  row.append(pick, hear);
  return row;
}

const SETUP = {
  gemini: ['Gemini voices act out the story with real emotion. They need a free key from Google, which takes about two minutes to get.', 'Set up Gemini'],
  grok: ['Grok voices are expressive too, with no daily limit. They need a key from xAI and prepaid credits. An hour of listening costs about 80¢.', 'Set up Grok'],
};

function renderVoices() {
  const list = $('voices');
  list.textContent = '';
  const tab = drawerTab;
  $('tabFree').setAttribute('aria-selected', String(tab === 'kokoro'));
  $('tabGemini').setAttribute('aria-selected', String(tab === 'gemini'));
  $('tabGrok').setAttribute('aria-selected', String(tab === 'grok'));
  const ready = tab === 'gemini' ? !!settings.geminiKey.trim() : tab === 'grok' ? hasGrok() : true;
  $('styles').hidden = tab !== 'gemini' || !ready;
  $('setup').hidden = ready;
  if (!ready) {
    $('setupText').textContent = SETUP[tab][0];
    $('setupBtn').textContent = SETUP[tab][1];
  }
  list.hidden = !ready;
  const foot = $('drawerFoot');
  foot.hidden = tab === 'kokoro' || !ready;
  if (tab === 'gemini') {
    foot.textContent = settings.geminiTier === 'paid'
      ? 'A sample uses one Gemini request the first time, then it’s saved.'
      : `A sample uses 1 of your ${limitFor('free')} daily Gemini requests the first time, then it’s saved.`;
  } else if (tab === 'grok') {
    foot.textContent = 'A sample costs well under 1¢ the first time, then it’s saved.';
  }

  if (tab === 'kokoro') {
    for (const accent of ['American', 'British']) {
      list.append(el('div', 'group', `${accent} English`));
      for (const [id, name, acc, gender] of VOICES) {
        if (acc !== accent) continue;
        list.append(voiceRow({ value: id, name, detail: gender, selected: !usingCloud() && id === settings.voice, onPick: () => chooseVoice(id) }));
      }
    }
    return;
  }
  if (tab === 'grok') {
    for (const [id, desc] of GROK_VOICES) {
      list.append(voiceRow({ value: `grok:${id}`, name: grokName(id), detail: desc, selected: usingGrok() && id === settings.grokVoice, onPick: () => chooseGrok(id) }));
    }
    return;
  }
  renderStyles();
  for (const gender of ['Female', 'Male']) {
    list.append(el('div', 'group', gender === 'Female' ? 'Female voices' : 'Male voices'));
    for (const [name, desc, g] of GEMINI_VOICES) {
      if (g !== gender) continue;
      list.append(voiceRow({ value: `gemini:${name}`, name, detail: desc, selected: usingGemini() && name === settings.geminiVoice, onPick: () => chooseGemini(name) }));
    }
  }
}

function renderStyles() {
  const box = $('styleChips');
  box.textContent = '';
  const ids = ['story', 'drama', 'gentle'];
  if (settings.geminiCustomStyle.trim()) ids.push('custom');
  for (const id of ids) {
    const b = el('button', 'chip', id === 'custom' ? 'Your own' : STYLES[id].name);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(settings.geminiStyleId === id));
    b.title = id === 'custom' ? settings.geminiCustomStyle : STYLES[id].text;
    b.addEventListener('click', () => {
      save({ geminiStyleId: id });
      renderStyles();
      post({ type: 'config', ...config() });
    });
    box.append(b);
  }
}

function sendVoice() {
  const v = activeVoice();
  renderChip();
  renderStatus();
  renderSpendBits();
  if (v === sentVoice) return;
  sentVoice = v;
  post({ type: 'voice', value: v });
}

function chooseVoice(id) {
  if (!voiceById[id]) return;
  save({ voice: id, provider: 'kokoro' });
  post({ type: 'config', ...config() });
  sendVoice();
  renderVoices();
}

function chooseGemini(name) {
  if (!geminiByName[name]) return;
  save({ geminiVoice: name, provider: 'gemini' });
  fellBack = false;
  sendVoice();
  renderVoices();
}

function chooseGrok(id) {
  if (!grokById[id]) return;
  save({ grokVoice: id, provider: 'grok' });
  fellBack = false;
  post({ type: 'config', ...config() });
  sendVoice();
  renderVoices();
}

function setProvider(p) {
  save({ provider: p });
  sendVoice();
  if (!$('drawer').hidden) {
    drawerTab = p;
    renderVoices();
  }
}

function setDrawer(open) {
  $('drawer').hidden = !open;
  $('voiceChip').setAttribute('aria-expanded', String(open));
  if (open) {
    if (!$('spendPanel').hidden) setSpendPanel(false);
    drawerTab = settings.provider;
    renderVoices();
    const list = $('voices');
    const sel = list.querySelector('.voice.sel');
    if (sel) list.scrollTop = Math.max(0, sel.offsetTop - list.offsetTop - 48);
  }
}
$('voiceChip').addEventListener('click', () => setDrawer($('drawer').hidden));
$('drawerDone').addEventListener('click', () => setDrawer(false));
$('tabFree').addEventListener('click', () => {
  drawerTab = 'kokoro';
  renderVoices();
});
$('tabGemini').addEventListener('click', () => {
  drawerTab = 'gemini';
  renderVoices();
});
$('tabGrok').addEventListener('click', () => {
  drawerTab = 'grok';
  renderVoices();
});
$('setupBtn').addEventListener('click', () => openSettings(drawerTab === 'grok' ? 'grok' : 'gemini'));
$('styleEdit').addEventListener('click', () => openSettings('delivery'));

function setTranscript(open) {
  transcriptEl.hidden = !open;
  card.classList.toggle('full', open);
  $('textBtn').setAttribute('aria-pressed', String(open));
  $('textBtn').title = open ? 'Hide the full text' : 'Show the full text';
  if (open && cur.unit >= 0 && tUnits[cur.unit]) {
    transcriptEl.scrollTop = tUnits[cur.unit].offsetTop - transcriptEl.offsetTop - 40;
  }
}
$('textBtn').addEventListener('click', () => {
  const open = transcriptEl.hidden;
  setTranscript(open);
  save({ transcriptOpen: open });
});

$('pickBtn').addEventListener('click', () => toParent({ type: 'pick' }));

$('closeBtn').addEventListener('click', () => {
  if (port) port.postMessage({ type: 'stop' });
  doc = null;
  toParent({ type: 'close' });
});

// ------------------------------------------------------------ mini player ---

function setMini(on, remember = true) {
  miniOn = !!on;
  if (miniOn) {
    setDrawer(false);
    setSpendPanel(false);
  }
  card.classList.toggle('is-mini', miniOn);
  if (miniOn) {
    $('miniBadge').hidden = $('notice').hidden;
    if (!$('notice').hidden) $('expandBtn').title = `${$('noticeText').textContent} Select to see the full player.`;
    const done = parseFloat(fillEl.style.width) / 100 || 0;
    ringFill.style.strokeDashoffset = (RING * (1 - done)).toFixed(1);
  }
  if (remember) save({ playerMini: miniOn });
}
$('miniBtn').addEventListener('click', () => {
  setMini(true);
  $('miniPlay').focus({ preventScroll: true });
});
$('expandBtn').addEventListener('click', () => {
  setMini(false);
  $('miniBtn').focus({ preventScroll: true });
});
$('miniPlay').addEventListener('click', () => togglePlay());
$('miniClose').addEventListener('click', () => $('closeBtn').click());

document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('.drawer')) return;
  if (e.key === ' ' || e.code === 'Space') {
    if (e.target.tagName === 'BUTTON' && e.target !== playBtn) return;
    e.preventDefault();
    togglePlay();
  } else if (e.target.type !== 'range') {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prev();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      next();
    }
  }
});

// ------------------------------------------------------------ page link ---

const parentOrigin = location.ancestorOrigins?.[0] || '*';
function toParent(msg) {
  window.parent.postMessage({ ns: 'narrator', ...msg }, parentOrigin);
}

window.addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  const m = e.data;
  if (!m || m.ns !== 'narrator') return;
  switch (m.type) {
    case 'load':
      load(String(m.text || ''), m.docId);
      break;
    case 'seekOffset': {
      if (!doc) return;
      const o = m.offset;
      let ui = doc.units.findIndex((u) => o < u.b);
      if (ui < 0) return;
      const u = doc.units[ui];
      let wi = u.words.findIndex((w) => o < w.b);
      if (wi < 0) wi = 0;
      seek(ui, wi);
      break;
    }
    case 'toggle':
      togglePlay();
      break;
    case 'hint':
      if (!doc) showHint(String(m.html || ''));
      break;
    case 'notice':
      showNotice(String(m.text || ''), m.pick ? [{ label: 'Pick from the screen', run: () => toParent({ type: 'pick' }) }] : [], m.kind || 'info');
      break;
  }
});

// drag the panel by its header, or the mini player by any empty part
function draggable(grip) {
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('dragging');
  });
  grip.addEventListener('pointermove', (e) => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    if (e.movementX || e.movementY) toParent({ type: 'drag', dx: e.movementX, dy: e.movementY });
  });
  const endDrag = (e) => {
    if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
    grip.classList.remove('dragging');
    toParent({ type: 'dragEnd' });
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
}
draggable($('grip'));
draggable($('mini'));

// The page sizes and rounds its frame to match the card, so nothing shows round it.
function postSize() {
  const cs = getComputedStyle(card);
  toParent({ type: 'size', w: card.offsetWidth, h: card.offsetHeight, r: parseFloat(cs.borderTopLeftRadius) || 20, bg: cs.backgroundColor });
}
new ResizeObserver(postSize).observe(card);

// ---------------------------------------------------------------- looks ---

const THEMES = ['classic', 'quest', 'deck', 'expressive', 'dots'];
function applyTheme(t) {
  document.documentElement.dataset.theme = THEMES.includes(t) ? t : 'classic';
  requestAnimationFrame(postSize);
  document.fonts?.ready.then(() => requestAnimationFrame(postSize));
}

// settings changed elsewhere (toolbar popup, settings page, another tab)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let cfg = false;
  let voice = false;
  for (const [k, { newValue }] of Object.entries(changes)) {
    if (!(k in settings) || k === 'rate' || k === 'volume' || k === 'transcriptOpen' || k === 'playerMini') continue;
    if (k in pending) continue; // our own save
    const fallback = { provider: 'kokoro', geminiVoice: 'Sulafat', geminiStyleId: 'story', geminiCustomStyle: '', geminiKey: '', geminiModel: 'flash', geminiOnLimit: 'switch', geminiTier: 'free', grokKey: '', grokVoice: 'orion', voice: 'af_heart', engineMode: 'auto', theme: 'classic' };
    settings[k] = newValue ?? (k === 'soundTags' ? true : k === 'gpuNoise' ? false : fallback[k]);
    if (k === 'engineMode') post({ type: 'engineMode', value: settings.engineMode });
    if (k === 'theme') applyTheme(settings.theme);
    if (['geminiKey', 'geminiModel', 'geminiStyleId', 'geminiCustomStyle', 'geminiOnLimit', 'geminiTier', 'grokKey', 'grokVoice', 'voice', 'gpuNoise'].includes(k)) cfg = true;
    if (['provider', 'geminiVoice', 'grokVoice', 'voice'].includes(k)) voice = true;
  }
  if (cfg) post({ type: 'config', ...config() });
  if (voice) sendVoice();
  if (!$('drawer').hidden) renderVoices();
  if (['geminiLog', 'geminiTier', 'geminiBudget', 'geminiBudgetStop', 'geminiModel', 'geminiOnLimit', 'grokKey', 'provider'].some((k) => k in changes)) refreshSpend();
  if (['geminiBudget', 'geminiBudgetStop'].some((k) => k in changes)) setTimeout(() => post({ type: 'config', ...config() }), 50);
  if ((changes.geminiKey && settings.geminiKey) || (changes.grokKey && settings.grokKey)) if (noticeKind === 'error') hideNotice();
});

// test hooks
window.__narratorSelfTest = (modelB64) => post({ type: 'selftest', modelB64 });
window.__narratorDebugEngine = (m) => onEngine(m);
window.__narratorState = () => ({ doc, clock, cur, engine, finished, units: doc?.units.length, provider: settings.provider, fellBack });

(async function init() {
  try {
    Object.assign(settings, await chrome.storage.local.get(Object.keys(settings)));
  } catch {}
  if (!voiceById[settings.voice]) settings.voice = 'af_heart';
  if (!geminiByName[settings.geminiVoice]) settings.geminiVoice = 'Sulafat';
  if (!grokById[settings.grokVoice]) settings.grokVoice = 'orion';
  if (!['gemini', 'grok'].includes(settings.provider)) settings.provider = 'kokoro';
  if (settings.geminiTier !== 'paid') settings.geminiTier = 'free';
  renderChip();
  rateIn.value = settings.rate;
  $('rateOut').textContent = `${(+settings.rate).toFixed(2)}×`;
  paintRange(rateIn);
  volIn.value = settings.volume;
  $('volOut').textContent = `${Math.round(settings.volume * 100)}%`;
  paintRange(volIn);
  applyTheme(settings.theme);
  setTranscript(!!settings.transcriptOpen);
  if (settings.playerMini) setMini(true, false);
  showHint('Select text in any app and press <b>Ctrl Alt R</b>, or pick it off the screen with <b>Ctrl Alt S</b>.');
  renderStatus();
  refreshSpend();
  toParent({ type: 'ready' });
  connect().catch((e) => showNotice(String(e.message || e), [{ label: 'Retry', run: () => connect() }]));
})();

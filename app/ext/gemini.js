// Narrator: Google Gemini text-to-speech. Shared by the voice engine and the
// settings page. Sends text, gets 24 kHz mono audio back as Float32 samples.

export const GEMINI_MODELS = {
  flash: 'gemini-3.8-flash-tts',
  lite: 'gemini-3.8-flash-lite-tts',
};

// Estimated paid-tier price per minute of audio (2026 pricing).
export const PRICE_PER_MIN = {
  'gemini-3.8-flash-tts': 0.0135,
  'gemini-3.8-flash-lite-tts': 0.009,
};

// [name, Google's description, voice]
export const GEMINI_VOICES = [
  ['Sulafat', 'Warm', 'Female'],
  ['Achernar', 'Soft', 'Female'],
  ['Aoede', 'Breezy', 'Female'],
  ['Autonoe', 'Bright', 'Female'],
  ['Callirrhoe', 'Easy-going', 'Female'],
  ['Despina', 'Smooth', 'Female'],
  ['Erinome', 'Clear', 'Female'],
  ['Gacrux', 'Mature', 'Female'],
  ['Kore', 'Firm', 'Female'],
  ['Laomedeia', 'Upbeat', 'Female'],
  ['Leda', 'Youthful', 'Female'],
  ['Pulcherrima', 'Forward', 'Female'],
  ['Vindemiatrix', 'Gentle', 'Female'],
  ['Zephyr', 'Bright', 'Female'],
  ['Algenib', 'Gravelly', 'Male'],
  ['Achird', 'Friendly', 'Male'],
  ['Algieba', 'Smooth', 'Male'],
  ['Alnilam', 'Firm', 'Male'],
  ['Charon', 'Informative', 'Male'],
  ['Enceladus', 'Breathy', 'Male'],
  ['Fenrir', 'Excitable', 'Male'],
  ['Iapetus', 'Clear', 'Male'],
  ['Orus', 'Firm', 'Male'],
  ['Puck', 'Upbeat', 'Male'],
  ['Rasalgethi', 'Informative', 'Male'],
  ['Sadachbia', 'Lively', 'Male'],
  ['Sadaltager', 'Knowledgeable', 'Male'],
  ['Schedar', 'Even', 'Male'],
  ['Umbriel', 'Easy-going', 'Male'],
  ['Zubenelgenubi', 'Casual', 'Male'],
];

export const STYLES = {
  story: {
    name: 'Storyteller',
    text: 'a warm, immersive audiobook narrator telling a fantasy story; expressive and following the mood of each moment, with natural pauses between beats',
  },
  drama: {
    name: 'Dramatic',
    text: 'a dramatic, cinematic storyteller; intense and emotional, full of tension and gravitas, letting big moments land',
  },
  gentle: {
    name: 'Gentle',
    text: 'soft, calm and gentle, like a bedtime story read slowly and kindly',
  },
};

// Google's daily allowances reset at midnight Pacific time.
const PACIFIC = 'America/Los_Angeles';
export function pacificDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PACIFIC, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function nextReset(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(now).map((p) => [p.type, p.value]),
  );
  const secs = (+parts.hour % 24) * 3600 + +parts.minute * 60 + +parts.second;
  return new Date(now.getTime() - now.getMilliseconds() + (86400 - secs) * 1000);
}
export function resetLabel(now = new Date()) {
  const t = nextReset(now);
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(t);
  const sameDay = t.toDateString() === now.toDateString();
  return sameDay ? `at ${time}` : `at ${time} tomorrow`;
}

export const SAMPLE_TEXT = 'The lantern flickered as the stranger stepped inside, shaking the snow from his cloak.';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const SR = 24000;

export class GeminiError extends Error {
  constructor(kind, message, extra = {}) {
    super(message || kind);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

// Which request format worked last ('interactions' is Google's current API,
// 'generate' is the older generateContent API, which also serves these models).
let flavor = 'interactions';

export async function geminiSpeak({ key, model, voice, style, text, signal, fetchImpl }) {
  if (!key) throw new GeminiError('nokey', 'Gemini voices need a free key from Google. Add it in Narrator settings.');
  const f = fetchImpl || (key.startsWith('TEST-MOCK-KEY') ? mockFetch(key) : globalThis.fetch.bind(globalThis));
  const order = flavor === 'interactions' ? ['interactions', 'generate'] : ['generate', 'interactions'];
  let lastErr = null;
  for (const fl of order) {
    try {
      const pcm = await requestOnce(f, fl, { key, model, voice, style, text, signal });
      flavor = fl;
      return pcm;
    } catch (e) {
      lastErr = e;
      if (!e.tryOtherApi) throw e;
    }
  }
  throw lastErr;
}

function requestBody(fl, { model, voice, style, text }) {
  if (fl === 'interactions') {
    const item = { type: 'text', text };
    if (style) item.annotations = [{ type: 'speech_metadata', style }];
    return {
      model,
      input: [{ type: 'user_input', content: [item] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice }] },
    };
  }
  const part = { text };
  if (style) part.speech_metadata = { style };
  return {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
  };
}

async function readJson(res) {
  const raw = await res.text();
  try {
    return { json: JSON.parse(raw), raw };
  } catch {
    return { json: null, raw };
  }
}

async function requestOnce(f, fl, opts) {
  const url = fl === 'interactions' ? `${BASE}/interactions` : `${BASE}/models/${opts.model}:generateContent`;
  const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': opts.key };
  let res;
  try {
    res = await f(url, { method: 'POST', headers, body: JSON.stringify(requestBody(fl, opts)), signal: opts.signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new GeminiError('network', 'Narrator couldn’t reach Gemini. Check your connection.');
  }
  let { json, raw } = await readJson(res);
  if (!res.ok) throw classify(res.status, json, raw);

  // The Interactions API can hand back a job that is still running.
  for (let i = 0; i < 90 && json && isPending(json); i++) {
    await sleep(1000, opts.signal);
    const id = json.name || (json.id ? `interactions/${json.id}` : null);
    if (!id) break;
    try {
      res = await f(`${BASE}/${id}`, { headers, signal: opts.signal });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw new GeminiError('network', 'Narrator couldn’t reach Gemini. Check your connection.');
    }
    ({ json, raw } = await readJson(res));
    if (!res.ok) throw classify(res.status, json, raw);
  }

  const blocks = collectAudio(json);
  if (!blocks.length) {
    const reason = blockReason(json);
    throw new GeminiError('blocked', reason
      ? `Gemini wouldn’t read this passage (${reason}).`
      : 'Gemini sent back no audio for this passage.', { reason });
  }
  const parts = blocks.map((b) => decodeAudio(b64ToBytes(b.data), b.mime));
  const out = concat(parts);
  if (Array.isArray(json._mockTruth)) out.truth = json._mockTruth;
  return out;
}

function isPending(json) {
  const s = String(json.status || json.state || '').toLowerCase();
  return /pending|queued|running|in_progress|processing/.test(s) && !collectAudio(json).length;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

// Finds every audio block in either API's response, in order.
export function collectAudio(json) {
  const out = [];
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 10) return;
    if (Array.isArray(o)) {
      for (const x of o) walk(x, depth + 1);
      return;
    }
    const mime = String(o.mime_type || o.mimeType || '');
    if (typeof o.data === 'string' && o.data.length > 32 && (o.type === 'audio' || /audio|l16|wav|pcm/i.test(mime))) {
      out.push({ data: o.data, mime });
      return;
    }
    for (const k of Object.keys(o)) if (k !== 'data') walk(o[k], depth + 1);
  };
  walk(json, 0);
  return out;
}

function blockReason(json) {
  if (!json) return '';
  const c = json.candidates?.[0];
  const r = json.promptFeedback?.blockReason || c?.finishReason || json.error?.message || json.status || '';
  return r && !/^(STOP|completed)$/i.test(r) ? String(r).toLowerCase().replace(/_/g, ' ') : '';
}

export function classify(status, json, raw = '') {
  const err = json?.error || {};
  const msg = String(err.message || raw.slice(0, 300) || `HTTP ${status}`);
  const st = String(err.status || '');
  const details = Array.isArray(err.details) ? err.details : [];
  const reasons = details.map((d) => d.reason).filter(Boolean);
  const extra = { status, apiMessage: msg };

  if (reasons.includes('API_KEY_INVALID') || /api key not valid|api_key_invalid|invalid api key/i.test(msg)) {
    return new GeminiError('key', 'Google didn’t accept your Gemini key. Check it in Narrator settings.', extra);
  }
  if (status === 429 || st === 'RESOURCE_EXHAUSTED') {
    const ids = details.flatMap((d) => (d.violations || []).map((v) => `${v.quotaId || ''} ${v.quotaMetric || ''}`)).join(' ');
    const daily = /per ?day|perday|daily/i.test(ids) || /per ?day|daily/i.test(msg) || /limit:\s*0\b/.test(msg);
    const delay = details.find((d) => d.retryDelay)?.retryDelay;
    const retryAfter = delay ? parseFloat(delay) : null;
    return daily
      ? new GeminiError('daily', 'Gemini’s daily limit for this voice model is used up.', extra)
      : new GeminiError('rate', 'Gemini asked Narrator to slow down.', { ...extra, retryAfter });
  }
  if (status === 401 || status === 403 || st === 'PERMISSION_DENIED' || st === 'UNAUTHENTICATED') {
    return new GeminiError('key', `Google refused the request: ${msg}`, extra);
  }
  if (/location is not supported|not available in your (country|region)/i.test(msg)) {
    return new GeminiError('region', 'Gemini isn’t available in your region with this key.', extra);
  }
  if (/billing/i.test(msg) && (st === 'FAILED_PRECONDITION' || status === 400)) {
    return new GeminiError('billing', `Gemini needs billing set up for this: ${msg}`, extra);
  }
  if (status >= 500) return new GeminiError('server', 'Gemini is having trouble right now.', extra);
  if (status === 400 || status === 404) {
    return new GeminiError('other', `Gemini didn’t accept the request: ${msg}`, { ...extra, tryOtherApi: true });
  }
  return new GeminiError('other', `Gemini didn’t accept the request: ${msg}`, extra);
}

function b64ToBytes(b64) {
  const bin = atob(b64.replace(/[\r\n\s]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// WAV (RIFF) or raw 16-bit little-endian PCM, returned as 24 kHz mono floats.
export function decodeAudio(bytes, mime = '') {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  let rate = SR;
  let channels = 1;
  let bits = 16;
  let start = 0;
  let end = bytes.length;
  if (bytes.length >= 12 && tag(0) === 'RIFF' && tag(8) === 'WAVE') {
    let o = 12;
    let found = false;
    while (o + 8 <= bytes.length) {
      const id = tag(o);
      const size = v.getUint32(o + 4, true);
      const body = o + 8;
      if (id === 'fmt ') {
        channels = v.getUint16(body + 2, true) || 1;
        rate = v.getUint32(body + 4, true) || SR;
        bits = v.getUint16(body + 14, true) || 16;
      } else if (id === 'data') {
        start = body;
        end = size === 0 || size === 0xffffffff ? bytes.length : Math.min(bytes.length, body + size);
        found = true;
        break;
      }
      o = body + size + (size & 1);
    }
    if (!found) start = 44;
  } else {
    const m = /rate=(\d+)/i.exec(mime);
    if (m) rate = +m[1];
  }
  const bytesPer = bits / 8;
  const frames = Math.floor((end - start) / (bytesPer * channels));
  let out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) {
      const o = start + (i * channels + c) * bytesPer;
      s += bits === 16 ? v.getInt16(o, true) / 32768 : bits === 32 ? v.getFloat32(o, true) : (bytes[o] - 128) / 128;
    }
    out[i] = s / channels;
  }
  if (rate !== SR) {
    const ratio = rate / SR;
    const n = Math.floor(frames / ratio);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * ratio;
      const a = Math.floor(x);
      const b = Math.min(frames - 1, a + 1);
      r[i] = out[a] + (out[b] - out[a]) * (x - a);
    }
    out = r;
  }
  return out;
}

function concat(parts) {
  if (parts.length === 1) return parts[0];
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function encodeWav(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, SR, true);
  v.setUint32(28, SR * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    v.setInt16(o, Math.round(s * 32767), true);
  }
  return new Uint8Array(buf);
}

// ------------------------------------------------------------------ test ---
// A stand-in for Google's servers, used only when the key is literally
// "TEST-MOCK-KEY…". It answers in the same JSON shapes with tone bursts per
// word, so batching, splitting and timing can be tested without a real key.

function mockFetch(key) {
  const mode = key.slice('TEST-MOCK-KEY'.length).replace(/^-/, '').toUpperCase();
  const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  return async (url, opts) => {
    await new Promise((r) => setTimeout(r, 200));
    if (mode === 'BAD') {
      return json(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } });
    }
    const isInteractions = url.endsWith('/interactions');
    if (mode === 'LEGACY' && isInteractions) {
      return json(404, { error: { code: 404, message: 'Method not found.', status: 'NOT_FOUND' } });
    }
    const req = JSON.parse(opts.body);
    const model = req.model || (/models\/([^:]+)/.exec(url) || [])[1];
    const text = isInteractions ? req.input[0].content.map((c) => c.text).join(' ') : req.contents[0].parts.map((p) => p.text).join(' ');
    if (mode === 'DAILY' && model === GEMINI_MODELS.flash || mode === 'DAILYALL') {
      return json(429, { error: { code: 429, message: 'You exceeded your current quota.', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_requests_per_model_per_day', quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }] } });
    }
    if (mode === 'BLOCK' && /blood/i.test(text)) {
      return isInteractions
        ? json(200, { status: 'failed', steps: [] })
        : json(200, { candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] });
    }
    await new Promise((r) => setTimeout(r, 150 + text.length * 0.6));
    const { samples, truth } = mockSpeech(text);
    const wav = encodeWav(samples);
    let bin = '';
    for (let i = 0; i < wav.length; i += 0x8000) bin += String.fromCharCode.apply(null, wav.subarray(i, i + 0x8000));
    const data = btoa(bin);
    const res = isInteractions
      ? json(200, { id: 'mock', status: 'completed', steps: [{ type: 'user_input' }, { type: 'model_output', content: [{ type: 'audio', mime_type: 'audio/wav', data }] }], _mockTruth: truth })
      : json(200, { candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'audio/wav', data } }] }, finishReason: 'STOP' }], _mockTruth: truth });
    return res;
  };
}

function mockSpeech(text) {
  const tokens = text.match(/<[^>]+>|[\p{L}\p{N}][\p{L}\p{N}'’]*|[,;:]|[.!?…]+|\n\n/gu) || [];
  const parts = [];
  for (const w of tokens) {
    if (w === '\n\n') parts.push({ silence: 0.75 });
    else if (/^[,;:]$/.test(w)) parts.push({ silence: 0.24 });
    else if (/^[.!?…]+$/.test(w)) parts.push({ silence: 0.48 });
    else if (w.startsWith('<')) parts.push({ noise: 0.4 }, { silence: 0.12 });
    else {
      const syl = Math.max(1, (w.toLowerCase().match(/[aeiouy]+/g) || []).length);
      parts.push({ tone: 0.1 + syl * 0.15 }, { silence: 0.035 });
    }
  }
  const total = parts.reduce((s, p) => s + (p.tone || p.silence || p.noise), 0) + 0.2;
  const out = new Float32Array(Math.ceil(total * SR));
  const truth = [];
  let t = 0.08;
  for (const p of parts) {
    const n = Math.floor((p.tone || p.noise || 0) * SR);
    if (p.tone || p.noise) {
      if (p.tone) truth.push(t);
      const a = Math.floor(t * SR);
      for (let i = 0; i < n; i++) {
        const env = Math.min(1, i / 240, (n - i) / 240);
        out[a + i] = p.tone
          ? 0.4 * env * Math.sin((2 * Math.PI * 170 * i) / SR) * (0.7 + 0.3 * Math.sin(i / 800))
          : 0.12 * env * (Math.random() * 2 - 1);
      }
      t += p.tone || p.noise;
    } else t += p.silence;
  }
  return { samples: out, truth };
}

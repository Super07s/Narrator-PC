// Narrator: xAI Grok text-to-speech. Shared by the voice engine and the
// settings page. Returns 24 kHz mono samples and, when Grok sends them, the
// time each character is spoken (for exact word highlighting).
import { decodeAudio, encodeWav } from './gemini.js';

const ENDPOINT = 'https://api.x.ai/v1/tts';
const SR = 24000;

// [id, xAI's description]
export const GROK_VOICES = [
  ['orion', 'Rich, cinematic, resonant'],
  ['zagan', 'Powerful, dramatic'],
  ['lumen', 'Warm, articulate, engaging'],
  ['atlas', 'Confident, commanding'],
  ['leo', 'Authoritative, strong, British'],
  ['eve', 'Energetic, upbeat, British'],
  ['carina', 'Soft, empathetic, soothing'],
  ['luna', 'Gentle, patient, nurturing'],
  ['celeste', 'Compassionate, reassuring'],
  ['aurora', 'Serene, steady, radiant'],
  ['liora', 'Calm, grounded, luminous'],
  ['ara', 'Warm and friendly'],
  ['iris', 'Friendly, upbeat, charming'],
  ['ursa', 'Friendly, warm, steadfast'],
  ['lux', 'Grounded, calm, quietly wise'],
  ['naksh', 'Warm, thoughtful, Indian accent'],
  ['altair', 'Elegant, refined'],
  ['perseus', 'Strong, confident, trustworthy'],
  ['castor', 'Charismatic, easygoing'],
  ['sirius', 'Quick-witted, playful'],
  ['kepler', 'Inventive, charismatic'],
  ['helix', 'Bold, dynamic'],
  ['helios', 'Upbeat, energetic, versatile'],
  ['zenith', 'Sharp, focused, driven'],
  ['cosmo', 'Bright, curious'],
  ['rigel', 'Precise, calm, Australian accent'],
  ['rex', 'Confident and clear'],
  ['sal', 'Smooth and balanced'],
];
export const grokName = (id) => id.charAt(0).toUpperCase() + id.slice(1);

export class GrokError extends Error {
  constructor(kind, message, extra = {}) {
    super(message || kind);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

// Request shapes, best first. If Grok refuses one, Narrator tries the next
// and remembers which worked.
const VARIANTS = [
  { output_format: { codec: 'wav', sample_rate: SR }, with_timestamps: true },
  { output_format: { codec: 'wav', sample_rate: SR } },
  {},
];
const variants = new Map(); // key -> the request shape that worked

export async function grokSpeak({ key, voice, text, signal, fetchImpl }) {
  if (!key) throw new GrokError('nokey', 'Grok voices need a key from xAI. Add it in Narrator settings.');
  const f = fetchImpl || (key.startsWith('TEST-MOCK-XAI') ? mockFetch(key) : globalThis.fetch.bind(globalThis));
  let lastErr = null;
  for (let v = variants.get(key) || 0; v < VARIANTS.length; v++) {
    try {
      const out = await requestOnce(f, VARIANTS[v], { key, voice, text, signal });
      variants.set(key, v);
      return out;
    } catch (e) {
      lastErr = e;
      if (!e.tryNext) throw e;
    }
  }
  throw lastErr;
}

async function requestOnce(f, shape, { key, voice, text, signal }) {
  let res;
  try {
    res = await f(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice_id: voice, language: 'en', ...shape }),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new GrokError('network', 'Narrator couldn’t reach Grok. Check your connection.');
  }
  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let json = null;
    try { json = JSON.parse(raw); } catch {}
    throw classify(res.status, json, raw, res.headers.get('retry-after'));
  }
  let bytes;
  let marks = null;
  if (/json/i.test(type)) {
    const json = await res.json();
    const b64 = findAudio(json);
    if (!b64) throw new GrokError('other', 'Grok sent back no audio.', { tryNext: true });
    bytes = b64ToBytes(b64);
    marks = readMarks(json);
  } else {
    bytes = new Uint8Array(await res.arrayBuffer());
  }
  const pcm = await decodeAny(bytes, type);
  if (marks && Array.isArray(marks.truth)) pcm.truth = marks.truth;
  return { pcm, marks };
}

export function classify(status, json, raw = '', retryAfter = null) {
  const msg = String(json?.error?.message || json?.error || json?.message || raw.slice(0, 300) || `HTTP ${status}`);
  const extra = { status, apiMessage: msg };
  if (status === 401 || status === 403) return new GrokError('key', 'xAI didn’t accept your Grok key. Check it in Narrator settings.', extra);
  if (status === 402 || /credit|balance|insufficient|spending limit|billing/i.test(msg)) {
    return new GrokError('credits', 'Your xAI account is out of credit. Top it up in the xAI console.', extra);
  }
  if (status === 429) return new GrokError('rate', 'Grok asked Narrator to slow down.', { ...extra, retryAfter: retryAfter ? parseFloat(retryAfter) : null });
  if (status >= 500) return new GrokError('server', 'Grok is having trouble right now.', extra);
  if (status === 400 || status === 404 || status === 415 || status === 422) {
    return new GrokError('other', `Grok didn’t accept the request: ${msg}`, { ...extra, tryNext: true });
  }
  return new GrokError('other', `Grok didn’t accept the request: ${msg}`, extra);
}

function findAudio(json) {
  for (const k of ['audio', 'audio_base64', 'audioBase64', 'data', 'audio_data']) {
    if (typeof json?.[k] === 'string' && json[k].length > 32) return json[k];
    if (typeof json?.[k]?.data === 'string') return json[k].data;
  }
  let best = '';
  const walk = (o, d) => {
    if (!o || typeof o !== 'object' || d > 6) return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string' && v.length > best.length && v.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(v.slice(0, 200)) && !/char/i.test(k)) best = v;
      else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, d + 1);
    }
  };
  walk(json, 0);
  return best || null;
}

// graph_chars + graph_times -> { chars, starts, ends } (times in seconds)
export function readMarks(json) {
  const src = json?.graph_chars ? json : json?.timestamps || json?.alignment || json;
  let chars = src?.graph_chars ?? src?.chars;
  let times = src?.graph_times ?? src?.times;
  if (!chars || !times) return null;
  if (typeof chars === 'string') chars = [...chars];
  const n = chars.length;
  const starts = new Array(n);
  const ends = new Array(n);
  if (Array.isArray(times[0])) {
    for (let i = 0; i < n; i++) [starts[i], ends[i]] = [+times[i]?.[0], +times[i]?.[1]];
  } else if (times[0] && typeof times[0] === 'object') {
    for (let i = 0; i < n; i++) [starts[i], ends[i]] = [+(times[i]?.start ?? times[i]?.s), +(times[i]?.end ?? times[i]?.e)];
  } else if (times.length === 2 * n) {
    for (let i = 0; i < n; i++) [starts[i], ends[i]] = [+times[2 * i], +times[2 * i + 1]];
  } else if (times.length === n) {
    for (let i = 0; i < n; i++) {
      starts[i] = +times[i];
      ends[i] = i + 1 < n ? +times[i + 1] : +times[i] + 0.08;
    }
  } else return null;
  if (!starts.every((x) => x === x)) return null;
  return { chars: chars.map(String), starts, ends, truth: json?._mockTruth };
}

function b64ToBytes(b64) {
  const bin = atob(b64.replace(/[\r\n\s]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function decodeAny(bytes, type) {
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (head === 'RIFF' || /pcm|l16/i.test(type)) return decodeAudio(bytes, type.includes('rate=') ? type : 'audio/L16;rate=24000');
  // MP3 or anything else the browser can decode, resampled to 24 kHz
  const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Ctx) throw new GrokError('other', 'This browser can’t decode Grok’s audio.');
  const ctx = new Ctx(1, 1, SR);
  const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const ch = buf.getChannelData(0);
  if (buf.numberOfChannels === 1) return new Float32Array(ch);
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return out;
}

// ------------------------------------------------------------------ test ---
// A stand-in for xAI's servers, used only when the key is literally
// "TEST-MOCK-XAI…": tone bursts per word plus per-character timings.

function mockFetch(key) {
  const mode = key.slice('TEST-MOCK-XAI'.length).replace(/^-/, '').toUpperCase();
  const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  return async (url, opts) => {
    await new Promise((r) => setTimeout(r, 150));
    if (mode === 'BAD') return json(401, { error: 'Incorrect API key provided.' });
    if (mode === 'BROKE') return json(402, { error: 'Your team has run out of credits.' });
    const req = JSON.parse(opts.body);
    if (mode === 'NOTS' && req.with_timestamps) return json(400, { error: 'with_timestamps is not supported for this codec' });
    await new Promise((r) => setTimeout(r, 100 + req.text.length * 0.5));
    const { samples, chars, times, truth } = mockSpeech(req.text);
    const wav = encodeWav(samples);
    if (!req.with_timestamps) return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    let bin = '';
    for (let i = 0; i < wav.length; i += 0x8000) bin += String.fromCharCode.apply(null, wav.subarray(i, i + 0x8000));
    return json(200, { audio: btoa(bin), graph_chars: chars, graph_times: times, duration: samples.length / SR, _mockTruth: truth });
  };
}

// Speaks word by word; tags like [sigh] become a short noise and are left out
// of the character timings, as a real service might do.
function mockSpeech(text) {
  const out = [];
  const chars = [];
  const times = [];
  const truth = [];
  let t = 0.08;
  const re = /\[[^\]]+\]|<[^>]+>|[\p{L}\p{N}][\p{L}\p{N}'’]*|\s+|[^\s]/gu;
  const parts = [];
  let m;
  while ((m = re.exec(text))) parts.push(m[0]);
  const plan = [];
  for (const p of parts) {
    if (/^\[.*\]$/.test(p)) plan.push({ noise: 0.35 }, { gap: 0.1 });
    else if (/^<.*>$/.test(p)) continue;
    else if (/^\s+$/.test(p)) plan.push({ chars: [' '], gap: p.includes('\n') ? 0.6 : 0.035 });
    else if (/^[,;:]$/.test(p)) plan.push({ chars: [p], gap: 0.24 });
    else if (/^[.!?…]$/.test(p)) plan.push({ chars: [p], gap: 0.45 });
    else if (/^[\p{L}\p{N}]/u.test(p)) {
      const syl = Math.max(1, (p.toLowerCase().match(/[aeiouy]+/g) || []).length);
      plan.push({ word: p, tone: 0.1 + syl * 0.15 });
    } else plan.push({ chars: [p], gap: 0.02 });
  }
  const total = plan.reduce((s, p) => s + (p.tone || p.noise || p.gap || 0), 0) + 0.3;
  const samples = new Float32Array(Math.ceil(total * SR));
  for (const p of plan) {
    if (p.tone || p.noise) {
      const n = Math.floor((p.tone || p.noise) * SR);
      const a = Math.floor(t * SR);
      for (let i = 0; i < n; i++) {
        const env = Math.min(1, i / 240, (n - i) / 240);
        samples[a + i] = p.tone ? 0.4 * env * Math.sin((2 * Math.PI * 160 * i) / SR) * (0.7 + 0.3 * Math.sin(i / 700)) : 0.1 * env * (Math.random() * 2 - 1);
      }
      if (p.word) {
        truth.push(t);
        const step = p.tone / p.word.length;
        [...p.word].forEach((c, i) => {
          chars.push(c);
          times.push([+(t + i * step).toFixed(3), +(t + (i + 1) * step).toFixed(3)]);
        });
      }
      t += p.tone || p.noise;
    } else {
      for (const c of p.chars || []) {
        chars.push(c);
        times.push([+t.toFixed(3), +(t + p.gap).toFixed(3)]);
      }
      t += p.gap || 0;
    }
  }
  return { samples, chars, times, truth };
}

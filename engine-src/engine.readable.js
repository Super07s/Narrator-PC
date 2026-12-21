// Narrator voice engine: readable copy.
//
// app/ext/offscreen.js is the built engine: this code bundled together with
// kokoro-js, Transformers.js, ONNX Runtime Web and phonemizer (see
// THIRD_PARTY_NOTICES.md). The engine's original source file was lost, so this
// is its part of the bundle, unminified, for reading and changing. Short
// names like `Se` or `QA` are what the bundler left; the Gemini and Grok parts
// at the top have their full sources in app/ext/gemini.js and app/ext/xai.js.
//
// Rough map:
//   Se       the reading in progress (doc, unit, word, voice, playing)
//   QA / hs  the audio elements for reading and for voice samples
//   yA       the free voice model's state (loading / ready, GPU or CPU)
//   un()     loads the free voice (tries the graphics card, then the CPU)
//   Eo()     makes and plays one sentence
//   Rk()     handles messages from the player (load, play, pause, seek...)

var I0 = { flash: "gemini-3.8-flash-tts", lite: "gemini-3.8-flash-lite-tts" };
var tk = "America/Los_Angeles";
function QI(s = new Date()) {
  let i = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: tk,
        hourCycle: "h23",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      })
        .formatToParts(s)
        .map((d) => [d.type, d.value]),
    ),
    o = (+i.hour % 24) * 3600 + +i.minute * 60 + +i.second;
  return new Date(s.getTime() - s.getMilliseconds() + (86400 - o) * 1e3);
}
var Tl = "The lantern flickered as the stranger stepped inside, shaking the snow from his cloak.",
  Tu = "https://generativelanguage.googleapis.com/v1beta",
  Gs = 24e3,
  la = class extends Error {
    constructor(i, o, d = {}) {
      (super(o || i), (this.kind = i), Object.assign(this, d));
    }
  },
  PI = "interactions";
async function SI({ key: s, model: i, voice: o, style: d, text: p, signal: C, fetchImpl: h }) {
  if (!s) throw new la("nokey", "Gemini voices need a free key from Google. Add it in Narrator settings.");
  let I = h || (s.startsWith("TEST-MOCK-KEY") ? lk(s) : globalThis.fetch.bind(globalThis)),
    k = PI === "interactions" ? ["interactions", "generate"] : ["generate", "interactions"],
    E = null;
  for (let y of k)
    try {
      let v = await rk(I, y, { key: s, model: i, voice: o, style: d, text: p, signal: C });
      return ((PI = y), v);
    } catch (v) {
      if (((E = v), !v.tryOtherApi)) throw v;
    }
  throw E;
}
function Ak(s, { model: i, voice: o, style: d, text: p }) {
  if (s === "interactions") {
    let h = { type: "text", text: p };
    return (
      d && (h.annotations = [{ type: "speech_metadata", style: d }]),
      {
        model: i,
        input: [{ type: "user_input", content: [h] }],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice: o }] },
      }
    );
  }
  let C = { text: p };
  return (
    d && (C.speech_metadata = { style: d }),
    {
      contents: [{ role: "user", parts: [C] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { voice: o } } },
    }
  );
}
async function GI(s) {
  let i = await s.text();
  try {
    return { json: JSON.parse(i), raw: i };
  } catch {
    return { json: null, raw: i };
  }
}
async function rk(s, i, o) {
  let d = i === "interactions" ? `${Tu}/interactions` : `${Tu}/models/${o.model}:generateContent`,
    p = { "Content-Type": "application/json", "x-goog-api-key": o.key },
    C;
  try {
    C = await s(d, { method: "POST", headers: p, body: JSON.stringify(Ak(i, o)), signal: o.signal });
  } catch (v) {
    throw v?.name === "AbortError"
      ? v
      : new la("network", "Narrator couldn\u2019t reach Gemini. Check your connection.");
  }
  let { json: h, raw: I } = await GI(C);
  if (!C.ok) throw FI(C.status, h, I);
  for (let v = 0; v < 90 && h && ak(h); v++) {
    await sk(1e3, o.signal);
    let x = h.name || (h.id ? `interactions/${h.id}` : null);
    if (!x) break;
    try {
      C = await s(`${Tu}/${x}`, { headers: p, signal: o.signal });
    } catch (Q) {
      throw Q?.name === "AbortError"
        ? Q
        : new la("network", "Narrator couldn\u2019t reach Gemini. Check your connection.");
    }
    if ((({ json: h, raw: I } = await GI(C)), !C.ok)) throw FI(C.status, h, I);
  }
  let k = OI(h);
  if (!k.length) {
    let v = ok(h);
    throw new la(
      "blocked",
      v ? `Gemini wouldn\u2019t read this passage (${v}).` : "Gemini sent back no audio for this passage.",
      { reason: v },
    );
  }
  let E = k.map((v) => Pu(ik(v.data), v.mime)),
    y = nk(E);
  return (Array.isArray(h._mockTruth) && (y.truth = h._mockTruth), y);
}
function ak(s) {
  let i = String(s.status || s.state || "").toLowerCase();
  return /pending|queued|running|in_progress|processing/.test(i) && !OI(s).length;
}
function sk(s, i) {
  return new Promise((o, d) => {
    let p = setTimeout(o, s);
    i?.addEventListener(
      "abort",
      () => {
        (clearTimeout(p), d(new DOMException("Aborted", "AbortError")));
      },
      { once: !0 },
    );
  });
}
function OI(s) {
  let i = [],
    o = (d, p) => {
      if (!d || typeof d != "object" || p > 10) return;
      if (Array.isArray(d)) {
        for (let h of d) o(h, p + 1);
        return;
      }
      let C = String(d.mime_type || d.mimeType || "");
      if (
        typeof d.data == "string" &&
        d.data.length > 32 &&
        (d.type === "audio" || /audio|l16|wav|pcm/i.test(C))
      ) {
        i.push({ data: d.data, mime: C });
        return;
      }
      for (let h of Object.keys(d)) h !== "data" && o(d[h], p + 1);
    };
  return (o(s, 0), i);
}
function ok(s) {
  if (!s) return "";
  let i = s.candidates?.[0],
    o = s.promptFeedback?.blockReason || i?.finishReason || s.error?.message || s.status || "";
  return o && !/^(STOP|completed)$/i.test(o) ? String(o).toLowerCase().replace(/_/g, " ") : "";
}
function FI(s, i, o = "") {
  let d = i?.error || {},
    p = String(d.message || o.slice(0, 300) || `HTTP ${s}`),
    C = String(d.status || ""),
    h = Array.isArray(d.details) ? d.details : [],
    I = h.map((E) => E.reason).filter(Boolean),
    k = { status: s, apiMessage: p };
  if (I.includes("API_KEY_INVALID") || /api key not valid|api_key_invalid|invalid api key/i.test(p))
    return new la("key", "Google didn\u2019t accept your Gemini key. Check it in Narrator settings.", k);
  if (s === 429 || C === "RESOURCE_EXHAUSTED") {
    let E = h
        .flatMap((Q) => (Q.violations || []).map((G) => `${G.quotaId || ""} ${G.quotaMetric || ""}`))
        .join(" "),
      y = /per ?day|perday|daily/i.test(E) || /per ?day|daily/i.test(p) || /limit:\s*0\b/.test(p),
      v = h.find((Q) => Q.retryDelay)?.retryDelay,
      x = v ? parseFloat(v) : null;
    return y
      ? new la("daily", "Gemini\u2019s daily limit for this voice model is used up.", k)
      : new la("rate", "Gemini asked Narrator to slow down.", { ...k, retryAfter: x });
  }
  return s === 401 || s === 403 || C === "PERMISSION_DENIED" || C === "UNAUTHENTICATED"
    ? new la("key", `Google refused the request: ${p}`, k)
    : /location is not supported|not available in your (country|region)/i.test(p)
      ? new la("region", "Gemini isn\u2019t available in your region with this key.", k)
      : /billing/i.test(p) && (C === "FAILED_PRECONDITION" || s === 400)
        ? new la("billing", `Gemini needs billing set up for this: ${p}`, k)
        : s >= 500
          ? new la("server", "Gemini is having trouble right now.", k)
          : s === 400 || s === 404
            ? new la("other", `Gemini didn\u2019t accept the request: ${p}`, { ...k, tryOtherApi: !0 })
            : new la("other", `Gemini didn\u2019t accept the request: ${p}`, k);
}
function ik(s) {
  let i = atob(s.replace(/[\r\n\s]/g, "")),
    o = new Uint8Array(i.length);
  for (let d = 0; d < i.length; d++) o[d] = i.charCodeAt(d);
  return o;
}
function Pu(s, i = "") {
  let o = new DataView(s.buffer, s.byteOffset, s.byteLength),
    d = (x) => String.fromCharCode(s[x], s[x + 1], s[x + 2], s[x + 3]),
    p = Gs,
    C = 1,
    h = 16,
    I = 0,
    k = s.length;
  if (s.length >= 12 && d(0) === "RIFF" && d(8) === "WAVE") {
    let x = 12,
      Q = !1;
    for (; x + 8 <= s.length;) {
      let G = d(x),
        O = o.getUint32(x + 4, !0),
        Y = x + 8;
      if (G === "fmt ")
        ((C = o.getUint16(Y + 2, !0) || 1),
          (p = o.getUint32(Y + 4, !0) || Gs),
          (h = o.getUint16(Y + 14, !0) || 16));
      else if (G === "data") {
        ((I = Y), (k = O === 0 || O === 4294967295 ? s.length : Math.min(s.length, Y + O)), (Q = !0));
        break;
      }
      x = Y + O + (O & 1);
    }
    Q || (I = 44);
  } else {
    let x = /rate=(\d+)/i.exec(i);
    x && (p = +x[1]);
  }
  let E = h / 8,
    y = Math.floor((k - I) / (E * C)),
    v = new Float32Array(y);
  for (let x = 0; x < y; x++) {
    let Q = 0;
    for (let G = 0; G < C; G++) {
      let O = I + (x * C + G) * E;
      Q += h === 16 ? o.getInt16(O, !0) / 32768 : h === 32 ? o.getFloat32(O, !0) : (s[O] - 128) / 128;
    }
    v[x] = Q / C;
  }
  if (p !== Gs) {
    let x = p / Gs,
      Q = Math.floor(y / x),
      G = new Float32Array(Q);
    for (let O = 0; O < Q; O++) {
      let Y = O * x,
        z = Math.floor(Y),
        S = Math.min(y - 1, z + 1);
      G[O] = v[z] + (v[S] - v[z]) * (Y - z);
    }
    v = G;
  }
  return v;
}
function nk(s) {
  if (s.length === 1) return s[0];
  let i = s.reduce((p, C) => p + C.length, 0),
    o = new Float32Array(i),
    d = 0;
  for (let p of s) (o.set(p, d), (d += p.length));
  return o;
}
function gi(s) {
  let i = new ArrayBuffer(44 + s.length * 2),
    o = new DataView(i),
    d = (C, h) => {
      for (let I = 0; I < h.length; I++) o.setUint8(C + I, h.charCodeAt(I));
    };
  (d(0, "RIFF"),
    o.setUint32(4, 36 + s.length * 2, !0),
    d(8, "WAVE"),
    d(12, "fmt "),
    o.setUint32(16, 16, !0),
    o.setUint16(20, 1, !0),
    o.setUint16(22, 1, !0),
    o.setUint32(24, Gs, !0),
    o.setUint32(28, Gs * 2, !0),
    o.setUint16(32, 2, !0),
    o.setUint16(34, 16, !0),
    d(36, "data"),
    o.setUint32(40, s.length * 2, !0));
  let p = 44;
  for (let C = 0; C < s.length; C++, p += 2) {
    let h = Math.max(-1, Math.min(1, s[C] || 0));
    o.setInt16(p, Math.round(h * 32767), !0);
  }
  return new Uint8Array(i);
}
function lk(s) {
  let i = s.slice(13).replace(/^-/, "").toUpperCase(),
    o = (d, p) =>
      new Response(JSON.stringify(p), { status: d, headers: { "Content-Type": "application/json" } });
  return async (d, p) => {
    if ((await new Promise((O) => setTimeout(O, 200)), i === "BAD"))
      return o(400, {
        error: {
          code: 400,
          message: "API key not valid. Please pass a valid API key.",
          status: "INVALID_ARGUMENT",
          details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }],
        },
      });
    let C = d.endsWith("/interactions");
    if (i === "LEGACY" && C)
      return o(404, { error: { code: 404, message: "Method not found.", status: "NOT_FOUND" } });
    let h = JSON.parse(p.body),
      I = h.model || (/models\/([^:]+)/.exec(d) || [])[1],
      k = C
        ? h.input[0].content.map((O) => O.text).join(" ")
        : h.contents[0].parts.map((O) => O.text).join(" ");
    if ((i === "DAILY" && I === I0.flash) || i === "DAILYALL")
      return o(429, {
        error: {
          code: 429,
          message: "You exceeded your current quota.",
          status: "RESOURCE_EXHAUSTED",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.QuotaFailure",
              violations: [
                {
                  quotaMetric: "generativelanguage.googleapis.com/generate_requests_per_model_per_day",
                  quotaId: "GenerateRequestsPerDayPerProjectPerModel",
                },
              ],
            },
          ],
        },
      });
    if (i === "BLOCK" && /blood/i.test(k))
      return C
        ? o(200, { status: "failed", steps: [] })
        : o(200, { candidates: [{ finishReason: "PROHIBITED_CONTENT" }] });
    await new Promise((O) => setTimeout(O, 150 + k.length * 0.6));
    let { samples: E, truth: y } = ck(k),
      v = gi(E),
      x = "";
    for (let O = 0; O < v.length; O += 32768) x += String.fromCharCode.apply(null, v.subarray(O, O + 32768));
    let Q = btoa(x);
    return C
      ? o(200, {
          id: "mock",
          status: "completed",
          steps: [
            { type: "user_input" },
            { type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: Q }] },
          ],
          _mockTruth: y,
        })
      : o(200, {
          candidates: [
            {
              content: { role: "model", parts: [{ inlineData: { mimeType: "audio/wav", data: Q } }] },
              finishReason: "STOP",
            },
          ],
          _mockTruth: y,
        });
  };
}
function ck(s) {
  let i = s.match(/<[^>]+>|[\p{L}\p{N}][\p{L}\p{N}'’]*|[,;:]|[.!?…]+|\n\n/gu) || [],
    o = [];
  for (let I of i)
    if (
      I ===
      `

`
    )
      o.push({ silence: 0.75 });
    else if (/^[,;:]$/.test(I)) o.push({ silence: 0.24 });
    else if (/^[.!?…]+$/.test(I)) o.push({ silence: 0.48 });
    else if (I.startsWith("<")) o.push({ noise: 0.4 }, { silence: 0.12 });
    else {
      let k = Math.max(1, (I.toLowerCase().match(/[aeiouy]+/g) || []).length);
      o.push({ tone: 0.1 + k * 0.15 }, { silence: 0.035 });
    }
  let d = o.reduce((I, k) => I + (k.tone || k.silence || k.noise), 0) + 0.2,
    p = new Float32Array(Math.ceil(d * Gs)),
    C = [],
    h = 0.08;
  for (let I of o) {
    let k = Math.floor((I.tone || I.noise || 0) * Gs);
    if (I.tone || I.noise) {
      I.tone && C.push(h);
      let E = Math.floor(h * Gs);
      for (let y = 0; y < k; y++) {
        let v = Math.min(1, y / 240, (k - y) / 240);
        p[E + y] = I.tone
          ? 0.4 * v * Math.sin((2 * Math.PI * 170 * y) / Gs) * (0.7 + 0.3 * Math.sin(y / 800))
          : 0.12 * v * (Math.random() * 2 - 1);
      }
      h += I.tone || I.noise;
    } else h += I.silence;
  }
  return { samples: p, truth: C };
}
var dk = "https://api.x.ai/v1/tts",
  xo = 24e3;
var Ja = class extends Error {
    constructor(i, o, d = {}) {
      (super(o || i), (this.kind = i), Object.assign(this, d));
    }
  },
  LI = [
    { output_format: { codec: "wav", sample_rate: xo }, with_timestamps: !0 },
    { output_format: { codec: "wav", sample_rate: xo } },
    {},
  ],
  zI = new Map();
async function NI({ key: s, voice: i, text: o, signal: d, fetchImpl: p }) {
  if (!s) throw new Ja("nokey", "Grok voices need a key from xAI. Add it in Narrator settings.");
  let C = p || (s.startsWith("TEST-MOCK-XAI") ? bk(s) : globalThis.fetch.bind(globalThis)),
    h = null;
  for (let I = zI.get(s) || 0; I < LI.length; I++)
    try {
      let k = await gk(C, LI[I], { key: s, voice: i, text: o, signal: d });
      return (zI.set(s, I), k);
    } catch (k) {
      if (((h = k), !k.tryNext)) throw k;
    }
  throw h;
}
async function gk(s, i, { key: o, voice: d, text: p, signal: C }) {
  let h;
  try {
    h = await s(dk, {
      method: "POST",
      headers: { Authorization: `Bearer ${o}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: p, voice_id: d, language: "en", ...i }),
      signal: C,
    });
  } catch (v) {
    throw v?.name === "AbortError"
      ? v
      : new Ja("network", "Narrator couldn\u2019t reach Grok. Check your connection.");
  }
  let I = h.headers.get("content-type") || "";
  if (!h.ok) {
    let v = await h.text().catch(() => ""),
      x = null;
    try {
      x = JSON.parse(v);
    } catch {}
    throw fk(h.status, x, v, h.headers.get("retry-after"));
  }
  let k,
    E = null;
  if (/json/i.test(I)) {
    let v = await h.json(),
      x = pk(v);
    if (!x) throw new Ja("other", "Grok sent back no audio.", { tryNext: !0 });
    ((k = hk(x)), (E = mk(v)));
  } else k = new Uint8Array(await h.arrayBuffer());
  let y = await Ck(k, I);
  return (E && Array.isArray(E.truth) && (y.truth = E.truth), { pcm: y, marks: E });
}
function fk(s, i, o = "", d = null) {
  let p = String(i?.error?.message || i?.error || i?.message || o.slice(0, 300) || `HTTP ${s}`),
    C = { status: s, apiMessage: p };
  return s === 401 || s === 403
    ? new Ja("key", "xAI didn\u2019t accept your Grok key. Check it in Narrator settings.", C)
    : s === 402 || /credit|balance|insufficient|spending limit|billing/i.test(p)
      ? new Ja("credits", "Your xAI account is out of credit. Top it up in the xAI console.", C)
      : s === 429
        ? new Ja("rate", "Grok asked Narrator to slow down.", { ...C, retryAfter: d ? parseFloat(d) : null })
        : s >= 500
          ? new Ja("server", "Grok is having trouble right now.", C)
          : s === 400 || s === 404 || s === 415 || s === 422
            ? new Ja("other", `Grok didn\u2019t accept the request: ${p}`, { ...C, tryNext: !0 })
            : new Ja("other", `Grok didn\u2019t accept the request: ${p}`, C);
}
function pk(s) {
  for (let d of ["audio", "audio_base64", "audioBase64", "data", "audio_data"]) {
    if (typeof s?.[d] == "string" && s[d].length > 32) return s[d];
    if (typeof s?.[d]?.data == "string") return s[d].data;
  }
  let i = "",
    o = (d, p) => {
      if (!(!d || typeof d != "object" || p > 6))
        for (let [C, h] of Object.entries(d))
          typeof h == "string" &&
          h.length > i.length &&
          h.length > 200 &&
          /^[A-Za-z0-9+/=\s]+$/.test(h.slice(0, 200)) &&
          !/char/i.test(C)
            ? (i = h)
            : h && typeof h == "object" && !Array.isArray(h) && o(h, p + 1);
    };
  return (o(s, 0), i || null);
}
function mk(s) {
  let i = s?.graph_chars ? s : s?.timestamps || s?.alignment || s,
    o = i?.graph_chars ?? i?.chars,
    d = i?.graph_times ?? i?.times;
  if (!o || !d) return null;
  typeof o == "string" && (o = [...o]);
  let p = o.length,
    C = new Array(p),
    h = new Array(p);
  if (Array.isArray(d[0])) for (let I = 0; I < p; I++) [C[I], h[I]] = [+d[I]?.[0], +d[I]?.[1]];
  else if (d[0] && typeof d[0] == "object")
    for (let I = 0; I < p; I++) [C[I], h[I]] = [+(d[I]?.start ?? d[I]?.s), +(d[I]?.end ?? d[I]?.e)];
  else if (d.length === 2 * p) for (let I = 0; I < p; I++) [C[I], h[I]] = [+d[2 * I], +d[2 * I + 1]];
  else if (d.length === p)
    for (let I = 0; I < p; I++) ((C[I] = +d[I]), (h[I] = I + 1 < p ? +d[I + 1] : +d[I] + 0.08));
  else return null;
  return C.every((I) => I === I) ? { chars: o.map(String), starts: C, ends: h, truth: s?._mockTruth } : null;
}
function hk(s) {
  let i = atob(s.replace(/[\r\n\s]/g, "")),
    o = new Uint8Array(i.length);
  for (let d = 0; d < i.length; d++) o[d] = i.charCodeAt(d);
  return o;
}
async function Ck(s, i) {
  if (String.fromCharCode(s[0], s[1], s[2], s[3]) === "RIFF" || /pcm|l16/i.test(i))
    return Pu(s, i.includes("rate=") ? i : "audio/L16;rate=24000");
  let d = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!d) throw new Ja("other", "This browser can\u2019t decode Grok\u2019s audio.");
  let C = await new d(1, 1, xo).decodeAudioData(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)),
    h = C.getChannelData(0);
  if (C.numberOfChannels === 1) return new Float32Array(h);
  let I = new Float32Array(C.length);
  for (let k = 0; k < C.numberOfChannels; k++) {
    let E = C.getChannelData(k);
    for (let y = 0; y < I.length; y++) I[y] += E[y] / C.numberOfChannels;
  }
  return I;
}
function bk(s) {
  let i = s.slice(13).replace(/^-/, "").toUpperCase(),
    o = (d, p) =>
      new Response(JSON.stringify(p), { status: d, headers: { "Content-Type": "application/json" } });
  return async (d, p) => {
    if ((await new Promise((x) => setTimeout(x, 150)), i === "BAD"))
      return o(401, { error: "Incorrect API key provided." });
    if (i === "BROKE") return o(402, { error: "Your team has run out of credits." });
    let C = JSON.parse(p.body);
    if (i === "NOTS" && C.with_timestamps)
      return o(400, { error: "with_timestamps is not supported for this codec" });
    await new Promise((x) => setTimeout(x, 100 + C.text.length * 0.5));
    let { samples: h, chars: I, times: k, truth: E } = Ik(C.text),
      y = gi(h);
    if (!C.with_timestamps) return new Response(y, { status: 200, headers: { "Content-Type": "audio/wav" } });
    let v = "";
    for (let x = 0; x < y.length; x += 32768) v += String.fromCharCode.apply(null, y.subarray(x, x + 32768));
    return o(200, { audio: btoa(v), graph_chars: I, graph_times: k, duration: h.length / xo, _mockTruth: E });
  };
}
function Ik(s) {
  let i = [],
    o = [],
    d = [],
    p = [],
    C = 0.08,
    h = /\[[^\]]+\]|<[^>]+>|[\p{L}\p{N}][\p{L}\p{N}'’]*|\s+|[^\s]/gu,
    I = [],
    k;
  for (; (k = h.exec(s));) I.push(k[0]);
  let E = [];
  for (let x of I)
    if (/^\[.*\]$/.test(x)) E.push({ noise: 0.35 }, { gap: 0.1 });
    else {
      if (/^<.*>$/.test(x)) continue;
      if (/^\s+$/.test(x))
        E.push({
          chars: [" "],
          gap: x.includes(`
`)
            ? 0.6
            : 0.035,
        });
      else if (/^[,;:]$/.test(x)) E.push({ chars: [x], gap: 0.24 });
      else if (/^[.!?…]$/.test(x)) E.push({ chars: [x], gap: 0.45 });
      else if (/^[\p{L}\p{N}]/u.test(x)) {
        let Q = Math.max(1, (x.toLowerCase().match(/[aeiouy]+/g) || []).length);
        E.push({ word: x, tone: 0.1 + Q * 0.15 });
      } else E.push({ chars: [x], gap: 0.02 });
    }
  let y = E.reduce((x, Q) => x + (Q.tone || Q.noise || Q.gap || 0), 0) + 0.3,
    v = new Float32Array(Math.ceil(y * xo));
  for (let x of E)
    if (x.tone || x.noise) {
      let Q = Math.floor((x.tone || x.noise) * xo),
        G = Math.floor(C * xo);
      for (let O = 0; O < Q; O++) {
        let Y = Math.min(1, O / 240, (Q - O) / 240);
        v[G + O] = x.tone
          ? 0.4 * Y * Math.sin((2 * Math.PI * 160 * O) / xo) * (0.7 + 0.3 * Math.sin(O / 700))
          : 0.1 * Y * (Math.random() * 2 - 1);
      }
      if (x.word) {
        p.push(C);
        let O = x.tone / x.word.length;
        [...x.word].forEach((Y, z) => {
          (o.push(Y), d.push([+(C + z * O).toFixed(3), +(C + (z + 1) * O).toFixed(3)]));
        });
      }
      C += x.tone || x.noise;
    } else {
      for (let Q of x.chars || []) (o.push(Q), d.push([+C.toFixed(3), +(C + x.gap).toFixed(3)]));
      C += x.gap || 0;
    }
  return { samples: v, chars: o, times: d, truth: p };
}
rn.allowLocalModels = !1;
rn.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL("ort/");
rn.backends.onnx.wasm.numThreads = self.crossOriginIsolated
  ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1))
  : 1;
var Cr = 24e3,
  jI = 0.05,
  wk = 0.16,
  kk = [
    { id: "DevAmarnadh/Kokoro-82M-v1.0-ONNX-webgpu", dtype: "fp32", device: "webgpu", label: "GPU" },
    { id: "echo-dust/kokoro-82m", dtype: "fp32", device: "webgpu", label: "GPU" },
    { id: "onnx-community/Kokoro-82M-v1.0-ONNX", dtype: "fp32", device: "webgpu", label: "GPU" },
  ],
  Mk = { id: "onnx-community/Kokoro-82M-v1.0-ONNX", dtype: "q8", device: "wasm", label: "CPU" },
  w0 = 4e3,
  E0 = (s) => typeof s == "string" && s.startsWith("gemini:"),
  pi = (s) => typeof s == "string" && s.startsWith("grok:"),
  vo = (s) => E0(s) || pi(s),
  Ql = (s) => s.slice(s.indexOf(":") + 1),
  yA = {
    state: "idle",
    device: null,
    progress: 0,
    detail: "",
    error: null,
    mode: null,
    tts: null,
    loading: null,
    gpuNoise: !1,
    skipGpu: !1,
  };
function YI() {
  return {
    type: "engine",
    state: yA.state,
    device: yA.device,
    progress: yA.progress,
    detail: yA.detail,
    error: yA.error,
    gpuNoise: yA.gpuNoise,
  };
}
function fi(s) {
  (Object.assign(yA, s), Nk(YI()));
}
async function xk() {
  try {
    return navigator.gpu ? !!(await navigator.gpu.requestAdapter()) : !1;
  } catch {
    return !1;
  }
}
function Ek() {
  let s = new Map(),
    i = 0;
  return (o) => {
    if (!(!o || !o.file) && (o.status === "progress" || o.status === "done")) {
      let d = s.get(o.file) || { loaded: 0, total: 0 };
      (o.total && (d.total = o.total),
        (d.loaded = o.status === "done" ? d.total || d.loaded : o.loaded || 0),
        s.set(o.file, d));
      let p = 0,
        C = 0;
      for (let k of s.values()) ((p += k.loaded), (C += k.total));
      let h = C ? p / C : 0,
        I = performance.now();
      (I - i > 150 || h >= 1) && ((i = I), fi({ progress: h, detail: C > 5e6 ? "download" : "prepare" }));
    }
  };
}
function vk(s) {
  let i = 0;
  for (let o = 0; o < s.length; o++) {
    let d = Math.abs(s[o]);
    if (d !== d) return 1 / 0;
    d > i && (i = d);
  }
  return i;
}
async function _k(s) {
  let i = await Dl.from_pretrained(s.id, { dtype: s.dtype, device: s.device, progress_callback: Ek() });
  fi({ detail: "warmup" });
  let o = await i.generate("Ready when you are.", { voice: "af_heart" }),
    d = vk(o.audio);
  if (!(d > 0.01 && d < 1.5)) {
    try {
      await i.model?.dispose?.();
    } catch {}
    let p = new Error("noise");
    throw ((p.noise = !0), p);
  }
  return i;
}
async function un(s = "auto") {
  if (s === "mock") return yA.mode === "mock" && yA.tts ? yA.tts : Bk();
  if (yA.tts && yA.mode === s) return yA.tts;
  if (yA.loading && yA.mode === s) return yA.loading;
  ((yA.mode = s),
    (yA.loading = (async () => {
      fi({ state: "loading", progress: 0, detail: "prepare", error: null, device: null });
      let i = [];
      ((s === "gpu" || (s === "auto" && !yA.skipGpu)) && (await xk()) && i.push(...kk),
        s !== "gpu" && i.push(Mk));
      let o = null;
      for (let p = 0; p < i.length; p++) {
        let C = i[p];
        try {
          fi({ progress: 0, device: C.label });
          let h = await _k(C);
          return ((yA.tts = h), fi({ state: "ready", device: C.label, progress: 1, detail: "" }), h);
        } catch (h) {
          if (
            ((o = h), console.warn("[Narrator] model attempt failed", C, h), h.noise && C.device === "webgpu")
          )
            for (yA.gpuNoise = !0; p + 1 < i.length && i[p + 1].device === "webgpu";) p++;
        }
      }
      let d = i.length
        ? o?.noise
          ? "The voice came out as noise on this device. Switch the engine to Processor in Narrator settings."
          : navigator.onLine === !1
            ? "You are offline. The voice model downloads once, then works offline."
            : "The voice model could not load. Check your connection, then select Retry."
        : "No graphics card is available to this browser. Switch the engine to Auto or Processor in Narrator settings.";
      throw (fi({ state: "error", error: d, detail: "" }), (yA.loading = null), o || new Error(d));
    })()));
  try {
    return await yA.loading;
  } finally {
    yA.loading = null;
  }
}
var RI = Promise.resolve();
function HI(s, i) {
  let o = RI.then(async () =>
    (await un(yA.mode || Se.engineMode || "auto")).generate(s, { voice: i, speed: 1 }),
  );
  return ((RI = o.catch(() => {})), o);
}
function Bk() {
  let s = {
    voices: {},
    async generate(i) {
      await new Promise((k) => setTimeout(k, 60));
      let o = i.match(/[\p{L}\p{N}']+|[,;:.!?]/gu) || [],
        d = [];
      for (let k of o)
        if (/^[,;:]$/.test(k)) d.push({ silence: 0.22 });
        else if (/^[.!?]$/.test(k)) d.push({ silence: 0.3 });
        else {
          let E = Math.max(1, (k.toLowerCase().match(/[aeiouy]+/g) || []).length);
          d.push({ tone: 0.09 + E * 0.16 }, { silence: 0.035 });
        }
      let p = d.reduce((k, E) => k + (E.tone || E.silence), 0) + 0.1,
        C = new Float32Array(Math.ceil(p * Cr)),
        h = 0.05,
        I = [];
      for (let k of d)
        if (k.tone) {
          I.push(h);
          let E = Math.floor(h * Cr),
            y = Math.floor(k.tone * Cr);
          for (let v = 0; v < y; v++) {
            let x = Math.min(1, v / 240, (y - v) / 240);
            C[E + v] = 0.4 * x * Math.sin((2 * Math.PI * 180 * v) / Cr) * (0.7 + 0.3 * Math.sin(v / 900));
          }
          h += k.tone;
        } else h += k.silence;
      return { audio: C, sampling_rate: Cr, truth: I };
    },
  };
  return (
    (yA.tts = s),
    (yA.mode = "mock"),
    fi({ state: "ready", device: "Test", progress: 1, detail: "" }),
    s
  );
}
function UI(s) {
  let i = Math.round(Cr * 0.01),
    o = Math.floor(s.length / i),
    d = new Float32Array(o),
    p = 0;
  for (let k = 0; k < o; k++) {
    let E = 0,
      y = k * i;
    for (let v = 0; v < i; v++) {
      let x = s[y + v];
      E += x * x;
    }
    ((d[k] = Math.sqrt(E / i)), d[k] > p && (p = d[k]));
  }
  let C = Math.max(0.004, p * 0.07),
    h = 0;
  for (; h < o && d[h] < C;) h++;
  let I = o - 1;
  for (; I > h && d[I] < C;) I--;
  return (h >= o && (h = 0), { rms: d, frames: o, maxR: p, thr: C, first: h, last: I });
}
function KI(s, i, o, d, p) {
  let C = [],
    h = 0;
  for (let I = o; I <= d; I++)
    s[I] < i ? h++ : (h >= p && C.push({ s: (I - h) * 0.01, e: I * 0.01, len: h }), (h = 0));
  return C;
}
function XI(s, i) {
  let { rms: o, frames: d, maxR: p, thr: C, first: h, last: I } = UI(s),
    k = h * 0.01,
    E = Math.max(k + 0.05, (I + 1) * 0.01),
    y = KI(o, C, h, I, 9),
    v = i.length,
    x = i.map((B) => Math.max(0.2, B.weight || 1)),
    Q = x.reduce((B, X) => B + X, 0),
    G = [];
  for (let B = 0; B < v - 1; B++) i[B].brk && G.push(B);
  let O = E - k,
    Y = 0,
    z = [];
  for (let B = 0; B < v - 1; B++) ((Y += x[B]), i[B].brk && z.push(k + (Y / Q) * O));
  let S = [];
  if (G.length && y.length) {
    let B = [...y]
        .sort((D, F) => F.len - D.len)
        .slice(0, G.length)
        .sort((D, F) => D.s - F.s),
      X = 0;
    for (let D of B) {
      let F = (D.s + D.e) / 2,
        te = -1,
        J = 1 / 0;
      for (let ne = X; ne < G.length; ne++) {
        let pe = Math.abs(z[ne] - F);
        pe < J && ((J = pe), (te = ne));
      }
      te >= 0 && J < O * 0.35 && (S.push({ word: G[te], s: D.s, e: D.e }), (X = te + 1));
    }
  }
  let H = new Array(v).fill(k),
    g = 0,
    M = k,
    e = [...S, { word: v - 1, s: E, e: E }];
  for (let B of e) {
    let X = B.s,
      D = 0;
    for (let te = g; te <= B.word; te++) D += x[te];
    let F = 0;
    for (let te = g; te <= B.word; te++) ((H[te] = M + (F / D) * Math.max(0.01, X - M)), (F += x[te]));
    ((g = B.word + 1), (M = B.e));
  }
  let u = [];
  for (let B = 0; B < d; B += 4) {
    let X = 0;
    for (let D = B; D < Math.min(d, B + 4); D++) X = Math.max(X, o[D]);
    u.push(Math.min(255, Math.round((X / (p || 1)) * 255)));
  }
  return { starts: H, speechEnd: E, env: u };
}
function yk(s, i) {
  let o = i.length;
  if (o < 2) return [];
  let { rms: d, frames: p, thr: C, first: h, last: I } = UI(s),
    k = h * 0.01,
    y = Math.max(k + 0.1, (I + 1) * 0.01) - k,
    v = KI(d, C, h, I, 12).map((F) => ({ ...F, mid: (F.s + F.e) / 2 })),
    x = v.reduce((F, te) => Math.max(F, te.len), 1),
    Q = i.map((F) => F.reduce((te, J) => te + Math.max(0.2, J.weight || 1), 0) + 1.2),
    G = Q.reduce((F, te) => F + te, 0),
    O = [],
    Y = 0;
  for (let F = 0; F < o - 1; F++) ((Y += Q[F]), O.push(k + (Y / G) * y));
  let z = v.length,
    S = z + 1,
    H = 1.1,
    g = (F, te) => (Math.abs(v[te].mid - O[F]) / y) * 6 - (v[te].len / x) * 1.4,
    M = new Float64Array(S).fill(1 / 0);
  M[0] = 0;
  let e = [];
  for (let F = 0; F < o - 1; F++) {
    let te = new Float64Array(S).fill(1 / 0),
      J = new Int32Array(S),
      ne = new Uint8Array(S);
    for (let be = 0; be < S; be++) M[be] + H < te[be] && ((te[be] = M[be] + H), (J[be] = be));
    let pe = 1 / 0,
      ue = 0;
    for (let be = 0; be < z; be++) {
      M[be] < pe && ((pe = M[be]), (ue = be));
      let ke = pe + g(F, be);
      ke < te[be + 1] && ((te[be + 1] = ke), (J[be + 1] = ue), (ne[be + 1] = 1));
    }
    (e.push({ par: J, took: ne }), (M = te));
  }
  let u = 0;
  for (let F = 1; F < S; F++) M[F] < M[u] && (u = F);
  let B = new Array(o - 1);
  for (let F = o - 2; F >= 0; F--) ((B[F] = e[F].took[u] ? u - 1 : -1), (u = e[F].par[u]));
  let X = [],
    D = 0;
  return (
    B.forEach((F, te) => {
      let J;
      if (F >= 0) J = v[F].mid;
      else {
        let ne = Math.round(O[te] * 100),
          pe = ne;
        for (let ue = Math.max(0, ne - 15); ue <= Math.min(p - 1, ne + 15); ue++) d[ue] < d[pe] && (pe = ue);
        J = pe * 0.01;
      }
      ((J = Math.max(D + 0.2, J)), X.push(Math.min(s.length - 1, Math.round(J * Cr))), (D = J));
    }),
    X
  );
}
function ZI(s, i = jI, o = wk) {
  let d = Math.round(i * Cr),
    p = Math.round(o * Cr),
    C = new Float32Array(s.length + d + p),
    h = 120;
  for (let I = 0; I < s.length; I++) {
    let k = s[I];
    (k !== k && (k = 0),
      (k = Math.max(-1, Math.min(1, k))),
      I < h && (k *= I / h),
      s.length - I < h && (k *= (s.length - I) / h),
      (C[d + I] = k));
  }
  return C;
}
function JI(s, i, o) {
  let d = XI(s, i);
  return {
    url: URL.createObjectURL(new Blob([gi(s)], { type: "audio/wav" })),
    duration: s.length / Cr,
    ...d,
    truth: o || null,
  };
}
var hr = {
    key: "",
    model: "flash",
    style: "",
    onLimit: "switch",
    batch: "quick",
    exhausted: new Map(),
    rtf: 0,
  },
  Cs = { key: "", voice: "orion", allowed: !0, rtf: 0 },
  qI = "narrator-gemini-v1",
  Dk = 40;
async function $I(s) {
  let i = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(i)].map((o) => o.toString(16).padStart(2, "0")).join("");
}
async function e6(s) {
  try {
    let i = await caches.open(qI),
      o = await i.match(`https://narrator.invalid/${s}`);
    if (!o) return null;
    let d = new Int16Array(await o.arrayBuffer()),
      p = new Float32Array(d.length);
    for (let h = 0; h < d.length; h++) p[h] = d[h] / 32768;
    let C = await i.match(`https://narrator.invalid/${s}.marks`);
    return (C && (p.marks = await C.json()), p);
  } catch {
    return null;
  }
}
async function t6(s, i, o) {
  try {
    let d = new Int16Array(i.length);
    for (let h = 0; h < i.length; h++) d[h] = Math.max(-32768, Math.min(32767, Math.round(i[h] * 32767)));
    let p = await caches.open(qI);
    (await p.put(`https://narrator.invalid/${s}`, new Response(d.buffer)),
      o &&
        (await p.put(
          `https://narrator.invalid/${s}.marks`,
          new Response(JSON.stringify({ chars: o.chars, starts: o.starts, ends: o.ends })),
        )));
    let C = (await p.keys()).filter((h) => !h.url.endsWith(".marks"));
    for (let h = 0; h < C.length - Dk; h++) (await p.delete(C[h]), await p.delete(`${C[h].url}.marks`));
  } catch {}
}
function Tk() {
  return hr.model === "lite" ? [I0.lite] : [I0.flash, I0.lite];
}
async function A6(s, i = ["rate", "server", "network"]) {
  for (let o = 0; ; o++)
    try {
      return await s();
    } catch (d) {
      if (d?.name === "AbortError" || o >= 2 || !i.includes(d.kind)) throw d;
      let p = d.kind === "rate" ? Math.min(20, Math.max(2, d.retryAfter || 5)) : 1.5;
      await new Promise((C) => setTimeout(C, p * 1e3));
    }
}
async function r6(s, i, { port: o, signal: d, preview: p = !1 } = {}) {
  let C = Tk(),
    h = await Promise.all(C.map((k) => $I(`${k}|${i}|${hr.style}|${s}`)));
  for (let k = 0; k < C.length; k++) {
    let E = await e6(h[k]);
    if (E)
      return (
        Fr(o || Se.port, {
          type: "usage",
          provider: "gemini",
          model: C[k],
          requests: 0,
          seconds: E.length / Cr,
          chars: s.length,
          saved: !0,
          preview: p,
        }),
        { pcm: E, truth: null, saved: !0 }
      );
  }
  let I = null;
  for (let k = 0; k < C.length; k++) {
    let E = C[k];
    if (!(Date.now() < (hr.exhausted.get(E) || 0)))
      try {
        let y = performance.now(),
          v = await A6(() => SI({ key: hr.key, model: E, voice: i, style: hr.style, text: s, signal: d })),
          x = v.length / Cr / Math.max(0.3, (performance.now() - y) / 1e3);
        return (
          (hr.rtf = hr.rtf ? hr.rtf * 0.6 + x * 0.4 : x),
          t6(h[k], v),
          Fr(o || Se.port, {
            type: "usage",
            provider: "gemini",
            model: E,
            requests: 1,
            seconds: v.length / Cr,
            chars: s.length,
            preview: p,
          }),
          { pcm: v, truth: v.truth || null, saved: !1 }
        );
      } catch (y) {
        if (y?.name === "AbortError") throw y;
        if (((I = y), y.kind === "daily")) {
          (hr.exhausted.set(E, QI().getTime()), Fr(o || Se.port, { type: "exhausted", model: E }));
          continue;
        }
        throw y;
      }
  }
  throw I || new la("daily", "Gemini\u2019s daily limit is used up.");
}
async function a6(s, i, { port: o, signal: d, preview: p = !1 } = {}) {
  let C = await $I(`grok|${i}|${s}`),
    h = await e6(C);
  if (h)
    return (
      Fr(o || Se.port, {
        type: "usage",
        provider: "grok",
        requests: 0,
        seconds: h.length / Cr,
        chars: s.length,
        saved: !0,
        preview: p,
      }),
      { pcm: h, marks: h.marks || null, truth: null, saved: !0 }
    );
  let I = performance.now(),
    { pcm: k, marks: E } = await A6(() => NI({ key: Cs.key, voice: i, text: s, signal: d })),
    y = k.length / Cr / Math.max(0.3, (performance.now() - I) / 1e3);
  return (
    (Cs.rtf = Cs.rtf ? Cs.rtf * 0.6 + y * 0.4 : y),
    t6(C, k, E),
    Fr(o || Se.port, {
      type: "usage",
      provider: "grok",
      requests: 1,
      seconds: k.length / Cr,
      chars: s.length,
      preview: p,
    }),
    { pcm: k, marks: E, truth: k.truth || null, saved: !1 }
  );
}
function Pk(s, i, o, d, p, C = null) {
  let h = i.replace(/\[[^\]]*\]|<[^>]*>/g, (F) => " ".repeat(F.length)),
    I = [],
    k = [],
    E = [];
  p.chars.forEach((F, te) => {
    for (let J of [...String(F)]) (I.push(J), k.push(+p.starts[te]), E.push(+p.ends[te]));
  });
  let y = (F) => /\s/.test(F),
    v = (F) => F.toLocaleLowerCase(),
    x = new Float64Array(i.length).fill(NaN),
    Q = new Float64Array(i.length).fill(NaN),
    G = 0,
    O = 0,
    Y = 0,
    z = () => {
      for (;;) {
        for (; G < I.length && y(I[G]);) G++;
        if (G < I.length && (I[G] === "[" || I[G] === "<")) {
          let F = I[G] === "[" ? "]" : ">",
            te = I.indexOf(F, G);
          if (te > G && te - G < 40) {
            G = te + 1;
            continue;
          }
        }
        return;
      }
    };
  for (let F = 0; F < h.length; F++) {
    let te = h[F];
    if (y(te)) continue;
    if ((O++, z(), G >= I.length)) break;
    let J = -1;
    for (let ne = G, pe = 0; ne < I.length && pe < 6; ne++)
      if (!y(I[ne])) {
        if (v(I[ne]) === v(te)) {
          J = ne;
          break;
        }
        pe++;
      }
    J >= 0 && ((x[F] = k[J]), (Q[F] = E[J]), (G = J + 1), Y++);
  }
  if (!O || Y / O < 0.85) return null;
  let S = new Intl.Segmenter("en", { granularity: "word" }),
    H = (F) =>
      String(F || "")
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, ""),
    g = (F, te, J) => {
      for (let ne = F; ne < te; ne++) if (J[ne] === J[ne]) return J[ne];
      return NaN;
    },
    M = (F, te, J) => {
      for (let ne = te - 1; ne >= F; ne--) if (J[ne] === J[ne]) return J[ne];
      return NaN;
    },
    e = [];
  for (let F of S.segment(h))
    F.isWordLike && e.push({ a: F.index, b: F.index + F.segment.length, n: H(F.segment), g: e.length });
  let u = Array.isArray(C) && C.length === e.length,
    B = o.map(({ a: F, b: te }, J) => {
      let ne = e.filter((ke) => ke.a >= F && ke.a < te),
        pe = 0,
        ue = [];
      return {
        words: d[J].map((ke) => {
          let ve = H(ke.t);
          for (let Ve = pe; Ve < Math.min(ne.length, pe + 4); Ve++)
            if (ne[Ve].n === ve)
              return ((pe = Ve + 1), ue.push(u ? C[ne[Ve].g] : NaN), g(ne[Ve].a, ne[Ve].b, x));
          return (ue.push(NaN), NaN);
        }),
        truths: ue,
        start: g(F, te, x),
        end: M(F, te, Q),
      };
    }),
    X = [];
  for (let F = 0; F < o.length - 1; F++) {
    let te = B[F].end,
      J = B[F + 1].start;
    if (!(te === te && J === J) || J < te - 0.05) return null;
    let ne = (te + J) / 2;
    if (X.length && ne * Cr <= X[X.length - 1]) return null;
    X.push(Math.round(ne * Cr));
  }
  let D = [0, ...X, s.length];
  return o.map((F, te) => {
    let J = D[te],
      ne = s.slice(J, D[te + 1]),
      pe = XI(ne, d[te]),
      ue = 0,
      be = B[te].words.map((ve, Ve) => {
        let we = ve === ve ? Math.max(0, ve - J / Cr) : pe.starts[Ve];
        return ((we = Math.max(ue, we)), (ue = we), we);
      }),
      ke = u ? B[te].truths.map((ve) => (ve === ve ? ve - J / Cr : null)) : null;
    return { a: J, samples: ne, starts: be, env: pe.env, speechEnd: pe.speechEnd, truth: ke };
  });
}
var Gk = ["daily", "blocked", "network", "server", "rate", "credits"];
function Fk(s, i) {
  if (!Gk.includes(s.kind)) return null;
  let o = !i && !!Cs.key && Cs.allowed;
  return s.kind === "blocked"
    ? o && hr.onLimit === "grok"
      ? "grok"
      : "kokoro"
    : hr.onLimit === "ask"
      ? null
      : hr.onLimit === "grok" && o
        ? "grok"
        : "kokoro";
}
var QA = new Audio();
QA.preservesPitch = !0;
QA.preload = "auto";
var Se = {
    port: null,
    doc: null,
    voice: "af_heart",
    fallbackVoice: "af_heart",
    engineMode: "auto",
    rate: 1,
    volume: 0.85,
    unit: 0,
    playing: !1,
    waiting: !1,
    cache: new Map(),
    queue: [],
    workers: 0,
    reqIndex: 0,
    abort: null,
  },
  v0 = (s, i) => `${Se.doc?.id}|${s}|${i}`;
function s6(s, i) {
  let o = { key: v0(s, i), u: s, voice: i, docId: Se.doc.id, result: null, error: null, inflight: !1 };
  return (
    (o.promise = new Promise((d, p) => {
      ((o.resolve = d), (o.reject = p));
    })),
    o.promise.catch(() => {}),
    Se.cache.set(o.key, o),
    o
  );
}
function o6(s, i = Se.voice) {
  let o = Se.cache.get(v0(s, i));
  return (o || ((o = s6(s, i)), Se.queue.push(o), i6()), o);
}
function VI(s) {
  let i = s.u - Se.unit;
  return i < 0 ? 1e3 - i : i;
}
function i6() {
  let s = vo(Se.voice) ? 2 : 1;
  for (; Se.workers < s && Se.queue.length;) {
    Se.queue.sort((d, p) => VI(d) - VI(p));
    let i = Se.queue.shift();
    if (!Se.doc || i.docId !== Se.doc.id) {
      i.reject(new Error("stale"));
      continue;
    }
    (Se.workers++,
      (vo(i.voice) ? Ok(i) : Qk(i)).finally(() => {
        (Se.workers--, i6());
      }));
  }
}
function Pl(s, i) {
  ((s.result = i),
    (s.inflight = !1),
    s.resolve(i),
    Se.doc &&
      s.docId === Se.doc.id &&
      Fr(Se.port, {
        type: "unitReady",
        docId: s.docId,
        unit: s.u,
        voice: s.voice,
        starts: i.starts,
        duration: i.duration,
        env: i.env,
        truth: i.truth,
        via: i.via,
        exact: !!i.exact,
      }));
}
function Gl(s, i) {
  ((s.error = i), (s.inflight = !1), Se.cache.delete(s.key), s.reject(i));
}
async function n6(s, i) {
  let o = await HI(s.text, i),
    d = o.audio;
  if (o.sampling_rate && o.sampling_rate !== Cr) {
    let h = o.sampling_rate / Cr,
      I = new Float32Array(Math.floor(d.length / h));
    for (let k = 0; k < I.length; k++) I[k] = d[Math.floor(k * h)];
    d = I;
  }
  let p = ZI(d),
    C = o.truth ? o.truth.map((h) => h + jI) : null;
  return JI(p, s.words, C);
}
async function Qk(s) {
  s.inflight = !0;
  try {
    let i = Se.doc.units[s.u];
    Pl(s, await n6(i, s.voice));
  } catch (i) {
    Gl(s, i);
  }
}
var k0 = new Map();
function Sk(s, i, o) {
  let d = 2166136261;
  for (let p = i; p < s.units.length && p < i + 120; p++) {
    let C = s.units[p][o];
    for (let h = 0; h < C.length; h++) ((d ^= C.charCodeAt(h)), (d = Math.imul(d, 16777619)));
    d ^= 10;
  }
  return `${o}:${s.units.length - i}:${d >>> 0}`;
}
async function Ok(s) {
  let i = Se.doc,
    o = s.voice,
    d = pi(o) ? "xtext" : "gtext",
    p = (pi(o) ? Cs.rtf : hr.rtf) || 8,
    C = Se.reqIndex++,
    h = 0;
  for (let x = s.u; x < i.units.length && h < w0; x++) h += i.units[x][d].length + 2;
  let I = w0;
  if (C === 0) {
    let x = Math.round(Math.min(900, Math.max(220, ((h - 220) / p) * 1.3 + 140)));
    E0(o) && hr.batch === "saver"
      ? h <= Math.max(2100, 300 * p)
        ? (I = Math.min(w0, h))
        : ((I = Math.max(1500, x)), h - I < 600 && (I = Math.min(w0, h)))
      : h <= Math.min(1500, 75 * p)
        ? (I = h)
        : ((I = x), h - I < 300 && (I = Math.min(w0, h)));
  }
  let k = C === 0 ? Sk(i, s.u, d) : null,
    E = k ? k0.get(k) : 0,
    y = [s];
  s.inflight = !0;
  let v = i.units[s.u][d].length;
  for (let x = s.u + 1; x < i.units.length && y.length < 60; x++) {
    let Q = i.units[x][d];
    if (E ? y.length >= E : v + Q.length + 2 > I) break;
    let G = Se.cache.get(v0(x, o));
    if (G && (G.result || G.inflight)) break;
    (G ? (Se.queue = Se.queue.filter((O) => O !== G)) : (G = s6(x, o)),
      (G.inflight = !0),
      y.push(G),
      (v += Q.length + 2));
  }
  (k && (k0.set(k, y.length), k0.size > 300 && k0.delete(k0.keys().next().value)), await Fl(i, o, y, 0));
}
function Lk(s, i, o) {
  let d = "",
    p = [];
  return (
    i.forEach((C, h) => {
      let I = s.units[C.u];
      (h &&
        (d +=
          I.p !== s.units[i[h - 1].u].p
            ? `

`
            : " "),
        p.push({ a: d.length, b: d.length + I[o].length }),
        (d += I[o]));
    }),
    { text: d, ranges: p }
  );
}
function WI(s) {
  let i = Math.min(120, Math.floor(s.length / 4));
  for (let o = 0; o < i; o++) ((s[o] *= o / i), (s[s.length - 1 - o] *= o / i));
  return s;
}
async function Fl(s, i, o, d, p = i) {
  let C = pi(p),
    h = o.map((I) => s.units[I.u].words);
  try {
    let { text: I, ranges: k } = Lk(s, o, C ? "xtext" : "gtext"),
      E = { signal: Se.abort?.signal },
      { pcm: y, truth: v, marks: x } = C ? await a6(I, Ql(p), E) : await r6(I, Ql(p), E);
    if (Se.doc !== s) throw new Error("stale");
    let Q = C ? "grok" : "gemini",
      G = x ? Pk(y, I, k, h, x, v) : null;
    if (G) {
      G.forEach((S, H) => {
        let g = URL.createObjectURL(new Blob([gi(WI(S.samples))], { type: "audio/wav" }));
        Pl(o[H], {
          url: g,
          duration: S.samples.length / Cr,
          starts: S.starts,
          speechEnd: S.speechEnd,
          env: S.env,
          truth: S.truth,
          via: Q,
          exact: !0,
        });
      });
      return;
    }
    let Y = [0, ...yk(y, h), y.length],
      z = 0;
    o.forEach((S, H) => {
      let g = Y[H],
        M = WI(y.slice(g, Y[H + 1])),
        e = h[H],
        u = null;
      (v && ((u = v.slice(z, z + e.length).map((B) => B - g / Cr)), (z += e.length)),
        Pl(S, { ...JI(M, e, u), via: Q }));
    });
  } catch (I) {
    if (I?.message === "stale" || I?.name === "AbortError") {
      o.forEach((y) => Gl(y, new Error("stale")));
      return;
    }
    if (I.kind === "blocked" && d === 0 && o.length >= 4 && Se.doc === s) {
      let y = Math.ceil(o.length / 2);
      (await Fl(s, i, o.slice(0, y), 1, p), await Fl(s, i, o.slice(y), 1, p));
      return;
    }
    let k = Se.doc === s ? Fk(I, C) : null;
    if (k === "grok") {
      (Fr(Se.port, { type: "note", kind: I.kind, source: "gemini", target: "grok" }),
        await Fl(s, i, o, d, `grok:${Cs.voice}`));
      return;
    }
    if (k === "kokoro") {
      Fr(Se.port, { type: "note", kind: I.kind, source: C ? "grok" : "gemini", target: "kokoro" });
      for (let y of o)
        try {
          let v = await n6(s.units[y.u], Se.fallbackVoice);
          Pl(y, { ...v, via: "kokoro" });
        } catch (v) {
          Gl(y, v);
        }
      return;
    }
    let E = Object.assign(new Error(I.message), {
      kind: I.kind || "other",
      userMessage: I.message,
      source: C ? "grok" : "gemini",
    });
    o.forEach((y) => Gl(y, E));
  }
}
function Su() {
  if (!Se.doc) return;
  let s = vo(Se.voice) ? 6 : 3;
  for (let i = 1; i <= s; i++) {
    let o = Se.unit + i;
    o < Se.doc.units.length && o6(o);
  }
}
function Gu() {
  (Se.abort?.abort(), (Se.abort = new AbortController()));
  for (let s of Se.cache.values())
    (s.result?.url && URL.revokeObjectURL(s.result.url), s.result || s.reject(new Error("stale")));
  (Se.cache.clear(), (Se.queue.length = 0));
}
function l6(s) {
  for (let [i, o] of Se.cache)
    o.u > Se.unit && s(o) && (o.result?.url && URL.revokeObjectURL(o.result.url), Se.cache.delete(i));
  Se.queue = Se.queue.filter((i) => !(i.u > Se.unit && s(i)));
}
function $s() {
  Se.doc &&
    Fr(Se.port, {
      type: "clock",
      docId: Se.doc.id,
      unit: Se.unit,
      t: QA.currentTime,
      wall: Date.now(),
      rate: QA.playbackRate,
      playing: !QA.paused && !QA.ended,
      waiting: Se.waiting,
      intent: Se.playing,
    });
}
var x0 = 0;
async function Eo(s, i = 0) {
  if (!Se.doc) return;
  let o = ++x0;
  ((Se.unit = s), (Se.waiting = !0), QA.pause(), $s(), Se.cache.get(v0(s, Se.voice)) || (Se.reqIndex = 0));
  let p = o6(s);
  Su();
  let C;
  try {
    C = await p.promise;
  } catch (I) {
    if (o !== x0) return;
    ((Se.waiting = !1),
      (Se.playing = !1),
      I?.message !== "stale" &&
        Fr(Se.port, {
          type: "error",
          kind: I.kind || "kokoro",
          source: I.source || (pi(Se.voice) ? "grok" : E0(Se.voice) ? "gemini" : "kokoro"),
          message: I.userMessage || yA.error || "This sentence could not be read. Select play to try again.",
        }),
      $s());
    return;
  }
  if (o !== x0 || !Se.doc) return;
  (Fr(Se.port, {
    type: "unitReady",
    docId: Se.doc.id,
    unit: s,
    voice: p.voice,
    starts: C.starts,
    duration: C.duration,
    env: C.env,
    truth: C.truth,
    via: C.via,
    exact: !!C.exact,
  }),
    (QA.src = C.url),
    (QA.playbackRate = Se.rate),
    (QA.volume = Se.volume));
  let h = i > 0 ? Math.max(0, (C.starts[i] ?? 0) - 0.06) : 0;
  if (
    (await new Promise((I) => {
      QA.readyState >= 1 ? I() : QA.addEventListener("loadedmetadata", I, { once: !0 });
    }),
    o === x0)
  ) {
    if (((QA.currentTime = h), (Se.waiting = !1), Se.playing))
      try {
        await QA.play();
      } catch {
        ((Se.playing = !1),
          Fr(Se.port, {
            type: "error",
            kind: "autoplay",
            message: "The browser blocked audio. Select play again.",
          }));
      }
    $s();
  }
}
QA.addEventListener("ended", () => {
  Se.doc &&
    (Se.unit + 1 < Se.doc.units.length
      ? Eo(Se.unit + 1)
      : ((Se.playing = !1), $s(), Fr(Se.port, { type: "finished", docId: Se.doc.id })));
});
for (let s of ["play", "pause", "seeked", "ratechange", "timeupdate"]) QA.addEventListener(s, $s);
var hs = new Audio();
hs.preservesPitch = !0;
var Fu = 0;
async function zk(s, i) {
  let o = ++Fu;
  (QA.paused || ((Se.playing = !1), QA.pause(), $s()),
    Fr(i, { type: "preview", voice: s, state: "loading" }));
  try {
    let d;
    if (
      (E0(s)
        ? (d = (await r6(Tl, Ql(s), { port: i, preview: !0 })).pcm)
        : pi(s)
          ? (d = (await a6(Tl, Ql(s), { port: i, preview: !0 })).pcm)
          : (d = ZI((await HI(Tl, s)).audio)),
      o !== Fu)
    )
      return;
    let p = URL.createObjectURL(new Blob([gi(d)], { type: "audio/wav" }));
    ((hs.src = p),
      (hs.volume = Se.volume),
      (hs.playbackRate = Se.rate),
      (hs.onended = () => {
        (URL.revokeObjectURL(p), Fr(i, { type: "preview", voice: s, state: "done" }));
      }),
      await hs.play(),
      Fr(i, { type: "preview", voice: s, state: "playing" }));
  } catch (d) {
    Fr(i, {
      type: "preview",
      voice: s,
      state: "done",
      error: d?.message,
      kind: d?.kind,
      source: pi(s) ? "grok" : "gemini",
    });
  }
}
var Qu = new Set();
function Fr(s, i) {
  if (s)
    try {
      s.postMessage(i);
    } catch {}
}
function Nk(s) {
  for (let i of Qu) Fr(i, s);
}
function M0(s) {
  if (s.gemini) {
    let i = s.gemini,
      o = typeof i.style == "string" && i.style !== hr.style,
      d = i.model && i.model !== hr.model;
    (typeof i.key == "string" && i.key !== hr.key && hr.exhausted.clear(),
      i.onLimit && (hr.onLimit = i.onLimit),
      i.batch && (hr.batch = i.batch),
      Object.assign(hr, {
        key: typeof i.key == "string" ? i.key.trim() : hr.key,
        model: i.model || hr.model,
        style: typeof i.style == "string" ? i.style : hr.style,
      }),
      (o || d) && Se.doc && (l6((p) => E0(p.voice)), (Se.reqIndex = 0), Su()));
  }
  (s.grok &&
    (typeof s.grok.key == "string" && (Cs.key = s.grok.key.trim()),
    s.grok.voice && (Cs.voice = s.grok.voice),
    "allowed" in s.grok && (Cs.allowed = !!s.grok.allowed)),
    s.fallbackVoice && (Se.fallbackVoice = s.fallbackVoice),
    s.engineMode && (Se.engineMode = s.engineMode),
    "skipGpu" in s && (yA.skipGpu = !!s.skipGpu));
}
function Rk(s, i) {
  switch (i.type) {
    case "hello": {
      (M0(i),
        i.voice && (Se.voice = i.voice),
        typeof i.rate == "number" && (Se.rate = i.rate),
        typeof i.volume == "number" && (Se.volume = i.volume),
        Fr(s, YI()),
        vo(Se.voice) || un(i.engineMode || "auto").catch(() => {}));
      break;
    }
    case "config":
      M0(i);
      break;
    case "load": {
      (Se.port && Se.port !== s && Fr(Se.port, { type: "displaced" }),
        hs.pause(),
        M0(i),
        Gu(),
        (Se.port = s),
        (Se.doc = i.doc),
        (Se.voice = i.voice || Se.voice),
        (Se.rate = i.rate ?? Se.rate),
        (Se.volume = i.volume ?? Se.volume),
        (Se.playing = i.autoplay !== !1),
        (Se.reqIndex = 0),
        vo(Se.voice) || un(i.engineMode || yA.mode || "auto").catch(() => {}),
        Eo(i.unit || 0, i.word || 0));
      break;
    }
    case "play":
      if (s !== Se.port || !Se.doc) return;
      if ((hs.pause(), (Se.playing = !0), Se.waiting)) return $s();
      QA.ended || !QA.src
        ? Eo(QA.ended && Se.unit + 1 >= Se.doc.units.length ? 0 : Se.unit)
        : QA.play().catch(() => Eo(Se.unit));
      break;
    case "pause":
      if (s !== Se.port) return;
      ((Se.playing = !1), QA.pause(), $s());
      break;
    case "seek":
      if (s !== Se.port || !Se.doc) return;
      i.play && (Se.playing = !0);
      {
        let o = Se.cache.get(v0(i.unit, Se.voice));
        i.unit === Se.unit && o?.result && QA.src === o.result.url && !Se.waiting
          ? ((QA.currentTime = Math.max(0, (o.result.starts[i.word || 0] ?? 0) - 0.06)),
            Se.playing && QA.paused && QA.play().catch(() => {}),
            $s())
          : Eo(i.unit, i.word || 0);
      }
      break;
    case "rate":
      ((Se.rate = i.value), (QA.playbackRate = i.value), (hs.playbackRate = i.value));
      break;
    case "volume":
      ((Se.volume = i.value), (QA.volume = i.value), (hs.volume = i.value));
      break;
    case "voice":
      ((Se.voice = i.value),
        Se.doc && (l6((o) => o.voice !== i.value), (Se.reqIndex = 0), Su()),
        vo(i.value) || un(Se.engineMode || "auto").catch(() => {}));
      break;
    case "preview":
      (M0(i), zk(i.voice, s));
      break;
    case "stopPreview":
      (Fu++, hs.pause(), Fr(s, { type: "preview", voice: i.voice, state: "done" }));
      break;
    case "engineMode":
      if (
        ((yA.skipGpu = !1),
        (yA.gpuNoise = !1),
        (yA.tts = null),
        (yA.mode = null),
        (Se.engineMode = i.value || "auto"),
        vo(Se.voice))
      )
        break;
      (Gu(),
        un(Se.engineMode)
          .then(() => {
            Se.doc && Se.port === s && Eo(Se.unit);
          })
          .catch(() => {}));
      break;
    case "retry":
      if ((M0(i), vo(Se.voice))) {
        Se.doc && Se.port === s && ((Se.playing = !0), Eo(Se.unit));
        break;
      }
      un(i.engineMode || "auto")
        .then(() => {
          Se.doc && Se.port === s && ((Se.playing = !0), Eo(Se.unit));
        })
        .catch(() => {});
      break;
    case "stop":
      if (s !== Se.port) return;
      c6();
      break;
    case "selftest":
      Vk(i).then((o) => Fr(s, { type: "selftest", ...o }));
      break;
  }
}
function c6() {
  (x0++,
    QA.pause(),
    QA.removeAttribute("src"),
    QA.load(),
    (Se.playing = !1),
    (Se.waiting = !1),
    Gu(),
    (Se.doc = null),
    (Se.port = null));
}
chrome.runtime.onConnect.addListener((s) => {
  s.name === "narrator" &&
    (Qu.add(s),
    s.onMessage.addListener((i) => Rk(s, i)),
    s.onDisconnect.addListener(() => {
      (Qu.delete(s), Se.port === s && c6());
    }));
});
async function Vk({ modelB64: s }) {
  let i = Uint8Array.from(atob(s), (d) => d.charCodeAt(0)),
    o = { coi: self.crossOriginIsolated, threads: rn.backends.onnx.wasm.numThreads, results: {} };
  try {
    o.phonemes = await _l("The lantern flickered.", "en-us");
  } catch (d) {
    o.phonemes = "error: " + (d?.message || d);
  }
  for (let d of ["wasm", "webgpu"])
    try {
      let p = await m0.create(i, { executionProviders: [d] }),
        C = new Qa("float32", Float32Array.from([1, 2, 3, 4]), [4]),
        h = await p.run({ x: C });
      o.results[d] = Array.from(h.y.data);
    } catch (p) {
      o.results[d] = "error: " + (p?.message || p);
    }
  return o;
}

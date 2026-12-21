// Narrator: keeps a day-by-day log of Gemini and Grok use and draws the
// spending panel. Shared by the player, the toolbar popup and the settings page.
import { GEMINI_MODELS, pacificDay, resetLabel } from './gemini.js';

// Google's daily request allowance for each Gemini voice model.
export const LIMITS = { free: 10, paid: 100 };
export const SPEND_URL = 'https://aistudio.google.com/spend';
export const XAI_URL = 'https://console.x.ai';
export const GROK_PER_CHAR = 15 / 1e6; // $15 per million characters
const KEEP_DAYS = 120;

// Google's paid-tier prices: per minute of audio, and per million text tokens.
const PRICES = [
  { from: '2027-01-01', flash: 0.027, lite: 0.018, input: 1.0 },
  { from: '0000-00-00', flash: 0.0135, lite: 0.009, input: 0.5 },
];

const SETTINGS = ['geminiLog', 'geminiUsage', 'geminiTier', 'geminiBudget', 'geminiBudgetStop', 'geminiModel', 'grokKey', 'geminiOnLimit'];

export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const modelKey = (m) => (m === GEMINI_MODELS.lite || m === 'lite' ? 'lite' : 'flash');
// flash/lite: Gemini requests, s/c: Gemini seconds/cost, h: saved audio reused,
// xr/xs/xc: Grok requests/seconds/cost
const blank = () => ({ flash: 0, lite: 0, s: 0, c: 0, h: 0, xr: 0, xs: 0, xc: 0 });

export const limitFor = (tier) => (tier === 'paid' ? LIMITS.paid : LIMITS.free);
export const allowance = (model, tier) => (model === 'lite' ? 1 : 2) * limitFor(tier);

export function costOf({ provider, model, seconds = 0, chars = 0 }, day = dayKey()) {
  if (provider === 'grok') return chars * GROK_PER_CHAR;
  const p = PRICES.find((x) => day >= x.from);
  return (seconds / 60) * p[modelKey(model)] + ((chars / 4) * p.input) / 1e6;
}

function normalise(raw) {
  return raw && raw.days ? raw : { v: 1, days: {} };
}

// Version 1.1 kept a single running total; fold it into today's entry once.
function migrate(log, old) {
  if (!old || log.migrated) return log;
  log.migrated = true;
  const today = dayKey();
  if (old.day === today && !log.days[today]) {
    const d = blank();
    d.flash = old.requests || 0;
    if (old.month === today.slice(0, 7)) {
      d.s = old.seconds || 0;
      d.c = old.cost || 0;
    }
    log.days[today] = d;
  }
  return log;
}

export async function loadSpend() {
  const v = await chrome.storage.local.get(SETTINGS);
  return {
    log: migrate(normalise(v.geminiLog), v.geminiUsage),
    tier: v.geminiTier === 'paid' ? 'paid' : 'free',
    budget: Math.max(0, +v.geminiBudget || 0),
    budgetStop: v.geminiBudgetStop !== false,
    model: v.geminiModel === 'lite' ? 'lite' : 'flash',
    grokKey: !!String(v.grokKey || '').trim(),
    onLimit: v.geminiOnLimit || 'switch',
  };
}

// Requests counted against Google's daily allowance, which resets at
// midnight Pacific time (8 am in the UK), not at your midnight.
function quotaOf(log, now = new Date()) {
  const day = pacificDay(now);
  const q = log.quota && log.quota.day === day ? log.quota : { day, flash: 0, lite: 0, out: {} };
  q.out ||= {};
  return q;
}

// Adds one request (or one reuse of saved audio) to today's entry.
export async function recordUsage(m) {
  const v = await chrome.storage.local.get(['geminiLog', 'geminiUsage']);
  const log = migrate(normalise(v.geminiLog), v.geminiUsage);
  const key = dayKey();
  const d = { ...blank(), ...(log.days[key] || {}) };
  log.days[key] = d;
  if (m.saved) d.h += 1;
  else if (m.provider === 'grok') {
    d.xr += m.requests ?? 1;
    d.xs += m.seconds || 0;
    d.xc += costOf(m, key);
  } else {
    d[modelKey(m.model)] += m.requests ?? 1;
    d.s += m.seconds || 0;
    d.c += costOf(m, key);
    const q = quotaOf(log);
    q[modelKey(m.model)] += m.requests ?? 1;
    log.quota = q;
  }
  const keys = Object.keys(log.days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete log.days[k];
  await chrome.storage.local.set({ geminiLog: log });
  return log;
}

export async function markExhausted(model) {
  const v = await chrome.storage.local.get('geminiLog');
  const log = normalise(v.geminiLog);
  const q = quotaOf(log);
  q.out[modelKey(model)] = true;
  log.quota = q;
  await chrome.storage.local.set({ geminiLog: log });
  return log;
}

export function summarize(log, tier = 'free', now = new Date()) {
  const paid = tier === 'paid';
  const today = dayKey(now);
  const month = today.slice(0, 7);
  const pack = (d) => {
    d = { ...blank(), ...(d || {}) };
    const gem = { s: d.s, c: d.c, r: d.flash + d.lite };
    const grok = { s: d.xs, c: d.xc, r: d.xr };
    return { gem, grok, h: d.h, s: d.s + d.xs, spent: d.xc + (paid ? d.c : 0) };
  };
  const t = pack(log.days[today]);
  const m = { gem: { s: 0, c: 0, r: 0 }, grok: { s: 0, c: 0, r: 0 }, s: 0, spent: 0 };
  for (const [k, raw] of Object.entries(log.days)) {
    if (!k.startsWith(month)) continue;
    const x = pack(raw);
    for (const p of ['gem', 'grok']) for (const f of ['s', 'c', 'r']) m[p][f] += x[p][f];
    m.s += x.s;
    m.spent += x.spent;
  }
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    days.push({ date, today: i === 0, ...pack(log.days[dayKey(date)]) });
  }
  return { today: t, month: m, days, quota: quotaOf(log, now), reset: resetLabel(now) };
}

// ------------------------------------------------------------- formats ---

export function money(c) {
  if (!(c > 0)) return '$0.00';
  if (c < 0.01) return 'under 1¢';
  return `$${c.toFixed(2)}`;
}

export function duration(sec) {
  if (!(sec > 0)) return '0 min';
  if (sec < 59.5) return `${Math.max(1, Math.round(sec))} sec`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const DAY_FMT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const SHORT_FMT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

export function quotaUsed(q, model, tier) {
  const lim = limitFor(tier);
  const n = (k) => (q.out[k] ? Math.max(q[k], lim) : q[k]);
  return model === 'lite' ? n('lite') : n('flash') + n('lite');
}

// Short label for the player's top bar.
export function pillText(sum, st, provider) {
  const spent = `${money(sum.today.spent)} today`;
  if (provider === 'grok') return spent;
  const used = quotaUsed(sum.quota, st.model, st.tier);
  if (used >= allowance(st.model, st.tier)) return st.onLimit === 'grok' && st.grokKey ? spent : 'Used up';
  if (st.tier === 'paid') return spent;
  return `${used} of ${allowance(st.model, st.tier)}`;
}

// ------------------------------------------------------------- drawing ---

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function figure(label, value, sub) {
  const f = el('div', 'sp-fig');
  f.append(el('span', 'sp-k', label), el('span', 'sp-v', value), el('span', 'sp-s', sub));
  return f;
}

function meter(label, used, total, note) {
  const row = el('div', 'sp-meter');
  const bar = el('span', 'sp-track');
  const fill = el('i');
  fill.style.width = `${Math.min(100, (used / total) * 100)}%`;
  bar.append(fill);
  bar.setAttribute('role', 'meter');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', String(total));
  bar.setAttribute('aria-valuenow', String(Math.min(used, total)));
  bar.setAttribute('aria-label', label);
  row.append(el('span', 'sp-ml', label), bar, el('span', 'sp-mv', note));
  return row;
}

// A column per day for the last 14 days; today is labelled at its tip.
function chart(days, money_, paid) {
  const val = (d) => (money_ ? d.spent : d.s / 60);
  const fmt = (d) => (money_ ? money(d.spent) : duration(d.s));
  const wrap = el('div', 'sp-chart');
  const head = el('div', 'sp-chart-head');
  head.append(el('span', 'sp-ct', money_ ? 'Spending, last 14 days' : 'Voice audio, last 14 days'));
  wrap.append(head);

  const W = 308;
  const H = 64;
  const top = 16;
  const base = H - 1;
  const slot = W / days.length;
  const bw = Math.min(14, slot - 4);
  const max = Math.max(...days.map(val), money_ ? 0.01 : 1);
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sp-svg', role: 'img', preserveAspectRatio: 'none' });
  const total = days.reduce((s, d) => s + val(d), 0);
  g.setAttribute('aria-label', `${money_ ? 'Spending' : 'Minutes of audio'} per day for the last 14 days. Today: ${fmt(days[days.length - 1])}.`);
  g.append(svg('line', { x1: 0, x2: W, y1: base + 0.5, y2: base + 0.5, class: 'sp-base' }));

  const tip = el('div', 'sp-tip');
  tip.hidden = true;
  let todayLabel = null;
  const heights = days.map((d) => (val(d) > 0 ? Math.max(3, ((base - top) * val(d)) / max) : 0));
  days.forEach((d, i) => {
    const h = heights[i];
    const x = i * slot + (slot - bw) / 2;
    if (h > 0) {
      const r = Math.min(4, h, bw / 2);
      const y = base - h;
      // rounded at the data end, square at the baseline
      const path = `M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${base} Z`;
      g.append(svg('path', { d: path, class: d.today ? 'sp-bar today' : 'sp-bar' }));
    }
    if (d.today) {
      // HTML, not SVG text, so it never stretches with the chart's width.
      // It runs leftwards over the neighbouring bars, so it clears them too.
      const clear = Math.max(h, heights[i - 1] || 0, heights[i - 2] || 0);
      todayLabel = el('span', 'sp-tiplabel', fmt(d));
      todayLabel.style.bottom = `${Math.min(H - 12, H - base + clear + 3)}px`;
    }
    const hit = svg('rect', { x: i * slot, y: 0, width: slot, height: H, class: 'sp-hit' });
    hit.addEventListener('pointerenter', () => {
      tip.textContent = '';
      tip.append(el('b', '', d.today ? `Today, ${SHORT_FMT.format(d.date)}` : DAY_FMT.format(d.date)));
      if (!(d.s > 0)) tip.append(el('span', '', 'No voice audio'));
      if (d.gem.s > 0) tip.append(el('span', '', `Gemini: ${duration(d.gem.s)}, ${plural(d.gem.r, 'request', 'requests')}${paid ? `, ${money(d.gem.c)}` : ''}`));
      if (d.grok.s > 0) tip.append(el('span', '', `Grok: ${duration(d.grok.s)}, ${money(d.grok.c)}`));
      if (!paid && d.gem.c > 0) tip.append(el('span', '', `Gemini would be ${money(d.gem.c)} on the paid tier`));
      tip.hidden = false;
      const left = ((i + 0.5) / days.length) * 100;
      tip.style.left = `${left}%`;
      tip.classList.toggle('flip', left > 60);
    });
    hit.addEventListener('pointerleave', () => (tip.hidden = true));
    g.append(hit);
  });
  const plot = el('div', 'sp-plot');
  plot.append(g, tip);
  if (todayLabel) plot.append(todayLabel);
  wrap.append(plot);
  const axis = el('div', 'sp-axis');
  axis.append(el('span', '', SHORT_FMT.format(days[0].date)), el('span', '', 'Today'));
  wrap.append(axis);

  // the same numbers as a table, for screen readers
  const table = el('table', 'sr-only');
  table.append(el('caption', '', 'Voice use per day'));
  for (const d of days) {
    const tr = el('tr');
    tr.append(el('th', '', DAY_FMT.format(d.date)), el('td', '', `Gemini ${duration(d.gem.s)}`), el('td', '', `Grok ${duration(d.grok.s)}`), el('td', '', `Spent ${money(d.spent)}`));
    table.append(tr);
  }
  wrap.append(table);
  if (!(total > 0)) wrap.classList.add('empty');
  return wrap;
}

/**
 * Draws the spending panel into `root`.
 * state: { log, tier, budget, budgetStop, model, grokKey, onLimit, reading }
 * opts:  { compact, controls }
 */
export function renderSpend(root, state, opts = {}) {
  const { tier, budget, budgetStop, model } = state;
  const sum = summarize(state.log, tier);
  const paid = tier === 'paid';
  const hasGrok = state.grokKey || sum.month.grok.s > 0;
  const showMoney = paid || hasGrok;
  const lim = limitFor(tier);
  root.textContent = '';
  const box = el('div', `sp${opts.compact ? ' compact' : ''}`);

  if (opts.controls) {
    const seg = el('div', 'sp-seg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', 'Your Gemini plan');
    for (const [v, label] of [['free', 'Free tier'], ['paid', 'Paid tier']]) {
      const b = el('button', '', label);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(tier === v));
      b.addEventListener('click', () => chrome.storage.local.set({ geminiTier: v }));
      seg.append(b);
    }
    const row = el('div', 'sp-plan');
    row.append(el('span', 'sp-k', 'Your Gemini plan'), seg);
    box.append(row);
  }

  const r = state.reading;
  const figs = el('div', 'sp-figs');
  if (showMoney) {
    figs.append(figure('Today', money(sum.today.spent), `${duration(sum.today.s)} of audio`));
    figs.append(figure('This month', money(sum.month.spent), `${duration(sum.month.s)} of audio`));
    if (r && !opts.compact) figs.append(figure('This reading', money(r.spent), `${duration(r.s)} of audio`));
  } else {
    const n = quotaUsed(sum.quota, model, tier);
    const all = allowance(model, tier);
    figs.append(figure('Today', duration(sum.today.gem.s), n >= all ? 'allowance used up' : `${n} of ${all} requests`));
    figs.append(figure('This month', duration(sum.month.gem.s), `${money(sum.month.gem.c)} on paid`));
    if (r && !opts.compact) figs.append(figure('This reading', duration(r.s), plural(r.r, 'request', 'requests')));
  }
  box.append(figs);

  if (hasGrok && !opts.compact) {
    const by = el('div', 'sp-by');
    by.append(el('span', 'sp-k', 'This month by voice'));
    const line = (name, s, cost) => {
      const row = el('div', 'sp-byrow');
      row.append(el('span', 'sp-ml', name), el('span', 'sp-bys', duration(s)), el('span', 'sp-mv', cost));
      return row;
    };
    if (sum.month.gem.s > 0) by.append(line('Gemini', sum.month.gem.s, paid ? money(sum.month.gem.c) : 'free'));
    by.append(line('Grok', sum.month.grok.s, money(sum.month.grok.c)));
    box.append(by);
  }

  if (!paid && !opts.compact && sum.month.gem.s > 0) {
    box.append(el('p', 'sp-line', `Gemini is free on your plan. On the paid tier, this month’s Gemini would be about ${money(sum.month.gem.c)}.`));
  }

  if (budget > 0 && showMoney) {
    const used = sum.month.spent / budget;
    const b = el('div', 'sp-budget');
    b.append(meter('Monthly budget', sum.month.spent, budget, used >= 1 ? `Reached ${money(budget)}` : `${Math.round(used * 100)}% of ${money(budget)}`));
    box.append(b);
  }

  if (!opts.compact) {
    const limits = el('div', 'sp-limits');
    limits.append(el('span', 'sp-k', `Gemini’s daily allowance, back in full ${sum.reset}`));
    const q = sum.quota;
    const row = (label, key) => {
      const out = q.out[key];
      return meter(label, out ? Math.max(q[key], lim) : q[key], lim, out ? 'Used up' : `${q[key]} of ${lim}`);
    };
    if (model !== 'lite') limits.append(row('Flash', 'flash'));
    limits.append(row('Flash-Lite', 'lite'));
    box.append(limits);
  }

  box.append(chart(sum.days, showMoney, paid));

  if (opts.controls && showMoney) {
    const bf = el('div', 'sp-budget-edit');
    const label = el('label', 'sp-k', 'Monthly budget');
    label.htmlFor = 'spBudget';
    const field = el('span', 'sp-field');
    field.append(el('span', 'sp-cur', '$'));
    const input = el('input');
    Object.assign(input, { id: 'spBudget', type: 'number', min: '0', step: '0.5', inputMode: 'decimal', placeholder: 'None' });
    input.value = budget > 0 ? String(budget) : '';
    let t = null;
    input.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => chrome.storage.local.set({ geminiBudget: Math.max(0, +input.value || 0), geminiBudgetHit: '', geminiBudgetWarned: '' }), 500);
    });
    field.append(input);
    const stop = el('label', 'sp-check');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = budgetStop;
    cb.addEventListener('change', () => chrome.storage.local.set({ geminiBudgetStop: cb.checked }));
    stop.append(cb, el('span', '', 'Stop paid voices when I reach it'));
    bf.append(label, field, stop);
    box.append(bf);
  }

  if (sum.today.h > 0 && !opts.compact) {
    box.append(el('p', 'sp-line', `Saved audio was reused ${plural(sum.today.h, 'time', 'times')} today, at no cost.`));
  }

  if (!opts.compact) {
    const note = el('p', 'sp-note');
    const link = (text, href) => {
      const a = el('a', '', text);
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener';
      return a;
    };
    note.append('These are Narrator’s estimates. Exact bills are on Google’s ', link('Spend page', SPEND_URL));
    if (hasGrok) note.append(' and in the ', link('xAI console', XAI_URL));
    note.append('. Gemini’s prices double on 1 January 2027, and Narrator will count them that way.');
    box.append(note);
  }
  root.append(box);
  return sum;
}

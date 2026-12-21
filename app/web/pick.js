// Pick text off the screen. The screen is frozen as a picture, Windows finds
// the words in it, and you click the first and last word (or drag a box).
import { LOOKS, watchLook, alpha } from './looks.js';

const host = window.narratorApp;
const $ = (id) => document.getElementById(id);
const shot = $('shot');
const ink = $('ink');
const hint = $('hint');
const hintText = $('hintText');
const dot = $('dot');
const ctx = ink.getContext('2d');

let look = LOOKS.classic;
watchLook((_t, l) => {
  look = l;
  draw();
});

let data = null; // { image, imgW, imgH, words, lines, ocr, keys }
let k = 1; // screen points per picture pixel
let lineBox = [];
let start = -1;
let hover = -1;
let down = null;
let dragging = false;
let dragRect = null;
let pendingBox = null;
let done = false;
let flashTimer = 0;

// ---------------------------------------------------------- geometry ---

function prepare() {
  lineBox = [];
  const { words } = data;
  for (const ids of data.lines || []) {
    if (!ids.length) continue;
    const li = words[ids[0]].line;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of ids) {
      const w = words[i];
      x0 = Math.min(x0, w.x);
      y0 = Math.min(y0, w.y);
      x1 = Math.max(x1, w.x + w.w);
      y1 = Math.max(y1, w.y + w.h);
    }
    lineBox[li] = { li, ids: [...ids].sort((a, b) => words[a].x - words[b].x), x0, y0, x1, y1, cy: (y0 + y1) / 2, h: Math.max(1, y1 - y0) };
  }
}

// lines in reading order: top to bottom, and left to right on the same row
function ordered(lines) {
  const ls = [...lines].sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const L of ls) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(L.cy - r.cy) < Math.min(L.h, r.h) * 0.5) r.lines.push(L);
    else rows.push({ cy: L.cy, lines: [L] });
  }
  const out = [];
  for (const r of rows) {
    r.lines.sort((a, b) => a.x0 - b.x0);
    for (const L of r.lines) out.push(...L.ids);
  }
  return out;
}

// Everything from one word to another, staying in the same column, so a
// side panel next to the text isn't read out in the middle of it.
function rangeIds(s, e) {
  const { words } = data;
  const A = lineBox[words[s].line];
  const B = lineBox[words[e].line];
  const colX0 = Math.min(A.x0, B.x0);
  const colX1 = Math.max(A.x1, B.x1);
  const tol = Math.max(A.h, B.h) * 2;
  const top = Math.min(A.y0, B.y0);
  const bottom = Math.max(A.y1, B.y1);
  const inColumn = (L) => {
    if (L.x0 >= colX0 - tol && L.x0 <= colX1) return true;
    const over = Math.min(L.x1, colX1) - Math.max(L.x0, colX0);
    return over > 0 && over / Math.max(1, Math.min(L.x1 - L.x0, colX1 - colX0)) >= 0.6;
  };
  const lines = lineBox.filter((L) => L && L.cy >= top - 1 && L.cy <= bottom + 1 && (L === A || L === B || inColumn(L)));
  const flat = ordered(lines);
  let i = flat.indexOf(s);
  let j = flat.indexOf(e);
  if (i < 0 || j < 0) return [s];
  if (i > j) [i, j] = [j, i];
  return flat.slice(i, j + 1);
}

function boxIds(r) {
  const { words } = data;
  const inside = new Set();
  words.forEach((w, i) => {
    const cx = w.x + w.w / 2;
    const cy = w.y + w.h / 2;
    if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) inside.add(i);
  });
  const lines = [...new Set([...inside].map((i) => words[i].line))].map((li) => lineBox[li]).filter(Boolean);
  return ordered(lines).filter((i) => inside.has(i));
}

function wordAt(cx, cy) {
  if (!data?.words) return -1;
  const px = cx / k;
  const py = cy / k;
  const pad = 4 / k;
  let best = -1;
  let bestD = Infinity;
  data.words.forEach((w, i) => {
    const L = lineBox[w.line];
    const y0 = Math.min(w.y, L ? L.y0 : w.y) - pad;
    const y1 = Math.max(w.y + w.h, L ? L.y1 : w.y + w.h) + pad;
    if (py < y0 || py > y1) return;
    const dx = px < w.x ? w.x - px : px > w.x + w.w ? px - (w.x + w.w) : 0;
    if (dx > Math.max(10 / k, (L ? L.h : w.h) * 0.6)) return;
    const d = dx * 4 + Math.abs(py - (w.y + w.h / 2));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

// ------------------------------------------------------------ drawing ---

let raf = 0;
function draw() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    paint();
  });
}

function rectOf(ids) {
  // one rectangle per line
  const byLine = new Map();
  for (const i of ids) {
    const w = data.words[i];
    const L = lineBox[w.line];
    const r = byLine.get(w.line) || { x0: Infinity, x1: -Infinity, y0: L.y0, y1: L.y1 };
    r.x0 = Math.min(r.x0, w.x);
    r.x1 = Math.max(r.x1, w.x + w.w);
    byLine.set(w.line, r);
  }
  return [...byLine.values()];
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function paint() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (data?.words && !done) {
    // faint marks show where Narrator found text
    ctx.fillStyle = alpha(look.word, 0.09);
    for (const w of data.words) {
      roundRect(w.x * k - 1, (w.y + w.h) * k + 1, w.w * k + 2, 2, 1);
      ctx.fill();
    }
    let sel = [];
    if (start >= 0) sel = hover >= 0 ? rangeIds(start, hover) : [start];
    if (sel.length) {
      ctx.fillStyle = alpha(look.word, 0.26);
      for (const r of rectOf(sel)) {
        roundRect(r.x0 * k - 3, r.y0 * k - 3, (r.x1 - r.x0) * k + 6, (r.y1 - r.y0) * k + 6, 5);
        ctx.fill();
      }
      const s = data.words[start];
      ctx.fillStyle = alpha(look.word, 0.55);
      roundRect(s.x * k - 2, s.y * k - 2, s.w * k + 4, s.h * k + 4, 4);
      ctx.fill();
    }
    if (hover >= 0 && !dragging) {
      const w = data.words[hover];
      ctx.strokeStyle = look.word;
      ctx.lineWidth = 1.5;
      roundRect(w.x * k - 2.5, w.y * k - 2.5, w.w * k + 5, w.h * k + 5, 4);
      ctx.stroke();
    }
  }
  if (dragRect) {
    const { x, y, w, h } = dragRect;
    ctx.fillStyle = alpha(look.word, 0.1);
    ctx.fillRect(x, y, w, h);
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = look.word;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
    ctx.setLineDash([]);
  }
}

function resize() {
  const dpr = devicePixelRatio || 1;
  ink.width = Math.round(innerWidth * dpr);
  ink.height = Math.round(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (data) k = innerWidth / data.imgW;
  draw();
}
addEventListener('resize', resize);
resize();

// --------------------------------------------------------------- hint ---

function setHint(text, busy = false) {
  hintText.textContent = text;
  dot.classList.toggle('busy', busy);
}

function updateHint() {
  if (!data || !data.ocr) return setHint('Finding the words on your screen…', true);
  if (!data.ocr.ok) {
    if (data.ocr.error === 'nolang') return setHint("Windows can't read text in your language yet: add English under Settings › Time & language › Language.");
    return setHint(`Couldn't read the screen (${data.ocr.error}).`);
  }
  if (!data.words.length) return setHint('No text found on this screen.');
  if (pendingBox) return setHint('Finding the words in your box…', true);
  if (start < 0) return setHint('Click the first word, then the last word. Or drag a box round the text.');
  return setHint('Now click the last word.');
}

function flash(text) {
  setHint(text);
  hint.classList.add('flash');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    hint.classList.remove('flash');
    updateHint();
  }, 1600);
}

// ------------------------------------------------------------ actions ---

function finish(ids) {
  if (done || !ids.length) return;
  done = true;
  draw();
  host.send('pick-event', { type: 'done', ids });
}

function cancel() {
  if (done) return;
  done = true;
  host.send('pick-event', { type: 'cancel' });
}

$('cancel').addEventListener('click', cancel);
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    cancel();
  } else if (e.key === 'Enter' && start >= 0) {
    e.preventDefault();
    finish(rangeIds(start, hover >= 0 ? hover : start));
  } else if (e.key === 'Backspace' && start >= 0) {
    start = -1;
    updateHint();
    draw();
  }
});
addEventListener('contextmenu', (e) => {
  e.preventDefault();
  cancel();
});

function clickAt(x, y) {
  if (!data?.ocr) return flash('Still finding the words. One moment…');
  if (!data.words?.length) return;
  const id = wordAt(x, y);
  if (id < 0) return flash('Click right on a word.');
  if (start < 0) {
    start = id;
    hover = id;
    updateHint();
    draw();
  } else finish(rangeIds(start, id));
}

addEventListener('pointerdown', (e) => {
  if (done || e.target.closest('.hint')) return;
  if (e.button !== 0) return;
  down = { x: e.clientX, y: e.clientY };
  dragging = false;
  document.documentElement.setPointerCapture?.(e.pointerId);
});

addEventListener('pointermove', (e) => {
  if (done) return;
  if (down) {
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (!dragging && Math.hypot(dx, dy) > 6) dragging = true;
    if (dragging) {
      dragRect = { x: Math.min(down.x, e.clientX), y: Math.min(down.y, e.clientY), w: Math.abs(dx), h: Math.abs(dy) };
      draw();
      return;
    }
  }
  const h = wordAt(e.clientX, e.clientY);
  document.body.classList.toggle('on-word', h >= 0);
  if (h !== hover && (h >= 0 || start < 0)) {
    hover = h;
    draw();
  }
});

addEventListener('pointerup', (e) => {
  if (done || !down) return;
  const wasDrag = dragging;
  down = null;
  dragging = false;
  if (!wasDrag) return clickAt(e.clientX, e.clientY);
  const r = dragRect;
  dragRect = null;
  draw();
  const box = { x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k };
  if (!data?.ocr) {
    pendingBox = box;
    return updateHint();
  }
  const ids = data.words ? boxIds(box) : [];
  if (ids.length) finish(ids);
  else flash('There are no words in that box. Try again, or click the first word.');
});

// --------------------------------------------------------------- data ---

host.on('pick-data', (d) => {
  const fresh = !data || data.image !== d.image;
  data = d;
  k = innerWidth / d.imgW;
  if (fresh) {
    shot.onload = () => shot.classList.add('loaded');
    shot.src = d.image;
  }
  if (d.words) prepare();
  if (pendingBox && d.ocr) {
    const box = pendingBox;
    pendingBox = null;
    const ids = d.words ? boxIds(box) : [];
    if (ids.length) return finish(ids);
    if (d.ocr.ok) flash('There are no words in that box. Try again, or click the first word.');
  }
  updateHint();
  draw();
});

window.__pickTest = () => ({ data, start, hover, k, lineBox: lineBox.filter(Boolean).length, rangeIds, boxIds, wordAt });
host.send('pick-event', { type: 'ready' });

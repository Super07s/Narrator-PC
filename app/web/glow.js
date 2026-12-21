// Draws the sentence and the word being read on top of the screen.
// The window ignores the mouse, so clicks go straight through to your apps.
import { watchLook, alpha } from './looks.js';

const root = document.documentElement;
watchLook((_t, look) => {
  root.style.setProperty('--line', look.line);
  root.style.setProperty('--word', look.word);
  root.style.setProperty('--word-fill', alpha(look.word, 0.34));
  root.style.setProperty('--word-glow', alpha(look.word, 0.35));
});

const bands = [];
let word = null;

function place(el, r, pad) {
  el.style.left = `${r.x - pad}px`;
  el.style.top = `${r.y - pad}px`;
  el.style.width = `${r.w + pad * 2}px`;
  el.style.height = `${r.h + pad * 2}px`;
}

window.narratorApp.on('glow-data', (d) => {
  if (d.clear) {
    for (const b of bands) b.remove();
    bands.length = 0;
    word?.remove();
    word = null;
    return;
  }
  const lines = d.lines || [];
  while (bands.length < lines.length) {
    const b = document.createElement('div');
    b.className = 'band';
    document.body.prepend(b);
    bands.push(b);
  }
  bands.forEach((b, i) => {
    b.hidden = i >= lines.length;
    if (i < lines.length) place(b, lines[i], 3);
  });
  const w = (d.words || [])[0];
  if (!w) {
    if (word) word.hidden = true;
    return;
  }
  if (!word) {
    word = document.createElement('div');
    word.className = 'word';
    document.body.append(word);
  }
  word.hidden = false;
  // one box round the whole word, even if it is split in two
  const all = d.words;
  const x0 = Math.min(...all.map((r) => r.x));
  const y0 = Math.min(...all.map((r) => r.y));
  const x1 = Math.max(...all.map((r) => r.x + r.w));
  const y1 = Math.max(...all.map((r) => r.y + r.h));
  place(word, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, 2);
});

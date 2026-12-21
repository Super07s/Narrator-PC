// Runs in a page: words and lines like Windows OCR would return them (CSS px, scale 1).
(() => {
  const lines = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  const words = [];
  while ((n = walker.nextNode())) {
    const re = /\S+/g; let m;
    while ((m = re.exec(n.data))) {
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      const rects = [...r.getClientRects()];
      if (!rects.length) continue;
      const b = rects[0];
      words.push({ t: m[0], x: b.left, y: b.top + 3, w: b.width, h: b.height - 6 });
    }
  }
  // group into lines by y and by column (gap > 40px splits)
  words.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const w of words) {
    const L = lines.find((l) => Math.abs(l.y - w.y) < 4 && w.x - l.x1 < 40 && w.x >= l.x1 - 1);
    if (L) { L.words.push(w); L.x1 = w.x + w.w; }
    else lines.push({ y: w.y, x1: w.x + w.w, words: [w] });
  }
  return { lines: lines.map((l) => ({ words: l.words })), angle: 0, lang: 'en-GB' };
})()

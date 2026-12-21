// Highlight colours for each player look (same as the extension's page highlights).
export const LOOKS = {
  classic: { line: 'rgba(242, 181, 68, 0.22)', word: '#F2B544', ink: '#1B1F2A' },
  quest: { line: 'rgba(96, 124, 255, 0.26)', word: '#ffd84a', ink: '#10164a' },
  deck: { line: 'rgba(255, 90, 31, 0.2)', word: '#ff5a1f', ink: '#1a1206' },
  expressive: { line: 'rgba(216, 198, 255, 0.2)', word: '#d8c6ff', ink: '#2a1758' },
  dots: { line: 'rgba(255, 255, 255, 0.16)', word: '#f2f2f2', ink: '#000000' },
};

export function alpha(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function watchLook(apply) {
  const set = (t) => apply(LOOKS[t] ? t : 'classic', LOOKS[t] || LOOKS.classic);
  chrome.storage.local.get('theme').then((s) => set(s.theme)).catch(() => set('classic'));
  chrome.storage.onChanged.addListener((c) => {
    if (c.theme) set(c.theme.newValue);
  });
}

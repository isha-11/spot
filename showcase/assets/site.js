// Shared by every page: theme switch, and small helpers for code excerpts.
import { EXCERPTS, PIN } from './excerpts.js';

export const REPO = 'https://github.com/isha-11/spot';
export const lineUrl = (path, a, b) => `${REPO}/blob/${PIN}/${path}#L${a}${b && b !== a ? `-L${b}` : ''}`;
export const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
export const NAMES = { exclude: 'Block', keep: 'Keep', mismatch: 'Fix the page', investigate: 'Ask the owner', wait: 'Wait' };
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('ch') ? 'es' : 's'}`;

/** el('p', { class: 'x', onclick }, 'text', child) */
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n[k] = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((x) => x != null));
  return n;
}

/** A code excerpt with a link to its exact lines. `hot` is a [first, last] range of real line numbers. */
export function codeBox(key, hot) {
  const { path, a, b, code } = EXCERPTS[key];
  const pre = el('pre', { tabindex: 0, role: 'region', 'aria-label': `${path}, lines ${a} to ${b}` });
  code.split('\n').forEach((line, i) => pre.append(el('span', { class: hot && a + i >= hot[0] && a + i <= hot[1] ? 'hot' : null }, line || ' ')));
  return el('div', { class: 'codebox' }, pre, el('a', { href: lineUrl(path, a, b), target: '_blank', rel: 'noopener' }, `${path}, lines ${a}–${b} ↗`));
}

/** One-of-many buttons. Returns a function that selects by value. */
export function chips(root, items, pick, label) {
  root.classList.add('chips');
  root.setAttribute('role', 'group');
  if (label) root.setAttribute('aria-label', label);
  const set = (value) => { for (const b of root.children) b.setAttribute('aria-pressed', String(b.dataset.v === value)); };
  root.replaceChildren(...items.map(([v, text]) => el('button', { type: 'button', class: 'chip', 'data-v': v, 'aria-pressed': 'false', onclick: () => { set(v); pick(v); } }, text)));
  return (v, run = true) => { set(v); if (run) pick(v); };
}

/** Draws the eye to a button the visitor reached another way, such as by typing its value. */
export function nudge(root, value) {
  const b = [...root.children].find((x) => x.dataset.v === value);
  if (b && root.scrollWidth > root.clientWidth) root.scrollTo({ left: b.offsetLeft - 20, behavior: calm.matches ? 'auto' : 'smooth' });
  if (b && !calm.matches) b.animate([{ transform: 'none' }, { transform: 'translateY(-9px) scale(1.05)' }, { transform: 'none' }, { transform: 'translateY(-4px)' }, { transform: 'none' }], { duration: 560, easing: 'ease-out' });
}

/** Spot's face, for the sections below the 3D one. Set data-mood to flat, pleased, stern or worried. */
for (const n of document.querySelectorAll('.face')) {
  const part = (cls, body) => `<g class="${cls}">${body}</g>`, ink = '#192a26';
  const ear = (d) => `<path d="${d}" fill="#145542" stroke="${ink}" stroke-width="5" stroke-linejoin="round"/>`;
  const bar = (x) => `<rect x="${x}" y="84" width="28" height="7" rx="3.5" fill="${ink}"/>`, eye = (x) => `<circle cx="${x}" cy="103" r="7.5" fill="${ink}"/>`;
  n.innerHTML = `<svg viewBox="14 30 212 140" aria-hidden="true">${part('ear l', ear('M60 70 C30 62 22 112 42 140 C58 124 62 100 60 70 Z'))}${part('ear r', ear('M180 70 C210 62 218 112 198 140 C182 124 178 100 180 70 Z'))}<rect x="60" y="44" width="120" height="116" rx="54" fill="#ead9b8" stroke="${ink}" stroke-width="6"/><ellipse cx="150" cy="82" rx="18" ry="20" fill="#d85c32"/>${part('brow l', bar(77))}${part('brow r', bar(135))}${part('eye', eye(91) + eye(149))}<path d="M108 118 Q120 110 132 118 Q128 130 120 130 Q112 130 108 118 Z" fill="${ink}"/><path class="lips" d="M101 144 Q120 144 139 144" fill="none" stroke="${ink}" stroke-width="5.5" stroke-linecap="round"/></svg>`;
}

const ORDER = ['system', 'light', 'dark'];
const button = document.querySelector('.theme');
const read = () => { try { return localStorage.getItem('spot-theme') || 'system'; } catch { return 'system'; } };
function show(mode) {
  if (mode === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
  button.textContent = `Theme: ${mode}`;
}
let mode = read();
show(mode);
button.onclick = () => {
  mode = ORDER[(ORDER.indexOf(mode) + 1) % 3];
  try { localStorage.setItem('spot-theme', mode); } catch { /* the choice lasts for this page only */ }
  show(mode);
};
for (const n of document.querySelectorAll('[data-code]')) n.replaceWith(codeBox(n.dataset.code, n.dataset.hot?.split(',').map(Number)));
for (const n of document.querySelectorAll('[data-copy]')) {
  n.onclick = async () => {
    const text = document.getElementById(n.dataset.copy).textContent;
    try { await navigator.clipboard.writeText(text); n.textContent = 'Copied'; } catch { n.textContent = 'Select and copy it by hand'; }
    setTimeout(() => { n.textContent = 'Copy'; }, 1800);
  };
}

/* The page links stay in reach while scrolling. On a phone only their row stays, and the rows above it slide away. */
const bar = document.querySelector('.top');
function measure() {
  const tuck = matchMedia('(max-width: 760px)').matches ? bar.querySelector('nav').offsetTop - 2 : 0, root = document.documentElement.style;
  root.setProperty('--tuck', `${tuck}px`);
  root.setProperty('--bar', `${bar.offsetHeight - tuck}px`);
}
const stick = () => bar.classList.toggle('stuck', scrollY > 30);
new ResizeObserver(measure).observe(bar, { box: 'border-box' });
addEventListener('scroll', stick, { passive: true });
measure(); stick();

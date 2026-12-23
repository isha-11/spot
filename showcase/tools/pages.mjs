// Wraps pages/*.html in the shared head, header and footer. Usage: node tools/pages.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
const ROOT = join(import.meta.dirname, '..');
const OUT = { home: 'index.html', evals: 'evals/index.html', stories: 'stories/index.html', how: 'how-it-works/index.html' };
const CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/';
const THREE = {
  three: ['build/three.module.min.js', 'sha256-CP11RdE9LH+2WraRUwqALa/v1jhZZQGFTyZ9D7E8Oec='],
  'three/addons/environments/RoomEnvironment.js': ['examples/jsm/environments/RoomEnvironment.js', 'sha256-hYab3SL3zwsi5o3O/my3EEgK8PXJAadvendk/Qf8gBQ='],
  'three/addons/geometries/RoundedBoxGeometry.js': ['examples/jsm/geometries/RoundedBoxGeometry.js', 'sha256-0grq9wd8RZqNlS0hVzjXtE+6AoRAu4YthLYio08MgLs='],
};
const importMap = JSON.stringify({ imports: Object.fromEntries(Object.entries(THREE).map(([k, [p]]) => [k, CDN + p])), integrity: Object.fromEntries(Object.values(THREE).map(([p, h]) => [CDN + p, h])) });
const SITE = 'https://isha-11.github.io/spot-demo/';
const PIN = '9796c4efd32055d699e11770f9acccf1b373f6ac', BLOB = `https://github.com/isha-11/spot/blob/${PIN}/`;
const NAV = [['evals', 'Evaluations', 'evals/'], ['stories', 'Demo stories', 'stories/'], ['how', 'How it works', 'how-it-works/']];

// The other pages, each offered by the question it opens with.
const DOORS = { home: ['Start', 'Both searches say “free.” Which one wastes your money?', ''], evals: ['Evaluations', 'Can you judge a search better than the AI?', 'evals/'], stories: ['Demo stories', 'You run the ads. What would you block?', 'stories/'], how: ['How it works', 'Take out a safeguard. See what breaks.', 'how-it-works/'] };
const doors = (name, up) => `<section class="sec" id="more"><h2>Three more things to try</h2>
  <div class="doors">${Object.entries(DOORS).filter(([k]) => k !== name).map(([, [t, q, h]]) => `<a class="door" href="${up}${h || (up ? '' : './')}"><span>${t}</span><b>${q}</b><i>Try it →</i></a>`).join('')}</div>
</section>

`;
for (const [name, out] of Object.entries(OUT)) {
  const src = readFileSync(join(ROOT, 'pages', `${name}.html`), 'utf8');
  const m = JSON.parse(src.match(/^<!--(\{.*?\})-->/s)[1]);
  const up = name === 'home' ? '' : '../';
  const spot = name === 'home' ? '<section class="sec bill"' : '</main>';
  if (src.split(spot).length !== 2) throw new Error(`${name}: nowhere to put the links to the other pages`);
  const body = src.replace(spot, () => doors(name, up) + spot).replace(/^<!--.*?-->\s*/s, '').replace(/<a href="src:([^"#]+)(#[^"]*)?"/g, (_, path, line = '') => `<a href="${BLOB}${path}${line}" target="_blank" rel="noopener"`);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${m.title}</title>
<meta name="description" content="${m.desc}">
<meta name="author" content="Isha Pachkawade">
<meta property="og:title" content="${m.title}">
<meta property="og:description" content="${m.desc}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Spot">
<meta property="og:url" content="${SITE}${out.replace('index.html', '')}">
<meta property="og:image" content="${SITE}og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Spot, a ceramic dog. Both searches say free. Which one wastes your money?">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${SITE}${out.replace('index.html', '')}">
<link rel="icon" href="${up}assets/logo.svg">
<script>try{const t=localStorage.getItem('spot-theme');if(t&&t!=='system')document.documentElement.dataset.theme=t}catch{}</script>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400;500;600&family=Martian+Mono:wght@400;500;600&display=swap">
<link rel="stylesheet" href="${up}assets/site.css">
<link rel="stylesheet" href="${up}assets/${m.css}">
${m.three ? `<script type="importmap">${importMap}</script>\n` : ''}<script type="module" src="${up}assets/site.js"></script>
${m.js ? `<script type="module" src="${up}assets/${m.js}"></script>\n` : ''}</head>
<body class="${name}">
<a class="skip" href="#main">Skip to the content</a>
<header class="top">
  <a class="brand" href="${up || './'}"${name === 'home' ? ' aria-current="page"' : ''}><img src="${up}assets/logo.svg" alt="">Spot</a>
  <nav aria-label="Pages">${NAV.map(([k, t, h]) => `<a href="${up}${h}"${k === name ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
  <div class="maker"><span class="by">Built by Isha Pachkawade</span><a href="https://www.linkedin.com/in/isha-pachkawade/" target="_blank" rel="noopener">LinkedIn</a><a href="https://github.com/isha-11" target="_blank" rel="noopener">GitHub</a><button class="theme" type="button">Theme: system</button></div>
</header>
${body.trim()}
<footer class="foot"><span>Built by Isha Pachkawade</span><a href="https://www.linkedin.com/in/isha-pachkawade/" target="_blank" rel="noopener">LinkedIn</a><a href="https://github.com/isha-11" target="_blank" rel="noopener">GitHub</a><a href="https://github.com/isha-11/spot" target="_blank" rel="noopener">Source code</a><span>Every business and ad account here is fictional.</span></footer>
</body>
</html>
`;
  mkdirSync(dirname(join(ROOT, out)), { recursive: true });
  writeFileSync(join(ROOT, out), html);
}

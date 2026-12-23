// Copies only the files visitors need into a checkout of isha-11/spot-demo. It does not commit or push.
// Usage: node tools/publish.mjs <checkout>
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const ROOT = join(import.meta.dirname, '..'), out = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(join(out, '.git'))) throw new Error('Give the path of a spot-demo checkout.');
const BASE = '/spot-demo/', COPY = ['index.html', 'og.png', 'assets', 'engine', 'evals', 'stories', 'how-it-works'];
for (const f of COPY) if (!existsSync(join(ROOT, f))) throw new Error(`Missing ${f}`);
for (const f of readdirSync(out)) if (f !== '.git') rmSync(join(out, f), { recursive: true });
for (const f of COPY) cpSync(join(ROOT, f), join(out, f), { recursive: true });
writeFileSync(join(out, '.nojekyll'), '');
writeFileSync(join(out, 'README.md'), `# Spot's live site

These are the built files for https://isha-11.github.io/spot-demo/. The source is in [\`showcase/\`](https://github.com/isha-11/spot/tree/main/showcase) in the Spot repo. Make changes there, because publishing overwrites this repo.
`);
const page = (title, head, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${head}<link rel="icon" href="${BASE}assets/logo.svg">
<link rel="stylesheet" href="${BASE}assets/site.css">
</head>
<body>
<main class="sec">
${body}
</main>
</body>
</html>
`;
// The first version of the site had these addresses, and Spot's README links to one.
const OLD = { northwind: '', 'northwind-yes': '', 'northwind-no': '', northpeak: 'stories/#northpeak', coolbreeze: 'stories/#coolbreeze' };
for (const [id, to] of Object.entries(OLD)) {
  mkdirSync(join(out, 't', id), { recursive: true });
  writeFileSync(join(out, 't', id, 'index.html'), page('Spot', `<meta name="robots" content="noindex">\n<meta http-equiv="refresh" content="0; url=${BASE}${to}">\n`, `<p>This page moved. <a href="${BASE}${to}">Go to the new page</a></p>`));
}
writeFileSync(join(out, '404.html'), page('Page not found · Spot', '<meta name="robots" content="noindex">\n', `<h1>Spot can’t find that page</h1>\n<p><a href="${BASE}">Go to the start</a></p>`));
console.log(`Ready in ${out}. Nothing is committed or pushed.`);

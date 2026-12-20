// Builds the static GitHub Pages demo into ./out from an isolated staging copy.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const templates = join(root, 'scripts', 'pages');
const outDir = join(root, 'out');
const REPORT = 'dev-live-verified.json';
const SEALED_REPORT = 'sealed.json';
const TURN_IDS = ['northwind', 'northpeak', 'coolbreeze', 'northwind-yes', 'northwind-no'];
const DEFAULT_BASE = '/spot-demo';

// PAGES_BASE is '' (domain root) or a single path segment such as '/spot-demo-preview'.
function resolveBase(raw) {
  if (raw === undefined) return DEFAULT_BASE;
  const base = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  if (base === '') return '';
  if (!/^\/(?!\.\.?$)[A-Za-z0-9._-]+$/.test(base)) {
    throw new Error(`invalid PAGES_BASE ${JSON.stringify(raw)}: use '' for the site root or a single path like '/spot-demo' (leading slash, no trailing slash)`);
  }
  return base;
}

let BASE;
try {
  BASE = resolveBase(process.env.PAGES_BASE);
} catch (e) {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
}

const stage = mkdtempSync(join(root, '.pages-stage-'));
let failed = false;
try {
  const skip = (src) => {
    const rel = relative(root, src).split('\\').join('/');
    return !/(^|\/)(\.env[^/]*|\.git|node_modules|\.next|\.DS_Store)(\/|$)/.test(rel) && !/\.map$/.test(rel);
  };
  for (const dir of ['components', 'ui', 'lib']) cpSync(join(root, dir), join(stage, dir), { recursive: true, filter: skip });
  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), join(stage, 'public'), { recursive: true, filter: skip });
  cpSync(join(root, 'app'), join(stage, 'app'), {
    recursive: true,
    filter: (src) => {
      const rel = relative(root, src).split('\\').join('/');
      return skip(src) && rel !== 'app/api' && rel !== 'app/ledger';
    },
  });
  const intentDir = join(stage, 'eval', 'intent');
  mkdirSync(join(intentDir, 'results'), { recursive: true });
  for (const f of ['cli.ts', 'score.ts', 'baselines.ts']) copyFileSync(join(root, 'eval', 'intent', f), join(intentDir, f));
  // Only these two aggregates are staged. No other result file or lock goes into the build.
  for (const f of [REPORT, SEALED_REPORT]) copyFileSync(join(root, 'eval', 'intent', 'results', f), join(intentDir, 'results', f));

  const evalsPage = join(stage, 'app', 'evals', 'page.tsx');
  const src = readFileSync(evalsPage, 'utf8');
  const next = src.replace(/^export const dynamic = 'force-dynamic';\n/m, '');
  if (next === src) throw new Error('evals page no longer exports force-dynamic; update build-pages');
  writeFileSync(evalsPage, next);

  copyFileSync(join(templates, 'turn-page.tsx'), join(stage, 'app', 't', '[turnId]', 'page.tsx'));
  copyFileSync(join(templates, 'next.config.ts'), join(stage, 'next.config.ts'));
  copyFileSync(join(templates, 'tsconfig.json'), join(stage, 'tsconfig.json'));
  writeFileSync(join(stage, 'package.json'), JSON.stringify({ name: 'spot-pages', private: true, type: 'module' }));
  symlinkSync(join(root, 'node_modules'), join(stage, 'node_modules'), 'dir');

  const env = { ...process.env, NEXT_PUBLIC_SPOT_STATIC: '1', NEXT_TELEMETRY_DISABLED: '1', PAGES_BASE: BASE };
  delete env.DATABASE_URL;
  const res = spawnSync(process.execPath, [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], { cwd: stage, env, stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`next build failed (${res.status})`);

  const built = join(stage, 'out');
  if (!existsSync(built)) throw new Error('next build produced no out/ directory');
  rmSync(outDir, { recursive: true, force: true });
  cpSync(built, outDir, { recursive: true });
  writeFileSync(join(outDir, '.nojekyll'), '');

  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const files = walk(outDir);
  const bad = files.filter((f) => /\.map$/.test(f));
  if (bad.length) throw new Error(`source maps in output: ${bad.join(', ')}`);
  const required = ['index.html', 'evals/index.html', 'how-it-works/index.html', 'stories/index.html', 'og.png', '404.html', ...TURN_IDS.map((t) => `t/${t}/index.html`)];
  const missing = required.filter((r) => !existsSync(join(outDir, r)));
  if (missing.length) throw new Error(`missing static routes: ${missing.join(', ')}`);
  if (existsSync(join(outDir, 'api')) || existsSync(join(outDir, 'ledger'))) throw new Error('api or ledger leaked into output');
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  if (!html.includes(`${BASE}/_next/`)) throw new Error('assets are not under the basePath');
  console.log(`pages build ok: ${files.length} files in out/ (${BASE}/)`);
} catch (e) {
  failed = true;
  console.error(String(e instanceof Error ? e.message : e));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

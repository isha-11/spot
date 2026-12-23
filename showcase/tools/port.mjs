// Builds engine/ from Spot's own TypeScript. Usage: node tools/port.mjs <path-to-spot-clone>
// Types are blanked out in place, so line N here is line N in the source at the pinned commit.
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, posix } from 'node:path';

const SRC = process.argv[2];
const OUT = join(import.meta.dirname, '..', 'engine');
export const PIN = '9796c4efd32055d699e11770f9acccf1b373f6ac';
const head = execFileSync('git', ['-C', SRC, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== PIN) throw new Error(`clone is at ${head}, expected ${PIN}`);

const FILES = [
  'lib/intent/matching.ts', 'lib/intent/support.ts', 'lib/intent/claims.ts', 'lib/intent/contracts.ts',
  'lib/intent/guard.ts', 'lib/intent/revalidate.ts', 'lib/intent/store.ts', 'lib/intent/showcase.ts',
  'lib/intent/stories.ts', 'lib/applier.ts', 'lib/events.ts', 'lib/ids.ts', 'lib/mock-ads-client.ts',
  'lib/scenarios.ts', 'services/mock-ads/store.ts',
];
// The only replacements: the database driver, the schema library and Node's crypto.
const SHIMS = { zod: 'shim/zod.js', 'node:crypto': 'shim/crypto.js', 'lib/db': 'shim/db.js' };

for (const file of FILES) {
  const dir = posix.dirname(file);
  let js = stripTypeScriptTypes(readFileSync(join(SRC, file), 'utf8').replace(/\r\n/g, '\n'), { mode: 'strip' });
  js = js.replace(/(from\s+|import\s+)'([^']+)'/g, (m, lead, spec) => {
    const abs = spec.startsWith('.') ? posix.join(dir, spec) : spec;
    const target = SHIMS[abs] ?? `${abs}.js`;
    const rel = posix.relative(dir, target);
    return `${lead}'${rel.startsWith('.') ? rel : './' + rel}'`;
  });
  js = js.split('\n').map((l) => l.trimEnd()).join('\n');
  const out = join(OUT, file.replace(/\.ts$/, '.js'));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, js);
}
console.log(`${FILES.length} files from ${PIN.slice(0, 7)}`);

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EvalCase, EvalLabels, TrapCategory } from '../types';
import { TRAP_CATEGORIES } from '../types';
import { devCases } from './dev';

export { devCases };

export const HELDOUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'heldout');

export function validateHeldoutFile(raw: unknown, file: string): EvalCase {
  const fail = (message: string): never => {
    throw new Error(`heldout case ${file}: ${message}`);
  };
  if (!raw || typeof raw !== 'object') return fail('not an object');
  const obj = raw as Record<string, unknown>;
  const spec = obj.spec as EvalCase['spec'] | undefined;
  const labels = obj.labels as EvalLabels | undefined;
  if (!spec || typeof spec !== 'object' || typeof spec.id !== 'string') return fail('spec with id is required');
  if (!Array.isArray(spec.campaigns)) return fail('spec.campaigns must be an array');
  if (!labels || !Array.isArray(labels.mustPropose) || !Array.isArray(labels.mustNotPropose)) {
    return fail('labels.mustPropose and labels.mustNotPropose are required');
  }
  const traps = (Array.isArray(obj.traps) ? obj.traps : []) as TrapCategory[];
  for (const trap of traps) {
    if (!TRAP_CATEGORIES.includes(trap)) return fail(`unknown trap category ${String(trap)}`);
  }
  return {
    id: typeof obj.id === 'string' ? obj.id : spec.id,
    suite: 'heldout',
    version: typeof obj.version === 'string' ? obj.version : 'v1',
    description: typeof obj.description === 'string' ? obj.description : '',
    traps,
    spec,
    labels: {
      mustPropose: labels.mustPropose,
      mustNotPropose: labels.mustNotPropose,
      acceptable: Array.isArray(labels.acceptable) ? labels.acceptable : [],
    },
  };
}

export function loadHeldoutCases(dir: string = HELDOUT_DIR): EvalCase[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => validateHeldoutFile(JSON.parse(readFileSync(path.join(dir, file), 'utf8')), file));
}

export function loadCases(suite: 'dev' | 'heldout'): EvalCase[] {
  return suite === 'dev' ? devCases : loadHeldoutCases(process.env.HELDOUT_DIR || HELDOUT_DIR);
}

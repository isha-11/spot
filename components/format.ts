import type { ProposalState, ProposalTarget } from '../lib/types';

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function formatUsd(value: unknown, digits = 4): string {
  const n = num(value);
  if (n === null) return 'n/a';
  return `$${n.toFixed(digits)}`;
}

export function formatPct(value: unknown, digits = 0): string {
  const n = num(value);
  if (n === null) return 'n/a';
  return `${(n * 100).toFixed(digits)}%`;
}

export function formatCount(value: unknown): string {
  const n = num(value);
  if (n === null) return 'n/a';
  return Math.round(n).toLocaleString('en-US');
}

export function formatMs(value: unknown): string {
  const n = num(value);
  if (n === null) return 'n/a';
  if (n < 1000) return `${Math.round(n)} ms`;
  return `${(n / 1000).toFixed(1)} s`;
}

export function formatDateTime(value: unknown): string {
  if (typeof value !== 'string') return 'n/a';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function changeTypeLabel(type: string): string {
  if (type === 'add_negative_keyword') return 'Add negative keyword';
  if (type === 'pause_keyword') return 'Pause keyword';
  return type;
}

export function describeTarget(target: Partial<ProposalTarget> | null | undefined): string {
  if (!target) return 'unknown target';
  const name = target.keyword ?? target.keywordId ?? 'unknown keyword';
  const parts = [`"${name}"`];
  if (target.matchType) parts.push(`(${target.matchType})`);
  if (target.adGroupId) parts.push(`in ${target.adGroupId}`);
  return parts.join(' ');
}

export function stateLabel(state: string): string {
  return state.replace(/_/g, ' ');
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info';

export function stateTone(state: ProposalState | string): Tone {
  switch (state) {
    case 'confirmed':
      return 'ok';
    case 'partially_applied':
      return 'warn';
    case 'failed':
    case 'validator_rejected':
    case 'rejected':
      return 'bad';
    case 'awaiting_approval':
    case 'applying':
    case 'approved':
    case 'edited':
      return 'info';
    default:
      return 'neutral';
  }
}

export function outcomeLabel(outcome: string): string {
  if (outcome === 'partially_applied') return 'partially applied: write accepted, change not confirmed';
  if (outcome === 'confirmed') return 'confirmed';
  if (outcome === 'failed') return 'failed';
  if (outcome === 'pending') return 'pending';
  return outcome;
}

export function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const err = (body as { error?: unknown }).error;
    if (err && typeof err === 'object') {
      const e = err as { code?: unknown; message?: unknown };
      const msg = typeof e.message === 'string' ? e.message : null;
      const code = typeof e.code === 'string' ? e.code : null;
      if (msg && code) return `${msg} (${code}, HTTP ${status})`;
      if (msg) return `${msg} (HTTP ${status})`;
      if (code) return `${code} (HTTP ${status})`;
    }
    if (typeof err === 'string') return `${err} (HTTP ${status})`;
  }
  return `Request failed (HTTP ${status})`;
}

export function buildEditedPayload(
  original: ProposalTarget,
  fields: { keyword: string; matchType: string },
): ProposalTarget {
  const out: ProposalTarget = { ...original };
  const keyword = fields.keyword.trim();
  if (keyword) out.keyword = keyword;
  if (fields.matchType === 'exact' || fields.matchType === 'phrase' || fields.matchType === 'broad') {
    out.matchType = fields.matchType;
  }
  return out;
}

export type DiffRow = { key: string; requested: unknown; confirmed: unknown; differs: boolean };

export function diffRequestedConfirmed(
  requested: Record<string, unknown> | null | undefined,
  confirmed: Record<string, unknown> | null | undefined,
): DiffRow[] {
  const r = requested ?? {};
  const c = confirmed ?? {};
  const keys = Array.from(new Set([...Object.keys(r), ...Object.keys(c)]));
  return keys.map((key) => ({
    key,
    requested: r[key],
    confirmed: c[key],
    differs: JSON.stringify(r[key] ?? null) !== JSON.stringify(c[key] ?? null),
  }));
}

export function summarizeEvent(type: string, payload: Record<string, unknown> | null | undefined): string {
  const p = payload ?? {};
  const s = (k: string) => (p[k] === undefined || p[k] === null ? '' : String(p[k]));
  switch (type) {
    case 'turn.started':
      return `worker ${s('workerId')} claimed the turn`;
    case 'audit.requested':
      return `audit ${s('accountId')} ${s('from')} to ${s('to')} (${s('agentVersion')})`;
    case 'model.request':
      return `model ${s('model')} step ${s('step')}, ${s('messageCount')} messages`;
    case 'model.response': {
      const calls = Array.isArray(p.toolCalls) ? p.toolCalls.length : 0;
      return `step ${s('step')}: ${calls} tool call${calls === 1 ? '' : 's'}`;
    }
    case 'tool.call':
      return `call ${s('name')}`;
    case 'tool.result':
      return `${s('name')} ${p.ok === false ? 'failed' : 'returned'}${p.error ? `: ${s('error')}` : ''}`;
    case 'proposal.created':
      return `proposal: ${changeTypeLabel(s('type'))}. ${s('reason')}`;
    case 'validator.rejected':
      return `validator rejected: ${Array.isArray(p.notes) ? p.notes.join('; ') : ''}`;
    case 'turn.completed':
      return 'turn completed';
    case 'turn.failed':
      return `turn failed: ${s('error')}`;
    case 'proposal.decision':
      return `decision ${s('action')}${p.note ? `: ${s('note')}` : ''}`;
    case 'apply.started':
      return `apply started, attempt ${s('attempt')}`;
    case 'apply.attempt':
      return `apply attempt ${s('attempt')}: ${s('status')}${p.error ? ` (${s('error')})` : ''}`;
    case 'apply.confirmed':
      return 'apply confirmed by read-back';
    case 'apply.failed':
      return `apply failed: ${s('error')}`;
    case 'ledger.updated':
      return `ledger outcome ${s('outcome')}`;
    default:
      return '';
  }
}

export const RELEVANT_REFETCH_EVENTS = new Set([
  'turn.started',
  'turn.completed',
  'turn.failed',
  'proposal.created',
  'proposal.decision',
  'apply.started',
  'apply.attempt',
  'apply.confirmed',
  'apply.failed',
  'ledger.updated',
]);

export function mergeEvents<T extends { seq: number }>(existing: T[], incoming: T[]): T[] {
  const bySeq = new Map<number, T>();
  for (const e of existing) bySeq.set(e.seq, e);
  for (const e of incoming) bySeq.set(e.seq, e);
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}

export type ValidatorRejection = { type: string; keyword: string; notes: string[] };

/** Proposals the validator refused during a turn, from its event log. */
export function validatorRejections(
  events: Array<{ type: string; payload: Record<string, unknown> }>,
): ValidatorRejection[] {
  const out: ValidatorRejection[] = [];
  for (const e of events) {
    if (e.type !== 'validator.rejected') continue;
    const target = (e.payload.target ?? {}) as { keyword?: unknown; keywordId?: unknown };
    const notes = Array.isArray(e.payload.notes) ? e.payload.notes.filter((n): n is string => typeof n === 'string') : [];
    out.push({
      type: String(e.payload.type ?? ''),
      keyword: typeof target.keyword === 'string' ? target.keyword : String(target.keywordId ?? ''),
      notes,
    });
  }
  return out;
}

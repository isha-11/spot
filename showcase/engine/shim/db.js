// An in-memory stand-in for Postgres. It answers only the SQL that Spot's applier, revalidation,
// event log and audit store send, and throws on anything else. Transactions run one at a time and
// roll back on error. The clock is virtual, so a 60-second lease does not take 60 seconds.
const fresh = () => ({ turns: new Map(), events: [], proposals: new Map(), decisions: [], ledger: new Map(), accounts: new Map(), audits: new Map() });
let t = fresh();
let clock = Date.parse('2026-12-16T09:00:00.000Z');
let eventId = 0;
let lock = Promise.resolve();
const listeners = new Set();

export const db = {
  get tables() { return t; },
  reset() { t = fresh(); eventId = 0; clock = Date.parse('2026-12-16T09:00:00.000Z'); lock = Promise.resolve(); },
  now: () => clock,
  advance(ms) { clock += ms; },
  /** Called before each transaction, so the page can slow the run down enough to watch. */
  pace: async () => {},
  onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const rows = (list) => ({ rows: structuredClone(list), rowCount: list.length });
const ledgerFor = (proposalId) => [...t.ledger.values()].filter((l) => l.proposal_id === proposalId);

/** [how the statement starts or what it contains, handler] */
const STATEMENTS = [
  ['SELECT id FROM turns WHERE id = $1 FOR UPDATE', ([id]) => rows([t.turns.get(id)].filter(Boolean))],
  ['SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq', ([id]) => rows([{ next_seq: t.events.filter((e) => e.turn_id === id).length + 1 }])],
  ['INSERT INTO events', ([turn_id, seq, type, payload]) => {
    const e = { id: ++eventId, turn_id, seq, type, payload: json(payload), created_at: new Date(clock).toISOString() };
    t.events.push(e);
    return rows([e]);
  }],
  ['SELECT pg_notify', ([, body]) => {
    const { turnId, seq } = JSON.parse(body);
    const e = t.events.find((x) => x.turn_id === turnId && x.seq === seq);
    if (e) for (const fn of listeners) fn(structuredClone(e));
    return rows([]);
  }],
  ['SELECT id, turn_id, seq, type, payload, created_at FROM events', ([id, after]) => rows(t.events.filter((e) => e.turn_id === id && e.seq > after))],
  // lib/applier.ts
  ['SELECT p.id, p.turn_id, p.account_id, p.type, p.target, p.state, p.idempotency_key', ([staleMs]) => rows([...t.proposals.values()]
    .filter((p) => {
      const l = ledgerFor(p.id)[0];
      if (['approved', 'edited'].includes(p.state) && !l) return p.intent_query_id === null || p.state === 'approved';
      return p.state === 'applying' && p.updated_at < clock - staleMs && (!l || l.outcome === 'pending');
    })
    .sort((a, b) => a.updated_at - b.updated_at || (a.id < b.id ? -1 : 1)).slice(0, 1))],
  ['SELECT edited_payload FROM decisions', ([id]) => rows(t.decisions.filter((d) => d.proposal_id === id && d.edited_payload).slice(-1))],
  ['SELECT id, outcome, attempts, error FROM ledger', ([id]) => rows(ledgerFor(id))],
  ['UPDATE ledger SET requested = $2::jsonb', ([id, requested]) => { Object.assign(t.ledger.get(id), { requested: json(requested), updated_at: clock }); return rows([]); }],
  ["VALUES ($1, $2, $3, $4::jsonb, NULL, 'pending', 0, NULL, now(), now())", ([id, proposal_id, idempotency_key, requested]) => {
    if (ledgerFor(proposal_id).length) throw Object.assign(new Error('duplicate key'), { code: '23505' });
    t.ledger.set(id, { id, proposal_id, idempotency_key, requested: json(requested), confirmed: null, outcome: 'pending', attempts: 0, error: null, updated_at: clock });
    return rows([]);
  }],
  ["UPDATE proposals SET state = 'applying'", ([id]) => { Object.assign(t.proposals.get(id), { state: 'applying', updated_at: clock }); return rows([]); }],
  ['UPDATE ledger SET attempts = GREATEST(attempts, $2)', ([id, attempts, error]) => {
    const l = t.ledger.get(id);
    Object.assign(l, { attempts: Math.max(l.attempts, attempts), error, updated_at: clock });
    return rows([]);
  }],
  ['UPDATE proposals SET updated_at = now()', ([id]) => { t.proposals.get(id).updated_at = clock; return rows([]); }],
  ['UPDATE proposals SET state = $2', ([id, state]) => { Object.assign(t.proposals.get(id), { state, updated_at: clock }); return rows([]); }],
  ['ON CONFLICT (proposal_id) DO UPDATE SET', ([id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error]) => {
    const old = ledgerFor(proposal_id)[0];
    const next = { requested: json(requested), confirmed: confirmed === null ? null : json(confirmed), outcome, error, updated_at: clock };
    if (old) Object.assign(old, next, { attempts: Math.max(old.attempts, attempts) });
    else t.ledger.set(id, { id, proposal_id, idempotency_key, attempts, ...next });
    return rows([]);
  }],
  // lib/intent/revalidate.ts
  ['ia.visitor_id AS acct_visitor, ia.input AS acct_input', ([id]) => {
    const p = t.proposals.get(id);
    if (!p) return rows([]);
    const turn = t.turns.get(p.turn_id), acct = t.accounts.get(p.account_id);
    return rows([{ ...p, turn_account: turn.account_id, turn_visitor: turn.visitor_id, acct_visitor: acct?.visitor_id ?? null, acct_input: acct?.input ?? null }]);
  }],
  ['SELECT input, existing, fingerprint', ([id]) => rows([t.audits.get(id)].filter(Boolean))],
  // lib/intent/store.ts
  ['INSERT INTO intent_audits', ([turn_id, input, existing, fingerprint]) => {
    if (!t.audits.has(turn_id)) t.audits.set(turn_id, { turn_id, input: json(input), existing: json(existing), fingerprint, raw: null, findings: null, blocked: null });
    return rows([]);
  }],
  ['SELECT account_id FROM turns WHERE id = $1', ([id]) => rows([t.turns.get(id)].filter(Boolean))],
  ['UPDATE intent_audits SET raw', ([id, raw, findings, blocked]) => { Object.assign(t.audits.get(id), { raw: json(raw), findings: json(findings), blocked: json(blocked) }); return rows([]); }],
  ['SELECT id FROM proposals WHERE turn_id = $1', ([id]) => rows([...t.proposals.values()].filter((p) => p.turn_id === id))],
  ['INSERT INTO proposals', ([id, turn_id, account_id, target, reason, evidence, idempotency_key, intent_query_id]) => {
    if ([...t.proposals.values()].some((p) => p.idempotency_key === idempotency_key)) return rows([]);
    t.proposals.set(id, { id, turn_id, account_id, type: 'add_negative_keyword', target: json(target), reason, evidence: json(evidence), state: 'awaiting_approval', idempotency_key, intent_query_id, updated_at: clock });
    return rows([{ id }]);
  }],
];

export async function query(text, params = []) {
  const sql = text.replace(/\s+/g, ' ').trim();
  const hit = STATEMENTS.find(([key]) => sql.includes(key));
  if (!hit) throw new Error(`the in-memory database does not know this statement: ${sql.slice(0, 80)}`);
  return hit[1](params);
}

export async function withTransaction(fn) {
  await db.pace();
  const mine = lock;
  let release;
  lock = new Promise((r) => { release = r; });
  await mine;
  const saved = structuredClone(t);
  try {
    return await fn({ query });
  } catch (error) {
    t = saved;
    throw error;
  } finally {
    release();
  }
}

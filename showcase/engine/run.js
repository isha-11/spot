// Runs one approved block through Spot's real applier, with a fault the visitor picks.
// Real code: lib/applier, lib/events, lib/intent/revalidate, guard, store, and the mock Ads API store.
// Stand-ins: shim/db.js for Postgres, and the fetch function below for the network.
import { db } from './shim/db.js';
import { withTransaction } from './shim/db.js';
import { processNextProposal } from './lib/applier.js';
import { MockAdsClient } from './lib/mock-ads-client.js';
import { auditFingerprint, guardFindings } from './lib/intent/guard.js';
import { finishAudit, insertAudit } from './lib/intent/store.js';
import { scenarioForIntent, showcaseFindings, showcaseInput } from './lib/intent/showcase.js';
import { HttpError, MockAdsStore } from './services/mock-ads/store.js';

export const FAULTS = ['none', 'lost', 'kill', 'drift'];
const TOKEN = 'browser-demo';
const STALE_MS = 60_000; // DEFAULT_STALE_AFTER_MS in lib/applier.ts

/** The same routes as services/mock-ads/routes.ts, minus Express. */
function serve(store, url, init, key = init.headers['Idempotency-Key']) {
  const { pathname, searchParams } = new URL(url);
  const [, , , id, what] = pathname.split('/');
  try {
    let body;
    if (pathname === '/v1/auth/token') body = store.issueToken();
    else if (init.method === 'GET' && what === 'negatives') body = store.getNegatives(id);
    else if (init.method === 'GET' && what === 'search-terms') body = store.getSearchTerms(id, { from: searchParams.get('from') ?? undefined, to: searchParams.get('to') ?? undefined });
    else if (init.method === 'POST' && what === 'negative-keywords') body = store.addNegativeKeyword(id, JSON.parse(init.body), key);
    else throw new HttpError(404, 'not_found', pathname);
    return new Response(JSON.stringify(body), { status: 200 });
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return new Response(JSON.stringify({ error: { code: e.code, message: e.message } }), { status: e.status });
  }
}

/**
 * @param {object} o
 * @param {'none'|'lost'|'kill'|'drift'} o.fault
 * @param {'key'|'recheck'} [o.without] takes one safeguard away, by changing what Spot is told, never Spot's code:
 *   key: the API sees a new key on every request. recheck: the stored facts are not updated, so the recheck reads the old ones.
 * @param {(step: object) => void} [o.on] called with every step as it happens
 * @param {(ms: number) => Promise<void>} [o.wait] real-time pause, for watching
 */
export async function runBlock({ fault = 'none', without, queryId = 'q_free_espresso_machine_home', on = () => {}, wait = async () => {} } = {}) {
  db.reset();
  const input = showcaseInput();
  const account = 'northwind-demo', visitor = 'visitor-1', turn = 'turn_demo';
  const store = new MockAdsStore({ staticToken: TOKEN, now: db.now, showcase: scenarioForIntent(input, account) });
  db.tables.turns.set(turn, { id: turn, account_id: account, visitor_id: visitor });
  db.tables.accounts.set(account, { account_id: account, visitor_id: visitor, input: structuredClone(input) });

  const guarded = guardFindings(input, showcaseFindings());
  await withTransaction(async (tx) => {
    await insertAudit(tx, turn, input, [], auditFingerprint(input, []));
    await finishAudit(tx, turn, showcaseFindings(), guarded.findings, guarded.blocked);
  });
  const proposal = [...db.tables.proposals.values()].find((p) => p.intent_query_id === queryId);
  proposal.state = 'approved';
  on({ kind: 'approved', key: proposal.idempotency_key });

  let armed = fault, keys = 0;
  const stats = { writes: 0, attempts: 0 };
  const count = () => store.getNegatives(account).rows.length;

  const clientFor = (worker) => new MockAdsClient({
    baseUrl: 'https://mock-ads.invalid', token: TOKEN,
    fetchImpl: async (url, init) => {
      const write = init.method === 'POST' && String(url).endsWith('/negative-keywords');
      const path = new URL(url).pathname.split('/').at(-1);
      on({ kind: 'request', worker, write, path, key: init.headers['Idempotency-Key'] });
      await wait(420);
      const before = count();
      const response = serve(store, url, init, without === 'key' ? `new-key-${++keys}` : undefined);
      if (write) {
        stats.writes += 1;
        const changed = count() > before;
        if (armed === 'lost') { armed = 'none'; on({ kind: 'lost', worker, changed, changes: count(), writes: stats.writes }); await wait(700); throw new TypeError('connection reset'); }
        if (armed === 'kill') { armed = 'none'; on({ kind: 'killed', worker, changed, changes: count(), writes: stats.writes }); return new Promise(() => {}); }
        on({ kind: 'written', worker, changed, changes: count(), writes: stats.writes });
      } else on({ kind: 'read', worker, path, rows: (await response.clone().json()).rows?.length });
      await wait(260);
      return response;
    },
  });

  const stop = db.onEvent((e) => on({ kind: 'event', seq: e.seq, type: e.type, payload: e.payload }));
  db.pace = () => wait(300);
  const work = (worker) => {
    on({ kind: 'worker', worker });
    return processNextProposal({
      client: clientFor(worker),
      sleep: async (ms) => { on({ kind: 'sleep', worker, ms }); db.advance(ms); await wait(500); },
    });
  };

  try {
    if (fault === 'drift') {
      const acct = without === 'recheck' ? { input: structuredClone(input) } : db.tables.accounts.get(account);
      acct.input.business.version = 2;
      acct.input.business.facts = acct.input.business.facts.map((f) => (f.id === 'f_no_residential' ? { ...f, text: 'Sells home espresso machines.' } : f));
      on({ kind: 'drift' });
      await wait(900);
    }
    let died;
    const dead = new Promise((r) => { died = r; });
    const spy = on;
    on = (s) => { spy(s); if (s.kind === 'killed') died('dead'); };
    let result = await Promise.race([work('worker 1'), dead]);
    if (result === 'dead') {
      await wait(1100);
      on({ kind: 'waiting', ms: STALE_MS });
      const early = await processNextProposal({ client: clientFor('worker 2') });
      if (early) throw new Error('claimed before the lease ran out');
      db.advance(STALE_MS + 1);
      await wait(1300);
      result = await work('worker 2');
    }
    const ledger = structuredClone([...db.tables.ledger.values()][0]);
    const out = { result, ledger, writes: stats.writes, changes: count(), events: structuredClone(db.tables.events) };
    on({ kind: 'done', ...out });
    return out;
  } finally {
    stop();
    db.pace = async () => {};
  }
}

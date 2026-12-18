import Link from 'next/link';
import type { Decision, LedgerEntry, Proposal, Turn, TurnEvent } from '../lib/types';
import { serverGet } from '../components/api';
import { validatorRejections } from '../components/format';
import { ProposalCard } from '../components/ProposalCard';
import { SpotMascot } from '../components/SpotMascot';
import { TryButton } from '../components/TryButton';

export const dynamic = 'force-dynamic';

type Showcase = {
  accountId?: string;
  turn?: Turn;
  proposals?: Proposal[];
  decisions?: Decision[];
  ledger?: LedgerEntry[];
};

export default async function HomePage() {
  const res = await serverGet<Showcase>('/api/showcase');
  const showcase = res.ok ? res.data : null;
  const proposals = Array.isArray(showcase?.proposals) ? showcase.proposals : [];
  const ledger = Array.isArray(showcase?.ledger) ? showcase.ledger : [];
  const decisions = Array.isArray(showcase?.decisions) ? showcase.decisions : [];
  const turnId = showcase?.turn?.id;
  const eventsRes = turnId ? await serverGet<{ events?: TurnEvent[] }>(`/api/turns/${encodeURIComponent(turnId)}/events`) : null;
  const rejections = eventsRes?.ok ? validatorRejections(eventsRes.data.events ?? []) : [];

  return (
    <>
      <section className="hero">
        <SpotMascot />
        <div>
          <h1>Spot</h1>
          <p className="tagline">A dog who audits ad accounts. He shows his evidence.</p>
          <p className="muted">
            He reads the account, proposes changes with the numbers behind them, and waits. Nothing is applied until a
            person approves it. Every applied change is recorded as requested and confirmed.
          </p>
          <TryButton />
          <p className="links">
            {turnId ? <Link href={`/t/${turnId}`}>Open the showcase audit</Link> : null}
            <Link href="/evals">Eval results</Link>
            <Link href="/ledger">Ledger</Link>
          </p>
        </div>
      </section>

      <section aria-labelledby="showcase-h">
        <h2 id="showcase-h">Showcase audit</h2>
        {!res.ok ? (
          <div className="card empty">
            <p>No showcase audit is available. Spot has not been shown an account yet.</p>
            <p className="muted small">Reason: {res.error}</p>
          </div>
        ) : proposals.length === 0 ? (
          <div className="card empty">
            <p>The showcase audit exists but contains no proposals.</p>
          </div>
        ) : (
          <>
            <p className="muted">
              {proposals.length} proposal{proposals.length === 1 ? '' : 's'} on account <code>{showcase?.accountId ?? showcase?.turn?.accountId}</code>.
              Read-only preview.
            </p>
            {proposals.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                readOnly
                ledger={ledger.find((l) => l.proposalId === p.id) ?? null}
                decision={decisions.find((d) => d.proposalId === p.id) ?? null}
              />
            ))}
            {rejections.length > 0 ? (
              <div className="card" aria-labelledby="refused-h">
                <h3 id="refused-h">Refused by the validator</h3>
                <p className="muted">Spot proposed these. The validator checked them against the account and the playbook and did not let them through.</p>
                {rejections.map((r, i) => (
                  <div key={`${r.type}-${r.keyword}-${i}`}>
                    <p>
                      {r.type.replace(/_/g, ' ')}: <code>{r.keyword}</code>
                    </p>
                    <ul>
                      {r.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </section>
    </>
  );
}

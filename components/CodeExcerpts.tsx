import { SOURCE, sourceUrl, REPO_URL, type SourceKey } from '../lib/source';
import s from '../ui/styles/code-excerpts.module.css';

export type Excerpt = { key: SourceKey; title: string; hook: string; lines: string[] };

/** Lines are copied from the source, dedented. A test checks they still match the linked lines. */
export const EXCERPTS: Excerpt[] = [
  {
    key: 'guardSupport',
    title: 'No block without a fact behind it',
    hook: 'The model can propose a block. Code refuses it unless a business fact rules the search out.',
    lines: [
      'const support = exclusionSupport(input, f);',
      'const claim = claimIssue(input, f);',
      "if (support.kind === 'no_match' && !claim) {",
      '  if (!isVerified(f.queryId)) {',
      '    verificationCandidates.push({ ...f });',
      "    block('unsupported_exclusion', SUPPORT_REASON.no_match);",
      '    continue;',
      '  }',
      "} else if (support.kind !== 'supported') {",
      "  block('unsupported_exclusion', SUPPORT_REASON[support.kind]);",
      '  continue;',
    ],
  },
  {
    key: 'lease',
    title: 'A worker can die halfway through an audit',
    hook: 'Another one picks the audit up when the lease runs out, and two workers never grab the same one.',
    lines: [
      'const found = await tx.query<{ id: string }>(',
      '  `SELECT id FROM turns',
      "   WHERE status = 'queued'",
      "      OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1)",
      '   ORDER BY created_at ASC',
      '   FOR UPDATE SKIP LOCKED',
      '   LIMIT 1`,',
    ],
  },
  {
    key: 'revalidate',
    title: 'Checked again right before the write',
    hook: 'An approved block is matched against the saved audit and its idempotency key. Any mismatch marks it stale, and nothing is sent.',
    lines: [
      "if (!q) return stale('approved query is not part of the audit');",
      'const finding = audit.findings.find((f) => f.queryId === q.id);',
      "if (!finding || finding.decision !== 'exclude' || (audit.blocked ?? []).some((b) => b.queryId === q.id)) {",
      "  return stale('audit did not conclude exclude for this query');",
      '}',
      'if (claim.idempotencyKey !== `intent:${claim.turnId}:${q.id}` || row.idempotency_key !== claim.idempotencyKey) {',
      "  return stale('idempotency key does not match the approved query');",
      '}',
    ],
  },
];

export function CodeExcerpts() {
  return (
    <section className={s.root} aria-labelledby="code-h">
      <p className={s.eyebrow}>Read the code</p>
      <h2 id="code-h" className={s.h2}>Three places where code says no</h2>
      <ul className={s.grid}>
        {EXCERPTS.map((e) => {
          const ref = SOURCE[e.key];
          return (
            <li key={e.key} className={s.card}>
              <h3 className={s.title}>{e.title}</h3>
              <p className={s.hook}>{e.hook}</p>
              <pre className={s.code} tabIndex={0} aria-label={`Excerpt from ${ref.path}`}><code>{e.lines.join('\n')}</code></pre>
              <a className={s.open} href={sourceUrl(ref)} target="_blank" rel="noopener noreferrer">
                <code>{ref.path}</code>
                <span aria-hidden="true"> ↗</span>
                <span className="sr-only"> (opens GitHub)</span>
              </a>
            </li>
          );
        })}
      </ul>
      <p className={s.all}>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Browse the whole repository<span className="sr-only"> (opens GitHub)</span>
        </a>
      </p>
    </section>
  );
}

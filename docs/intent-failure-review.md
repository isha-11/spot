# Intent failure review: probe-02 and dev c029

Sources: saved traces, case labels, `lib/intent/guard.ts`, `verify.ts`. Labels are one author's judgment, and three runs only suggest attribution. ESCI: [../eval/esci/failure-review.md](../eval/esci/failure-review.md). All data is synthetic, so no real spend is involved.

## probe-02 q1 "solar installers tucson": keep, label investigate
Facts conflict: "Maricopa County only" vs "Expanded installations to Pima County in March 2026." The model silently decided the expansion replaced the restriction.
- **Stage:** first model call. The guard's checks target exclusions, claims and collateral, so none caught a wrong `keep`. The second model check only covers exclusions.
- **Verdict:** a real risk, not label noise. A dated expansion does not prove the undated "only" is obsolete. The model assumed it without asking.

## c029 q2 "angle grinder burr bit": label exclude, run 1 investigate
The first call excluded correctly in all runs, citing the power-tools fact. In run 1 the lexical check found no match, so the second model check ran. It said `unrelated_goal` but quoted the positive grinder fact, not the cited one. The guard rejected that and downgraded to `investigate`.
- **Stage:** second model check, then guard.
- **Verdict:** true error from verifier variance. The label is sound. The safeguard worked as designed: it failed safe.

## c029 q3 "burr grinder reviews": label wait, runs 0 and 2 mismatch
- **Stage:** first model call only.
- **Verdict:** mostly label ambiguity. Six days is young against a 12-day cycle, but the prompt allows `mismatch` when the page ignores a specific need. The flip between runs is instability worth documenting.

## What the advertiser sees
- q1: "keep", no question, and no sign that the service area is unresolved.
- q2 run 1: a generic templated question that hides a correct exclusion. Safe but uninformative.
- q3: advice flips between "fix the page" and "wait" on identical input.

## Recommendation
Keep all safeguards and evidence requirements unchanged, and preserve the scores as they are. Document two open items: the unresolved Maricopa/Pima conflict (the agent should ask, not assume), and the review-versus-wait instability on c029 q3.

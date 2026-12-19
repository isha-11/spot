# Intent failure review: probe-02 and dev c029

Sources: saved traces (probe-02 r0, c029 r0-r2), case labels, `lib/intent/guard.ts`, `verify.ts`. Labels are one author's judgment, and three runs per case only suggest attribution. ESCI side: [../eval/esci/failure-review.md](../eval/esci/failure-review.md) (upcoming).

## probe-02 q1 "solar installers tucson": keep, label investigate
Facts conflict: "Maricopa County only" vs "Expanded installations to Pima County in March 2026." The model settled it itself (expansion wins).
- **Stage:** first model call. The guard only checks exclusions, so it cannot catch a wrong `keep`.
- **Verdict:** mostly label ambiguity. The expansion is dated, so `keep` is defensible. The label wants a question because "only" was never retracted.

## c029 q2 "angle grinder burr bit": label exclude, run 1 investigate
The first call excluded correctly in all runs, citing the power-tools fact. In run 1 the lexical guard found no match, so the verifier ran. It said `unrelated_goal` but quoted the positive grinder fact, not the cited one. The pairing rule rejected that, and the guard downgraded to `investigate`.
- **Stage:** verifier, then guard.
- **Verdict:** true error from verifier variance. The label is sound.

## c029 q3 "burr grinder reviews": label wait, runs 0 and 2 mismatch
- **Stage:** first model call only.
- **Verdict:** mostly label ambiguity. Six days is young against a 12-day cycle, but the prompt allows `mismatch` when the page ignores a specific need. The flip between runs is itself a warning.

## What the advertiser sees
Only `exclude` can become an approved negative keyword.
- q1: "keep", no question. They keep paying for Tucson clicks (no leads in 90 days) and never learn the service area is unclear.
- q2 run 1: a generic templated question ("Does this search match what the business actually offers?"). It is safe but uninformative, and it hides a correct exclusion.
- q3: advice flips between "fix the page" and "wait" on identical input.

## Recommendation
Fix the verifier's evidence rule, since it caused the only clear true error. Accept a confirmation when its quote supports the exclusion, or ask the verifier to judge the specific fact the finding cited. Then re-run c029. Treat probe-02 q1 and c029 q3 as label questions to review, not agent bugs.

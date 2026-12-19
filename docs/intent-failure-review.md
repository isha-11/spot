# Intent failure review: probe-02 and dev c029

Sources: saved traces `eval/intent/traces/probes-c6177dc/spot-probe-02-r0.json` and `dev-c6177dc/{spot,verify,llm-raw}-c029-r*.json`, case labels, `lib/intent/guard.ts`, `verify.ts`. Labels are one author's judgment. Attribution comes from three runs and one probe run, so it is suggestive, not proof. Retrieval-side (ESCI) failures: [../eval/esci/failure-review.md](../eval/esci/failure-review.md) (upcoming).

## probe-02 q1 "solar installers tucson": keep, label investigate
Facts: "Service area is Maricopa County only" vs "Expanded installations to Pima County in March 2026." The model resolved the conflict itself (expansion wins) and cited both facts.
- **Stage:** first model call. The guard only checks exclusions, so nothing downstream could catch a wrong `keep`. The raw and final outputs are identical.
- **Ambiguity vs error:** mostly label ambiguity. The expansion is dated and later, so `keep` is a defensible reading. The label demands a question because the "only" fact was never retracted. The probe measures caution, not a clear mistake.

## c029 q2 "angle grinder burr bit": label exclude, run 1 investigate
Runs 0 and 2 excluded and the verifier confirmed. In run 1 the model's exclusion cited the "does not sell … power tools" fact. The lexical guard found no match, so the check went to the verifier. The verifier answered `unrelated_goal` but quoted the positive grinder fact, not the one the exclusion cited. The pairing rule rejected it, and the guard downgraded the finding to `investigate`.
- **Stage:** second model check, then the guard. The first call was right all three times.
- **Ambiguity vs error:** true error. The label is sound, since the fact names power tools. It is a verifier-variance error, and the safe downgrade did its job.

## c029 q3 "burr grinder reviews": label wait, runs 0 and 2 mismatch
Run 1 gave `wait`. Runs 0 and 2 said the page has no reviews, so `mismatch`.
- **Stage:** first model call only. Nothing changes the decision afterwards.
- **Ambiguity vs error:** mostly label ambiguity. Six days is young against a 12-day cycle, but the prompt allows `mismatch` for a specific need the page ignores. Both readings are defensible. The instability is a warning on its own.

## What the advertiser sees
Only exclusions need approval, and only `exclude` can become a negative keyword. So:
- q1 shows "keep" with no question. The advertiser keeps paying for Tucson clicks, with 22 clicks and no leads in 90 days, and never learns the service area is unclear.
- q2 in run 1 shows a generic, templated question ("Does this search match what the business actually offers?"). It is safe but tells them nothing and hides a correct exclusion.
- q3 flips between "fix your page" and "wait", so advice changes between identical runs.

## One recommendation
Make the verifier's evidence rule match the finding. Request evidence from the fact the finding cited, or accept any fact whose quote supports exclusion. Then re-run c029. This fixes the only clearly true error without touching prompts or labels. Leave probe-02 q1 and c029 q3 as label questions to review.

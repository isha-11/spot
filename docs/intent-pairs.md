# Intent pair misses: diagnosis and prompt change

Source: `eval/intent/results/dev-live.json` (deepseek v4.1 flash, 3 runs, dev suite), plus only the dev cases it lists. Dev cases were visible while tuning, so any dev gain is optimistic.

## What the committed run shows

Spot paired accuracy was 0.50 raw and 0.33 final; llm-raw was also 0.50 on pairs. Spot raw output equals llm-raw on the two failing context pairs.

| Source of miss | Observed | Cause |
| --- | --- | --- |
| Two context pairs, first query expected keep, predicted mismatch in all 3 runs (6 mismatch false positives) | Both prompts | The facts list the segment or product as served, and the ad and page cover it only in broader terms. The model treated "does not repeat the query wording" as a broken promise. |
| Two destination pairs, one run each, raw keep or mismatch became investigate | Guard only | The reason text contained digits or a percent sign copied from the cited ad or page. The guard rejects any digit in reason or question and downgrades. The prompt told the model not to write digits but not what to do with cited identifiers. |
| One uncertainty case, raw exclude, final investigate | Guard fixed it | The facts did not mention the segment. The model read absence as exclusion; the guard blocked it, so final is right. The prompt still invited the error. |
| One maturity case, llm-raw mismatch, spot keep | Spot already better | No change needed. |

## Change

Only `SPOT_SYSTEM` (and a spot-only schema rule block) changed. `RAW_SYSTEM`, `DEFINITIONS` and the raw schema rules are byte-identical.

- A segment the facts never mention is unknown, so investigate. Exclude needs a fact that explicitly rules the intent out. A fact listing it as served makes it relevant.
- Mismatch needs a material unresolved need or a broken promise. Missing query wording, a more general ad, or an available optimisation is not enough.
- Judge the ad and page the query links to, not others in the input.
- Do not downgrade a served query to investigate for lack of detail.
- Reasons must be specific and cite only ids relied on. Cited identifiers and measurements are referred to in words, never invented or computed.

## Limits

- Tests inspect the prompt text and the payload with a mocked model. They prove the guidance is present, the raw control is unchanged and nothing benchmark-specific leaked into the prompt. They do not prove the model behaves better. That needs a live rerun, which was not done here.
- Telling the model to avoid digits is a workaround for the guard, not the right fix. The guard rejects any digit, including a figure that sits verbatim in the cited text. Allowing tokens that appear in cited text, while still rejecting invented figures and savings claims, belongs in `lib/intent/guard.ts` and was out of scope.
- The two-query pairs are tiny; one flipped query moves pair accuracy a lot.

# Spot: Settled Decisions

> **Historical (legacy v0/v1 decisions).** Decisions on edit, pause, change types and the legacy results are superseded by the intent auditor (approve or reject only; exact ad-group negatives). See `README.md` and `docs/intent.md`.

Date: 2026-12-17
Companion to `guarded-ads-agent-prd.md` (copy of `bait/PRD.md`). Where this file conflicts with the PRD, this file wins. Everything not mentioned here carries over from the PRD unchanged.

## 1. Name, voice, framing

- Name: **Spot**. Repo and package: `spot` (rename the working directory/repo from `bait` when implementation starts).
- Tagline: **"A dog who audits ad accounts. He shows his evidence."**
- Mascot: a deadpan dog named Spot holding a receipt in his mouth.
- Voice: deadpan. No exclamation marks. No "AI-powered". Copy in README, empty state and demo video is flat.
- Tagline placement stays as in the PRD: GitHub repo description, first bold line of README, opening seconds of the demo video, app empty state before an account is connected, outreach messages. Never part of the name; stays out of the formal Flint application answers.
- Product framing: **accountable ad-account agent**. Audit is the job; the approval portal is the trust surface; the ledger is the proof. Time goes to the agent loop, validator, Applier and evals first; the portal stays thin.
- Landing page leads with the audit result (what Spot found and its evidence), not with a dashboard or the approval form.

## 2. Product shape and scope cuts

- **No chat in v1.** One-click "Audit account" is the only turn trigger. No chat composer, no "send message" UI, no mid-turn messages. The turn view's left pane shows the turn summary and proposal cards; right pane stays the live event stream.
- Approval actions remain approve / edit / reject with a note.
- v1 change types remain add negative keyword and pause keyword; budget changes and landing pages stay out of scope.
- Final eval size is 24 cases (see section 8), not 30–40.
- Fixed for the 3 days: 2 agent versions (v0, v1; v2 only if time remains), one primary model, three surfaces (showcase landing, turn + proposal cards with ledger folded into proposal detail, evals), minimal styling.
- Second-model comparison is no longer a planned feature: at most one closed-model column on the final held-out table if it costs only a few dollars (see section 5).
- Remaining PRD cut order still applies if time runs short: edit-before-approve, then multi-viewer live view. Evals and ledger are never cut.

## 3. Schedule and delivery re-baseline

- 3 days, one person, Fri–Sun (Dec 18–20, 2026).
- All event writes go through the Postgres `events` table from agent v0 onward, so leases/replay are additive on Saturday instead of a retrofitted rewrite.
- Deploy a walking skeleton Friday night. Sunday is never the first deploy.
- Durable turns, SSE and multi-viewer live view are built Saturday, not Sunday.
- Sunday is reserved for the held-out run, 2-minute video, README and write-up.

## 4. Hosting and topology

- **Railway**, single project: Postgres, Next.js web app, worker, and mock Ads API as separate services/processes from one repo.
- No GPU on the demo host. No local model required.

## 5. Models and spend

- Open-weight primary agent via a hosted inference API. Default provider: a single OpenRouter-style account covering both open-weight and judge models; lock the exact provider at build time.
- Primary model chosen by a small bake-off of 2–3 open-weight candidates on a few dev cases, then locked for iteration.
- Reasoning-quality judge comes from a **different model family** than the primary agent (closed if affordable), to avoid same-family self-flattery. Judge checked against ~15 hand labels with agreement rate reported.
- Cheaper models for iteration and bulk runs; the more expensive model only where it earns its cost (judge, optional held-out comparison column).
- Hard global spend cap and per-run cap are required regardless. Exact dollar amounts are set conservatively at build time given limited funds (the $50 figure discussed in chat was not adopted as final).

## 6. Public demo

- **No password, no login gate.** Anyone can try it.
- Landing page shows a pre-audited showcase account so a first visit sees proposals and evidence immediately, with no waiting and no tokens spent.
- "Try it" creates a fresh per-visitor sandbox account: cookie-based, seeded, resettable.
- In the sandbox a visitor can run the cheap open-weight agent, approve/edit/reject proposals, and watch faults apply with an honest requested-vs-confirmed ledger.
- Per-visitor rate limit of a few audits per hour.
- Global daily spend cap; when reached, new live audits are honestly disabled while browsing and precomputed showcase content keep working.
- Demo state auto-resets on a schedule.

## 7. Audit playbook v1 (new artifact)

Written into the repo as a versioned one-page playbook plus one config file. I draft it; user signs off before any cases are labelled. Frozen once labelling starts. The same playbook binds the agent, the validator's volume rules, and the dev and held-out labels.

- Hybrid split: the agent reasons inside the playbook using precomputed stat tools; the validator only enforces mechanically checkable rules (cited numbers match data, minimum volume, brand protection, no duplicates). It does not score judgement quality.
- Global floors in config:
  - Ignore the most recent 3 days for conversion judgements (conversion lag).
  - Negative keyword proposal: at least 14 days of data and at least 30 clicks.
  - Pause keyword proposal: at least 30 days, spend at least 2× the account's target CAC, zero conversions.
- Target CAC is read per account from the scenario fixture, not a fixed dollar constant.
- Brand terms are never negated or paused in v1 (PRD said never negated; extended to pauses in chat).
- Any term with conversion value ≥ spend is a keep and is never cut.
- Numbers are frozen once labelling starts; dev, held-out and validator all use the same playbook.

## 8. Evals

- **24 cases total.**
  - Dev: 15 cases = 2 per trap category (5 categories × 2 = 10 traps) + 5 straightforward act/wait cases.
  - Held-out: 9 cases with the same mix, authored blind by a helper if available.
- The five trap categories are the PRD ones: one-day dip on low volume; cheap keyword with low-quality leads; brand term with poor stats; recent days missing conversions due to lag; looks wasteful but high conversion value.
- Helper arrangement: helper authors ~8–10 held-out scenarios and labels working only from a one-page scenario spec, never seeing prompts, tools or dev cases.
- Pivot rule: if the helper cannot commit by Saturday morning, held-out becomes a sealed split and the write-up states the limitation. Nothing else changes.
- Repeat runs: each dev case runs 3× per agent version and feeds the consistency metric. Held-out runs exactly once per version. Both scores reported side by side.
- Claims: labels are scenario-authored expected outcomes, not ground truth. Report deterministic metrics (precision/recall, trap pass rate, evidence accuracy), judge agreement, consistency, cost and latency. The claim is limited to "the agent improved across versions, and here is where it still fails" — never "it works on real accounts".

## 9. Two-minute demo video arc

Single continuous story on one account:

- 0:00 — hook and showcase account with pre-run audit.
- 0:15 — one trap handled correctly, with its evidence (e.g. cheap keyword whose leads are low quality).
- 0:35 — approve one proposal, reject another with a note.
- 0:55 — apply with faults on: 429 retried, 401 refreshed, one partial failure; ledger shows requested vs confirmed honestly.
- 1:20 — kill the worker mid-turn, restart it, turn resumes with no duplicate tool calls or proposals, both browser windows update live.
- 1:40 — eval table moving v0 → v1, plus known failures.
- 1:55 — URL and repo.
- Kill-and-resume is the climax.

## 10. Delegated to builder (not requiring user sign-off)

- Exact inference provider and open-weight model shortlist.
- Playbook config file layout and exact scenario fixtures.
- Specific spend-cap dollar amounts.
- Build order within each day.
- Scenario seeds, labels and UI styling details.
- Flag anything that would change a settled decision above.

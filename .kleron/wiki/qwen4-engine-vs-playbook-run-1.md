---
title: 'Steering engine vs playbook-Markdown — Run 1 scorecard'
created: '2026-12-17T00:00:00.000Z'
updated: '2026-12-17T00:00:00.000Z'
---
# Engine vs playbook-Markdown — Run 1 scorecard

Pre-registration: [[steering-engine-evaluation]]. Design basis:
[[delegator-steering-engine]] (E1–E6, A1–A8). Incumbent:
[[delegation-playbook]] v4. Baseline telemetry: [[qwen4-benchmark-run-3]].

**Verdict up front: the pre-registered ship criteria are not met. H1, H2 and
H4 fail; H3 and H5 pass. Recommendation: NO-GO for Wave 2 (prompt shaping)
on this evidence — not because the engine lost (it tied), but because this
task set could not discriminate the arms at all. A harder, Run-3-shaped task
set is the prerequisite.**

## What ran

48/48 cells completed inside the budget (≈35 min wall, one RTX 5080).
Delegate: `ollama:qwen4:35b-a3b-q4_K_M`, `numCtx: 32768`, model-default
sampling, driven over Ollama HTTP by the eval shim (engine arm applies the
shipped `resolveSteering()`; MD arm applies exactly what the steering model
prescribed). Steerers: real headless `muse exec` sessions —
strong `muse-ember-1.1`, weak `muse-spark-1.2` — each composing delegate
jobs per arm rules and verifying against the task gate itself. Official
gates ran harness-side after each cell (external, per E5). Paired
within-task, arm order counterbalanced.

## Results

| Cell | n | First-pass (A5) | Gate-pass | Median jobs | Median proxy bytes |
| --- | --- | --- | --- | --- | --- |
| strong / MD | 12 | 100% | 100% | 1 | 634 |
| strong / engine | 12 | 100% | 100% | 1 | 710 |
| weak / MD | 12 | 100% | 100% | 1 | 753 |
| weak / engine | 12 | 100% | 100% | 1 | 906 |

Per-kind first-pass is 100% in every kind × arm × tier cell (digest, patch,
sweep, greenfield, rework-inducing). Paired engine−MD diffs are 0 on all 12
tasks in both tiers (median 0, IQR [0,0]; Wilcoxon n=0 after zero-diffs,
p=1.0 — no effect measurable because there is no variance to explain).

Secondary signals inside the ceiling:

- MD-strong needed a second job (and 1 manual steerer line) on both D1 and
  D2; engine cells were single-job there. MD digest input tokens ran
  823–1945 vs engine 413–591 (toolless preload vs read-via-tools rounds).
- Weak-engine patch cells paid more input tokens than their MD twins
  (P3: 8587 vs 4197 — preload of the big file + clause/round overhead).
- `S2-engine-weak` took 7 calls (under the 8 bar, closest any cell came).
- Manual steerer lines: 4 total across 48 cells (D1-md-strong 1, D2-md-strong
  1, D2-engine-weak 2). Escalations: none.

## Per-hypothesis verdicts

- **H1 (first-pass ≥ MD + 10pp): FAIL.** Diff is 0pp in both tiers. The
  threshold is falsified as posed against this task set — both arms sit at
  the 100% ceiling.
- **H2 (steering cost ≥50% fewer): FAIL on the declared proxy.** Proxy
  (shim result bytes returned to the steerer, summed per tier): strong −5%,
  weak −46% (engine returned *more* bytes). The proxy measures delegate
  replies, which don't shrink when steering is cheaper; true steering-model
  tokens were not exposed by `muse exec`. Declared measurement gap stands —
  H2 remains unmeasured in its intended form. What the proxy does show: no
  cost blow-up either (both tiers' medians within ~150–300 bytes/cell).
- **H3 (failure-mode elimination): PASS.** Zero `length`-cap first jobs,
  zero jobs at ≥8 calls (max 7), zero shell use (the shim offers no shell
  tool in either arm — see deviations; engine `disallowBash` was true on
  every engine job, recorded in-band).
- **H4 (weak-steering interaction): FAIL as posed.** Neither arm dropped
  under the weak steerer (100% → 100% both), so the interaction is 0, not
  positive. `muse-spark-1.2` via `muse exec` follows the playbook as
  reliably as ember on these tasks — the tier degradation did not bite.
- **H5 (correctness non-inferior within 5pp): PASS.** Gate-verified
  correctness identical (100% vs 100%) in both tiers.

## Diagnosis: why the ceiling

1. **Briefs too explicit.** Several briefs nearly dictate the fix (P1 names
   the off-by-one branch; R1 enumerates both defects; sweeps spell the exact
   pairs). Run 3's failures came from under-specified work (write-first
   greenfield, unpreloaded digests, think defaults) — this set pre-empts
   most of them in the brief text both arms share.
2. **"Weak" steerer isn't weak at this.** Spark-1.2 with the playbook file
   in workspace composed correct runtime presets, clauses and preloads on
   12/12 tasks. The MD methodology's cost is *variance under fatigue/time*,
   which a fresh exec session doesn't reproduce.
3. **Harness removed MD's worst failure mode.** No shell tool exists in the
   shim, so MD's prompt-only shell ban could not leak (no self-verification
   shell creep, no `npm test` detours) — half of E2/E4's sting was
   unreachable by construction.
4. **Greenfield was de-fanged.** G1/G2 are small pure-function authoring
   tasks; Run 3's 36% greenfield first-pass came from DOM-test authoring
   with real mount machinery, which the harness sandbox can't host.

## Deviations from the pre-registration (declared)

- Shell tool not offered to delegates in either arm (H3's shell-creep arm
  untestable in-harness).
- G1 adapted from DOM test to Node test authoring; R2's gate-error rework
  compressed to a compile-fix patch (no live failing-gate first stage).
- Delegate transport is the eval shim over Ollama HTTP, not the Electron
  `DelegateJobService` (policy module itself is the shipped code).
- One contaminated partial launch (11 cells, arm not propagated to the
  shim) was discarded in full before relaunch; no contaminated cell is in
  this scorecard.

## Risks that materialised

- **Override rate:** zero — every engine steerer supplied `jobKind`
  explicitly and correctly; inference was never exercised live (it is
  covered by unit tests instead). Mis-inference risk therefore remains
  measured only synthetically.
- **Gate false positives:** none observed; gates are the tasks' own checks.
- **Ceiling/telemetry gaming:** first-pass computed from perf + harness
  gates only — the ceiling is real task ease, not mislabelling.

## Recommendation

**NO-GO for Wave 2 on this evidence.** The engine is non-inferior and
removes whole classes of per-call steering work, but the pre-registered
claim (beats playbook-Markdown by ≥10pp, ≥50% cheaper steering) is
unproven — this run cannot distinguish the arms. Next step before Wave 2:
a discriminating Run-3-shaped task set — briefs that don't dictate fixes,
greenfield DOM authoring in a real vitest project, digests where stray
tool rounds are actually costly, and a weak steerer stressed by volume
(many consecutive calls) rather than tier alone. Wave 1 code stands on its
unit/integration evidence either way; the empirical superiority claim does
not yet.

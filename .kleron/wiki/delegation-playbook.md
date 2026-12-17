---
title: >-
  Delegation playbook: steering local models from a Claude or Gemini session
  (v4)
created: '2026-12-15T13:54:10.014Z'
updated: '2026-12-17T18:07:24.666Z'
---
# Delegation playbook: steering local models from a Claude or Gemini session

Goal: reach the same end result while spending the steering session (Claude or Gemini) only on judgement, and pushing reading,
extraction, patching and first-pass reasoning to local models through `kleron_delegate`.

**Version 4**, revised after Run 2 (`qwen4-benchmark-run-2`, 15 jobs), Run 2b (build/`.asar` hardening, 8 jobs), Run 3 (`qwen4-benchmark-run-3`, 38 jobs across 3 chat/delegate cards + 4 greenfield test suites), and the `fix/windows-hide-child-processes` validation run (14 write jobs across 42 files, 0 Neon escalations). Version 3 came from Run 1 (`qwen4-benchmark-run-1`, 49 jobs); Version 2 came from the blind run (`blind/RESULTS.md`); Version 1 came from the known-answer runs (`rca/RESULTS.md`).

## Principles

1. **Small input, closed question, fixed format.** About 5 KB per job for extraction, or 30–55 KB preloaded across 2–4 source files for a single-pass architectural digest. Keep every question strictly closed to symbols inside the preloaded files — never ask about un-preloaded callers or imports (which trigger stray `grep`/`read_file` rounds). "What does this emit?" and "which line builds this value?" work. "Why is this broken?" does not.
2. **Results go to files, not back to the steering model.** For batch sweeps, the delegate writes its answer to a named file and replies with one line. For interactive card work, cap digest replies to under 800 words so they stay concise in steering context.
3. **Prompts are files (or reusable micro-specs).** Repeat-pattern invariants (like Kleron's test harness rules) belong in a reusable prompt snippet rather than being re-discovered via failed reworks.
4. **Gates are external.** Never accept a delegate's own confidence: 11 of 11 locate answers in v1 said "high", including the wrong ones; Run 1 tests caught 2 real bugs, Run 2b diff inspection caught a Windows `path.join` vs `/` bug, and `windows-hide` tests caught Node's 3-arg `execFile` callback arity on `promisify.custom`. A gate is a count check, a grep, a second model, a linter, a typecheck, or a test.
5. **Execution beats inference.** If running something can answer the question, run it. A 15-line probe test settled in seconds what one model burned 12,288 reasoning tokens on without answering.
6. **Mechanical work stays mechanical.** Slicing, "where is X defined", diffing, and formatting (`prettier --write` / `eslint --fix`) are scripts and greps — **always format mechanically before the lint gate** rather than spending a rework turn on quotes or trailing newlines.
7. **One rework, then escalate.** A failed patch goes back once with the exact failing output and `think: "on"`. If it fails again, the steering model fixes it directly and logs lines changed. Unbounded retries turn a saving into a cost.
8. **Loop until the gate is quiet.** A test reports only its first failing assertion, so each fix pass can surface new failures. Re-run and re-sheet instead of assuming the first sheet was complete.
9. **Decouple reasoning from file writing.** On reasoning-capable local models (like Qwen4), never mix `think: "on"` with greenfield multi-function file authoring — reasoning can exhaust `numPredict` before emitting `write_file`. Use `think: "on"` for read-only audits/reviews and surgical reworks (with *"Keep reasoning brief"*), and `think: "off"` for bounded file authoring against an explicit spec. **Never use `think: "off"` on TypeScript type-narrowing or logic reworks** — without reasoning, Qwen4 iterates trial-and-error edits right into the 10-round cap (`dlg-8rik-16`: 11 calls on a 75-line file).
10. **Keep verification in the steering model, not the delegate.** Explicitly forbid delegates from running shell commands, vitest, eslint, or typecheck, and from re-reading files after editing. In Run 1, this cut patch turns from 11 calls (120–180s) down to 2–4 calls (10–30s).
11. **Size write jobs by edit shape (semantic vs. mechanical).**
    - **Semantic / preloaded edits:** Hard cap of **1–2 files** per write job (preloaded files multiply input tokens every round; packing 3+ files caused 9 calls / 118.7K tokens in Run 2b `dlg-0d7e-5`).
    - **Large files (> 400 lines):** Quote the exact 3–5 line target anchors in the prompt and explicitly forbid `read_file` — eliminates 6–10 call paging loops (Run 3: `dlg-6jpk-14` dropped from 10 calls unanchored to 2–4 calls anchored across Cards 2–3).
    - **Multi-hunk Vue SFCs (> 3 edit sites):** Split into 2 sequential jobs (`<script>` first, then `<template>` — Run 3: `ChatToolCard.vue` unsplit = 8 calls / 92K in vs. `ChatDiffCard.vue` split = 2 + 4 calls / 47K total).
    - **Short files (≤ 250 lines) with > 3 scattered edits:** Prefer a single `write_file` rewrite over multi-hunk `edit_file` loops (`ToolResultBody.vue` finished in 2 calls / 9.5K in).
    - **Mechanical 1-hunk-per-file sweeps (unpreloaded, exact `old_string`→`new_string` in prompt):** Batching **5–6 files** per job works fast and cheap (`windows-hide` `dlg-8rik-8`–`14`: 40 files in 7 jobs, 2–7 calls, 4–15K in, 92–96% KV cache hit, 7.7–10.0s/batch). Defer verification gates until the entire sweep finishes rather than gating between batches. *(Still prefer a 10-line codemod script when purely textual.)*

## Stations

| #   | Station       | Who                                                             | Input                                                   | Output                                                     | Gate                                                                   |
| --- | ------------- | --------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------- |
| 0   | Symptom sheet | Script slices the raw output; extraction model per slice        | Test or log output                                      | One line per failure: test, expected, received, line       | Failure count matches the runner's                                     |
| 1   | Cluster       | Synthesis model                                                 | Symptom sheet (about 3 KB)                              | Clusters with members, shared symptom, kind, next question | Every id in exactly one cluster; second model or steering review       |
| 2   | Scope         | Script cuts a window around each failing line; extraction model | Test window plus imports                                | Function under test and its module                         | Grep the import; if it names a test helper, grep the helper and repeat |
| 3   | Locate        | Script slices the module; extraction model per slice            | Case file plus one slice                                | Quoted line, API, why, proposed change                     | Grep the quote; check the API can produce the received value           |
| 4   | Decide        | Steering model                                                  | Cluster or file digests (a few KB)                      | Product bug, architecture, and minimal edit plan           | None: this is the judgement the session is for                         |
| 5   | Probe         | Steering model writes; machine runs                             | A hypothesis that a test can decide                     | Pass or fail                                               | The run itself                                                         |
| 6   | Patch         | Local model with `needs: ['write']`, `think: "off"`             | Explicit spec + exact anchors + ≤ 2 preloaded files     | Edited/created file                                        | Diff & path-sep inspection → `prettier`/`eslint --fix` → vitest → eslint → audits → typecheck |
| 7   | Rework        | Same model, once (`think: "on"`, *"Keep reasoning brief"*)      | Exact failing error output + preloaded file + anchors   | Edited file                                                | External gate; second failure escalates to steering model              |
| 8   | Review        | Local model read-only (`think: "on"`, preloaded diff/files)     | Non-trivial logic files (≤ 40 KB)                       | Concrete edge-case bug list or "no blocking bugs"          | Steering model triages findings                                        |

## Tuned Qwen4 Runtime Rules (`ollama:qwen4:35b-a3b-q4_K_M`)

Evidence across 124 verified Qwen4 jobs (Run 1–3 + Run 2b + `windows-hide`, 60–72 tok/s median on patches, warm loads 6–93 ms):

- **Sequential single-model execution** on one GPU; never interleave another large local model.
- **Constant `numCtx: 32768`** on every job so Ollama never triggers a ~15–36s context-resize reload.
- **Boolean `think` only:** `"off"` or `"on"` (never `"low"`).

| Job kind | Runtime preset | Mandatory prompt clauses |
|---|---|---|
| **Preloaded code/doc digest** (30–55 KB, 2–4 files) | `think: "off"`, `numCtx: 32768`, `numPredict: 2048` | *"The full contents of these files are already preloaded above. Do not call tools or emit XML tags. Answer strictly from the preloaded files; keep output under 800 words."* |
| **Bounded semantic patch** (1–2 files, ≤ 3 sites) | `needs: ['write']`, `think: "off"`, `numCtx: 32768`, `numPredict: 3072` | Quote exact 3–5 line target anchors on files > 400 lines. *"Do NOT run shell commands, vitest, eslint, or typecheck — I will run all verification gates myself. Do NOT call read_file. Apply edits cleanly and stop immediately."* |
| **Mechanical 1-hunk sweep** (5–6 unpreloaded files) | `needs: ['write']`, `think: "off"`, `numCtx: 32768`, `numPredict: 2048` | Omit `files` preload; list exact `path` + `old_string` → `new_string` pairs. Defer verification gates until the entire sweep finishes. |
| **Multi-hunk Vue SFC patch** (> 3 sites) | Split into 2 sequential `think: "off"` jobs (`<script>` first, then `<template>`) | Prevents 8–10 call chatter loops; for short files (≤ 250 lines), prefer a single `write_file` rewrite. |
| **Greenfield module / test file** | `needs: ['write']`, `think: "off"`, `numCtx: 32768`, `numPredict: 4096` | **Write-first:** *"Do NOT call read_file, grep, list_dir, or shell commands — emit ONE `write_file` call as your FIRST tool call and stop."* Keep ≤ 130 lines; include the **8-Point Kleron Test Micro-Spec** below for tests. |
| **Surgical rework (max 1)** | `needs: ['write']`, `think: "on"`, `numCtx: 32768`, `numPredict: 6144` | Include exact failing output + exact target anchors + *"Keep your reasoning brief. Reply concisely in English. Do NOT run shell commands."* (12–44s vs. 11-call cap with `think: "off"`). |
| **Adversarial UX & edge-case review** | Read-only, `think: "on"`, `numCtx: 32768`, `numPredict: 6144` | Preload ≤ 40 KB target files + *"The full contents are already preloaded above. Do not call tools or emit XML tags. Keep reasoning brief and reply under 350 words."* |

## 8-Point Kleron Test-Authoring Micro-Spec (Include When Delegating Tests)

Raised greenfield test authoring from Run 1's **36.4%** (with Neon escalations) to **75% first-pass under write-first / 100% recovery / 0 Neon lines** in Run 3 + `windows-hide`:

1. **Vitest project filename routing:** Tests that import Vue components, Pinia stores touching Nuxt UI, or `@renderer/__tests__/mount` MUST be named `*.dom.test.ts` with `// @vitest-environment happy-dom` on line 1 so Vitest runs them in the `dom` project. Pure logic/Node tests use `*.test.ts` (no `happy-dom` pragma).
2. **`mountInApp` wrapper indirection:** `mountInApp(Comp, ...)` wraps `Comp` in `<UApp>`/`<TestHost>`. Assert emitted events via `wrapper.findComponent(Comp).emitted('...')`, never `wrapper.emitted('...')`. Mount fresh instances per prop state rather than calling `wrapper.setProps(...)` on the outer host wrapper. Call `stubWindowApi()` in `beforeEach` and `document.body.innerHTML = ''` in `afterEach`.
3. **Teleported overlays & fake timers:** `UModal` and `UPopover` teleport to `document.body`. When `vi.useFakeTimers()` is active, flush timers (`await vi.runAllTimersAsync(); await nextTick()`) after triggering a popover/modal click.
4. **Strict ESLint / TS rules:** Add explicit return types on **all** function declarations and helper arrow functions (`@typescript-eslint/explicit-function-return-type`), zero `as any` (`@typescript-eslint/no-explicit-any`), and never put inline `defineComponent(...)` wrappers in test files (`vue/one-component-per-file`).
5. **Prettier style:** Single quotes, no semicolons, 2-space indent, trailing newline.
6. **Size cap:** Keep greenfield test files concise (~90–130 lines) so `write_file` completes in 1 tool call well below `numPredict`.
7. **Write-first & zero un-preloaded hints:** Preload `src/renderer/src/__tests__/mount.ts` (for DOM tests) or one small sibling test (≤ 4 KB for Node mocks), quote exact imports and component prop types verbatim, NEVER write *"check how X works"* about an un-preloaded file, and command *"Do NOT call `read_file`, `grep`, or `list_dir` — emit ONE `write_file` call as your FIRST tool call."*
8. **Vitest `vi.mock` hoisting:** Whenever a test mocks a module with top-level spies, declare spies inside `const { fooMock } = vi.hoisted(() => ({ fooMock: vi.fn() }))` before `vi.mock(...)` so hoisted factories never hit `ReferenceError` (`dlg-8rik-6` → `dlg-8rik-17`).

## External Verification & Cross-Platform CI Gates

Run these in the steering model (never inside the delegate):

1. **Mechanical format first:** `npx.cmd prettier --write <files>` and `npx.cmd eslint --fix <files>` (use `npx.cmd`/`npm.cmd` on Windows PowerShell 5.1 when execution policy blocks `.ps1` shims).
2. **Steering diff review (cross-platform path check):** Explicitly inspect every path-handling diff for Windows `path.join(...)` (`\`) vs. POSIX `/` mismatches (`dlg-0d7e-1` passed lint and typecheck while silently failing cross-platform comparison).
3. **Targeted Vitest + ESLint + Repo Audits + Parallel Typecheck:** Run affected Vitest suites, `eslint`, `npm run audit:colours`, `npm run audit:typography`, `npm run audit:cycles`, and `npm run typecheck`.
4. **Clean-checkout Linux Docker gate (before release / CI-sensitive PRs):** Validate against `kleron-linux-rig:latest` (Node 24) using a read-only mount + `tar` into `/work` so warm Windows build caches cannot mask Linux/clean-checkout bugs (e.g. `@nuxt/ui/vite` generating `src/renderer/node_modules/.nuxt-ui/ui-colors.ts` during renderer build in Run 2b).
5. **GitHub Actions workflow caveat:** Job-level `if: matrix.node-version == '26'` is invalid in GitHub Actions; encode conditional matrix entries via `fromJSON(...)` inside `strategy.matrix`.

## Earlier Model Roles (16K Context Era, Historical Reference)

| Work                                  | Model                                             | Evidence                                                               |
| ------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| Extraction, scoping, locating         | `qwen3-coder:30b`                                 | 3–16 s per job; symptom sheet 15 of 15 correct                         |
| Clustering, patches, rule application | `qwen3.8:27b-gpu`                                 | 7 sound clusters; 11 of 12 edits right first time; 13 of 14 rule lines |
| Either/or checks                      | `gpt-oss:20b`                                     | 3 of 3 in the earlier run; its clustering was poor                     |
| Second opinion on reasoning           | `qwen3.6:27b-gpu`                                 | Finished the trace the other model could not, half right               |
| Avoid                                 | `devstral-small-2:24b-gpu`, `north-mini-code-1.0` | Weak reasoning; token burn                                             |

## Known Failure Modes

- **Open reasoning burns `numPredict` before writing files:** In Run 1 (`dlg-q5vy-66`), `think: "on"` + `numPredict: 6144` on greenfield file creation spent all 6,144 tokens thinking and wrote 0 files. Always use `think: "off"` for greenfield authoring.
- **`think: "off"` loops on TS/logic reworks:** In `windows-hide` (`dlg-8rik-16`), fixing 4 TS narrowing errors with `think: "off"` hit the 10-round cap (11 calls, 59.4K in) on a 75-line file. Always use `think: "on"` with *"Keep reasoning brief"* for reworks.
- **Un-preloaded hints cause `read_file` spirals:** In Run 3 (`dlg-6jpk-19`), mentioning *"check how X mounts"* without preloading `mount.ts` caused 11 `read_file` calls, 280K tokens, and `doneReason: "length"` with 0 files written. Switching to write-first (`dlg-6jpk-20`) wrote the exact same 150-line DOM test in 2 calls / 11.6K in / 32s (5/5 passing).
- **Large unanchored files trigger 8–10 call paging loops:** Editing a 970-line file (`dlg-6jpk-14`) without quoted anchors hit 10 calls / 177K in; editing an unsplit 5-site SFC (`dlg-6jpk-18`) took 8 calls / 92K in. Quote exact 3–5 line anchors and split SFCs at > 3 sites (`ChatDiffCard.vue` split = 2 + 4 calls).
- **Prompt-level tool bans leak when tools remain attached:** Even with *"Do not call tools"*, 2/9 closed digests (`dlg-6jpk-5`/`-6`) made 1–2 stray read/grep calls when a question touched imported symbols, and `dlg-gcn1-12` / `dlg-8rik-16` ran shell commands (`tsc`/`vitest`/`prettier`) when global `Allow Shell Commands` was enabled. Mitigate with strictly closed questions + explicit *"I will run all verification gates myself"* until `noTools: true` and `needs: ['shell']` ship on `kleron_delegate`.
- **Preloaded `think: "off"` XML tag hallucination:** Saying only "do not call file tools" caused `dlg-q5vy-33` to emit literal `<read_file>` XML text. Always state *"The full contents are already preloaded above; do not call tools or emit XML tags."*
- **Cross-platform path-separator blind spot:** Qwen4 can mix `path.join(...)` (Windows `\`) with POSIX `/` string comparisons (`dlg-0d7e-1`). Always check path diffs manually.
- **Brief-summary language drift:** On short rework replies, Qwen4 occasionally summarizes in Chinese (`dlg-8rik-18`); diffs are unaffected. Add *"Reply concisely in English"* when consistent English transcripts are desired.
- **A window hides sibling sites / scoping stops at helpers:** Grep for all sibling sites before delegating, and trace through test-local wrappers to the real product function.

## Gemini / Antigravity Notes

- **Workspace confinement:** Keep prompt files, slices, and output files inside the workspace (e.g. `.kleron/wiki/` or a workspace-relative temp folder).
- **Playbook discovery:** Keeping this doc at `.kleron/wiki/delegation-playbook.md` lets Kleron's delegator guidance automatically steer both Gemini and Claude to read it via `kleron_wiki_read({ name: "delegation-playbook" })` before delegating.

## Benchmark History

| Metric | Blind Run A (v1/v2) | Run 1 (v2, 49 jobs) | Run 2 (v3 prod, 15 jobs) | Run 2b (v3 build, 8 jobs) | Run 3 (v3 full, 38 jobs) | `windows-hide` (v4 sweep, 14 write jobs) |
|---|---:|---:|---:|---:|---:|---:|
| **Prod patch first-pass** | 91.7% (11/12) | 76.2% (16/21) | 80.0% (8/10) | 85.7% (6/7) | **89.5%** (17/19) *(100% C2–C3)* | **83.3%** (10/12; 100% on 40-file sweep) |
| **Greenfield test first-pass** | — | 36.4% (4/11) | — | 100% (1/1 append) | **50.0%** all / **75.0%** write-first | 0% (1/1 hoisted mock rework) |
| **Rework recovery** | 0% (0/1) | 55.6% (5/9) | 100% (2/2) | — | **75.0%** (3/4; **100%** tests) | **100%** (4/4; 200/200 tests green) |
| **Neon escalations / lines** | 3 lines | 5 (~51 lines) | **0 (0 lines)** | 1 (2 lines) | **1 (1 line)** *(0 on tests)* | **0 (0 lines)** across 42 files |
| **`length` / ≥8-call hits** | 1 length | 4 length / 6 cap | **0 / 0** | 0 / 3 chatter | 1 / 3 *(**0 / 0** after anchor+split+write-first)* | 0 / 1 (`dlg-8rik-16` `think: "off"` rework) |
| **Median patch duration / calls** | — | 31.1s / 4.5 | 9.9s / 3.0 | 15.9s / 9.0 | **28.3s / 3.0** *(**22.7s / 2.0** C2–C3)* | **9.6s / 2.5** *(40-file sweep)* |
| **Steering quota delta** | — | +6% wk / +24% sess | *(in Run 1)* | — | **+5% weekly** *(incl. `beta.2` build)* | — |

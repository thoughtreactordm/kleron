---
taskId: 01M61A9Z6ERCXGMYHX9R9PP4N4
title: >-
  Host checks with a baseline: mandate checks, a baseline per episode, pass on
  no new failures
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.4
workstream: WS31
workstreamId: WS31-41
dependsOn:
  - 01M61A949APWKCSX78V0F48BK4
effort: high
order: 40
created: '2026-10-28T13:13:33.132Z'
updated: '2026-10-28T16:20:51.733Z'
---
**Goal:** The host verifies each chain step itself, at no token cost, and isn't fooled by failures that already existed. Spec: [[spec-familiar-chains]] CH6, §4.4.

### Scope
- **The mandate `checks` field:**
  - It is edited in `FamiliarMandateForm.vue`, in the Limits step or a new Checks step: an ordered list of commands with add, remove and reorder.
  - New project mandates are prefilled from the project's `package.json` scripts when `lint` and `typecheck` exist (`npm run lint`, `npm run typecheck`). Otherwise the list is empty.
  - Assigning a workstream to a mandate with no checks requires an explicit "Run without checks" confirmation.
  - Changing checks resets the mandate to draft (`needsReapproval` in `mandates.ts`).
  - Validated in `mandates.ts`.
- **`chainChecks.ts`** (main, testable without Electron):
  - Run each command in the Familiar worktree, through the platform layer's login-shell environment (WS22), with a timeout of `familiar.chain.checkTimeoutMinutes` (default 15).
  - Record `{ command, exitCode, failures }`.
  - **Failure normalization:** extract `path:line(:col)` plus message lines (eslint, tsc and vue-tsc formats first), make paths relative to the worktree root, and drop ANSI codes. Lines that don't match fall back to a line hash.
  - **Baseline:** the checks run on the episode's base sha at the start of the episode, and the result is stored on the `Chain`.
  - **Compare:** a step passes when every command exits 0 or adds no failure missing from the baseline. Keep the new failures, clipped to about 8 KB per command, for the retry.
- **`node_modules` in the worktree:** confirm how the Familiar worktree resolves dependencies today. If it doesn't, symlink the main checkout's `node_modules` (and any nested ones the scripts need) before the first check. Document the result in the spec.
- **Policy and audit:** checks are `run-checks`, so auto. Each run is written to the audit log with the command, exit code, duration and number of new failures.
- **Setting:** `familiar.chain.checkTimeoutMinutes`, `tier: 'ungated' // sub-setting of familiar.enabled`, wired into `SettingsFamiliar.vue`.

### Verify
- Unit tests:
  - normalization of eslint and tsc output
  - the baseline comparison: an existing failure passes, a new failure fails, a moved line number of the same error is still treated as existing (match on path plus message)
  - timeout handling
- A real run on kleron's worktree: the baseline captures the known worktree typecheck noise, and a clean step passes.
- `npm run lint && npm run typecheck`. GUI check of the form in your dev instance.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.

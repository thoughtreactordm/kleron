---
taskId: 01M5T1CBQDHVB2P31ZD71T3R23
title: 'RunEngine: manual-goal runs, kleron_familiar_request/remember, recovery'
status: in-progress
priority: high
labels:
  - familiar
  - architecture
workstream: WS31
workstreamId: WS31-10
dependsOn:
  - 01M5T1AJE9KYH7TFBN8ERD89GJ
  - 01M5T1B0EWN5312YS46ZGTWF1J
  - 01M5T1BBW99CJYJ547XQG0TFP3
  - 01M5T1BMR6VQ56WPW38HA81K4D
  - 01M5T1BYAB9Y4Q9JN5TCFDMR09
effort: high
order: 3
created: '2026-10-25T17:22:53.291Z'
updated: '2026-10-26T00:43:25.027Z'
---
**Goal:** Run one Familiar goal end to end in P1, where the only trigger is a card assigned to Familiar under an active project mandate. Spec: [[spec-familiar]] §5.6, §8, D15, D16, D19, D20, §13 Q1, §14.4 (claims).

### Scope
- **Accept a trigger** (§5.6 step 1). Accept only the `goal` trigger, from a card assigned to Familiar, plus `resume`. Check each of these, and otherwise queue the run:
  - The mandate is active.
  - The allowance has room: $1/day of paid HTTP, 2 concurrent runs Familiar-wide, 10 minutes per run with one safe retry, and the quota reserve (Q1, Krew D25–D29).
  - The project's writer lease is free (D15).
  - **Claim check:** `isClaimedByOther(root)` (`ProjectClaimRegistry.ts:194`). If another instance holds the project, park the run with one inbox notice. Never call `claimProject`.
- **Assemble the prompt:**
  - Familiar's role and the mandate brief.
  - The card, fenced and labelled as untrusted data (D19, no Jev screen).
  - The mandate's tiers in plain words.
  - Kiro's deny rule (from the gate-wiring card).
  - It ends on an explicit ask ([[opus-55-continues-unfinished-user-turn]]).
- **Worktree:** one long-lived Familiar worktree per project, through `TaskWorktreeService`, with a fresh branch per card. Never the main checkout, and never your worktree.
- **Dispatch steps** through `ExecutorRegistry`:
  - `local-agent` with `projectRoot`, `cwd` set to the worktree, and the PolicyGate permission handler.
  - `delegate` for read-and-digest steps.
  - The session's Kleron MCP endpoint is bound to the project and uses the `familiar` tool profile.
- **New Kleron tools** (exposed only to Familiar sessions):
  - `kleron_familiar_request`: asks for an outward action with an exact payload (for git: the branch or PR number and the remote). It returns an approval id immediately (D14).
  - `kleron_familiar_remember`: writes a note for this mandate.
- **Events:** compact `run_events` from the existing `onBroadcast` tap, filtered to the run's conversation id and capped per run, using the `TurnJournal` skip list.
- **End states:** `done`, `waiting-approval`, `parked`, `failed` or `interrupted`. Write a recovery record and the cost (`ledger`).
- **Restart** (§8, D20):
  - Runs still marked `running` become `interrupted`.
  - The host inspects the worktree and git state, writes a recovery record, and files an inbox item with Resume, Discard and Open.
  - Never auto-resume a run that was interrupted mid-write.
- **After a granted merge or a discard,** call `handleWorktreeMerged` or `handleWorktreeDiscarded` with the bound `projectPath`.

### Out of scope
- Schedules, watchers and the brief (P2+).
- The approval inbox UI.

### Verify
- Integration test with a fake executor: a card assigned to Familiar produces a run that goes `queued` → `running` → `done`, and its writes land in the bound project while another project is open.
- Allowance and lease: a third run queues, and a second run on the same project waits for the lease.
- A claim held by another live PID parks the run.
- Restart with a `running` row produces `interrupted`, a recovery record and an inbox item.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.

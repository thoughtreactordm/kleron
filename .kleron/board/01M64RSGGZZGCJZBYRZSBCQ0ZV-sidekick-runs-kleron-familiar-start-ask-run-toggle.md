---
taskId: 01M64RSGGZZGCJZBYRZSBCQ0ZV
title: >-
  Sidekick runs: kleron_familiar_start, Ask / Run toggle, delegate verification
  and routing floors
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - delegate
  - p2.7
workstream: WS31
workstreamId: WS31-59
dependsOn:
  - 01M64RQJQNSJY8HNSZTD37X760
  - 01M64RRNHX2KJ0RPNVGAK41PFF
  - 01M64Q6KZH3QH8GK5M6BRJ78T6
effort: high
order: 23
created: '2026-10-29T21:24:25.756Z'
updated: '2026-10-30T00:20:22.935Z'
---
Spec: [[spec-familiar-sidekick]] SK1, SK8, §4.5. Open questions 3 (requests with no project in scope: default to the active repo) and 5 (a separate supervisor agent on project access) should be settled during this card.

## Why
A Tell can steer and control existing runs, but it can't start work. A sidekick needs to be able to start one-off runs that do things.

## Change
- **`kleron_familiar_start({ title, brief, directiveId, worktree?: boolean })`**, a supervisor tool. It creates a `goal` run with `goalRef: null`, linked to the request (`request_id`), and the run gets its own living card nested under the request.
  - Code work runs in a worktree, as goal runs do now.
  - PM-only work (wiki, kanban, artifacts) runs without a worktree, through `toolRoot`/`kanbanFor(ctx)`.
  - Starting a run is local, so its policy tier defaults to `auto-report`. A directive's tiers can raise it to `ask`.
- **Ask / Run toggle** on the Tell bar. Ask means the supervisor turn does the work itself. Run means it must start a run. Without the toggle, the supervisor decides.
- **Delegates.** They're already reachable (`gateDelegator`). Add a supervisor and run prompt steer: hand delegates read, research and drafting work serially (no parallel writers), check each result before reporting it, and re-run with a higher `minTier` if a result looks wrong. A delegate reporting success is never auto-escalated.
- **Routing floors.** A directive's `routingProfile` applies to its runs' delegate calls (extends WS31-27's pinning), so a Research directive can set a `standard` floor.
- **No project in scope.** Run against the active repo (open question 3).

## Acceptance
- "Research X and write a plan doc" (Ask) delegates, verifies, writes a wiki doc and attaches it.
- "Fix Y" (Run) starts a worktree goal run nested under the request.
- A directive with a `standard` floor never routes delegates to local models.
- Lint, typecheck and tests pass.

Depends on the WS23 card making delegates read-only by default.

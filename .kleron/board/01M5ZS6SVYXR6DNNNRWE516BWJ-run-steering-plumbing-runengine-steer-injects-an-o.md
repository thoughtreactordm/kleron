---
taskId: 01M5ZS6SVYXR6DNNNRWE516BWJ
title: >-
  Run steering plumbing: RunEngine.steer injects an owner instruction into a
  live, queued or stopped run
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - security
  - p2.5
workstream: WS31
workstreamId: WS31-34
dependsOn:
  - 01M5ZS5QXYDNMVTZ45FYYRR1FC
  - 01M5ZS5CVMFMSD2TYDGSYD2CAF
effort: high
order: 179
created: '2026-10-27T22:55:29.148Z'
updated: '2026-10-29T00:18:08.625Z'
---
**Goal:** Main-process support for redirecting a run in flight. Tell Familiar… builds on it. Spec: [[spec-familiar-summary]] S10, S12, §4.5.

### Scope
- **`RunEngine.steer(runId, text, { interrupt?, cardId? })`:**
  - **Running:**
    - Call the executor session's `sendUser` on the run's conversation, which is queued to the next turn on Claude's stream-json session.
    - With `interrupt`, call `interrupt()` first.
    - Expose this through `LocalAgentExecutor` (e.g. `steer(handle, text, { interrupt })`) rather than reaching into `AgentSessionService` from RunEngine.
  - **Queued:** store the instruction and prepend it to the run's prompt when it starts.
  - **Stopped and resumable:** queue a `resume` run that carries the instruction.
  - **Ended or resolved:** throw a clear error.
- **Framing (S12):**
  - The text reaches the agent labelled as an owner instruction, separate from D19's untrusted-content fence.
  - It never mints grants or changes tiers. Outward actions still need an approved one-shot grant (D13).
- **Capability:**
  - Only brands whose session supports mid-turn `sendUser` can be steered live. Today that is Claude (`FAMILIAR_VERIFIED_BRANDS`).
  - Model this as a per-brand capability check, matching chat's capability-gated interrupt (WS10), so Codex and Cursor slot in later.
- **Record:**
  - a `steer` `run_event` (message, interrupt, cardId)
  - an audit line
  - an update on the run's card
  - the `events` and `cards` topics
- **IPC and preload:** `familiar:runs:steer`. A minimal "Steer…" action on the run detail for testing is fine. The real UI is the Tell Familiar… bar.

### Verify
- Unit tests:
  - live, queued, stopped and ended paths
  - interrupt ordering
  - the owner-instruction framing is present
  - no grant is created
- A real Claude run changes course after a steer.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.

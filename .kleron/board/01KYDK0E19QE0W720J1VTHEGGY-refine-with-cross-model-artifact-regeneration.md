---
taskId: 01KYDK0E19QE0W720J1VTHEGGY
title: '"Refine with…" cross-model artifact regeneration'
status: in-progress
priority: low
labels:
  - artifacts
  - renderer
  - main
  - agents
  - executors
workstream: WS14
workstreamId: WS14-11
dependsOn:
  - 01KYDJXEE805BWWZWWNY6K6339
  - 01KYDK00RRPJHXWRZWJVNBNH4N
effort: high
order: 0
created: '2026-07-25T21:30:56.424Z'
updated: '2026-07-27T13:15:02.600Z'
---
Hand any artifact to any configured model for a revision, independent of whichever agent is driving the current chat. Spec: [[spec-artifacts]] §10.

This is a **caller**, not new infrastructure — `ExecutorRegistry` (`src/main/services/loop/executors/`) already abstracts one-shot runs across `LocalAgentExecutor`, `DelegateExecutor`, `ClaudeCloudExecutor` and `CodexCloudExecutor` for [[ouro]]. Reuse it rather than building a second run path.

### Scope
- "Refine with…" action in the `ArtifactPanel.vue` header → model picker. Reuse the shared `AgentSelector` component rather than a bespoke dropdown.
- Build a scoped one-shot prompt: current version's content + artifact type + the user's refinement instruction. Dispatch through `ExecutorRegistry`.
- Result is ingested by `ArtifactStoreService` as **v*N+1*** — same append-only path as an agent update, so the version switcher and diff work unchanged.
- Surface run state in the panel (running / failed / done) with a cancel affordance; failures must not corrupt the existing version.
- Cheap-model refinement rides on WS14-10 — a delegate that can't write can't produce a new version.

### Verify
- Refine an artifact with a different brand than the one that created it; v2 lands and renders.
- Diff v1↔v2 shows the refinement.
- Cancelling mid-run leaves v1 intact and no partial vN on disk.
- A failing executor surfaces the error in the panel rather than silently no-op'ing.
- `npm run lint && npm run typecheck`.

### Lifecycle
Last card in WS14. Push → in-review.

---
taskId: 01KTS464Z845XG59494KWTKQQG
title: 'C2 — MCP: triage card create + done-status gating'
status: in-review
priority: high
labels:
  - phase-c
  - backend
  - mcp
  - openai
order: 1
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T00:27:29.049Z'
agent: openai/gpt-5.3-codex
effort: high
branch: 0.9/c-kanban-panel
dependsOn:
  - C1
blocks:
  - D2
---
**Agent:** OpenAI `gpt-5.3-codex` (effort: high) — focused MCP tool-schema change in a single file.

**Goal:** Teach the existing `kleron_kanban_*` MCP tools about triage cards and the new done-status rule, so agents can create triage entries and are blocked from silently completing cards.

### Scope (touch ONLY this file)
- `src/main/services/KleronMcpService.ts`

> Depends on **C1** for `TRIAGE_STATUS`, `triageKind`. Coordinate so C1 lands first (rebase before starting). Do not edit `KanbanService.ts` or types — import what C1 exported.

### Spec
- **Extend `kleron_kanban_create_card`**: accept `status: 'triage'` and an optional `triageKind: 'bug' | 'suggestion' | 'human-verify'`. No dedicated triage tool. Validate `triageKind` is required when `status === 'triage'` (instructive error otherwise) and rejected when status is a normal column.
- **Done-gating on `move_card` and `update_card`**: reject any request that sets `status: 'done'` with an instructive error — UNLESS the call passes an explicit `humanInstructed: true` flag. Add `humanInstructed?: boolean` to both tool input schemas. Error text must tell the agent the three legitimate paths to done (Kleron merge automation, human drag, `humanInstructed:true` only when the user asked in-conversation). The flag still goes through the normal gated approval path — it is not an auto-approve.
- Keep tool descriptions terse (agent context bloat is a real cost). Note in the create-card description that triage cards are excluded from columns.

### Verify
- `npm run lint && npm run typecheck`
- Manual MCP smoke (documented in PR): create a `triage`/`bug` card → succeeds; `move_card` to `done` without flag → instructive rejection; with `humanInstructed:true` → proceeds to gated approval.

### Lifecycle / sign-off
Branch `0.9/c-kanban-panel`. Push → move to **in-review** via MCP. Never self-move to `done`. Full context: `docs/pkm/design.md` (Phase C, MCP section) and [[orchestration]].

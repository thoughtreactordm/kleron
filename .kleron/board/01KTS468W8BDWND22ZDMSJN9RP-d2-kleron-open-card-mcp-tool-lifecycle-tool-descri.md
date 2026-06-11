---
taskId: 01KTS468W8BDWND22ZDMSJN9RP
title: D2 — kleron_open_card MCP tool + lifecycle tool descriptions
status: in-review
priority: medium
labels:
  - phase-d
  - backend
  - mcp
  - openai
order: 3
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T19:10:39.946Z'
agent: openai/gpt-5.3-codex
effort: high
branch: 0.9/d-lifecycle
dependsOn:
  - C2
blocks: []
---
**Agent:** OpenAI `gpt-5.3-codex` (effort: high) — single-file MCP addition, mirrors C2's work.

**Goal:** Give agents a tool to surface a card in the human's UI, and document the lifecycle conventions in the kanban tool descriptions so agents self-coordinate.

### Scope (touch ONLY this file)
- `src/main/services/KleronMcpService.ts`

> Overlaps **C2** (same file). Sequence after C2 merges; rebase first. Also check `src/shared/adapters/*` capability descriptors — register the new tool's gating there if that is where tool capability lists live.

### Spec
- `kleron_open_card({ taskId })` — **gated** tool. On call, `windowBroadcast` an event the renderer handles to focus the KanbanPanel and highlight the card. Until Phase B ships richer navigation this just focuses the board.
- Update the existing kanban tool descriptions to document lifecycle conventions concisely: move to `in-review` when work is pushed, `blocked` when stuck, the triage kinds, and the done rules (mirrors the kickoff preamble in D3). Keep terse.

### Verify
- `npm run lint && npm run typecheck`
- Manual: invoke `kleron_open_card` from a live agent → KanbanPanel focuses + card highlights (UI handler stub is acceptable if KanbanPanel exists from C4; otherwise broadcast + log and note for B).

### Lifecycle / sign-off
Branch `0.9/d-lifecycle`. Push → **in-review**. Context: `docs/pkm/design.md` Phase D "MCP". Related: [[c2-mcp-triage-create-and-done-gating]], [[orchestration]].

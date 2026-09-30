---
taskId: 01M38AY8Q1F34AF5JSEYZDW15H
title: Move the Kleron tool registry out of http-agentic and split it by domain
status: in-review
priority: medium
labels:
  - mcp
  - refactor
  - adapters
triageKind: suggestion
workstream: WS16
workstreamId: WS16-16
order: 1
created: '2026-09-23T23:52:13.791Z'
updated: '2026-09-27T05:55:31.068Z'
---
**Problem:** `KleronMcpService` imports the tool registry, gating and lifecycle nudges from `src/main/adapters/http-agentic/tools/kleronTools.ts` (~2,800 lines). The MCP bridge that serves Claude/Codex/Cursor/Antigravity therefore depends on one sibling runtime's directory.

**Proposal:**
- Move `KleronTool`, `defineTool`, the gate input + predicates, nudges and per-conversation state (`clearKleronToolConversation`) into a neutral `src/main/kleron-tools/`.
- Split handlers into per-domain files: preview, kanban/tasks, wiki, artifacts, delegate, ouro, chat.
- http-agentic and `KleronMcpService` both become plain consumers of the registry.

**Notes:**
- The gate predicates are the natural first slice. `taskToolPolicy.ts` (electron-free, unit-tested) already shows the pattern for making a gate testable.
- It's a pure move with no behaviour change, so do it in its own branch with no feature work mixed in.

Source: adapter/MCP review pass during the WS23 router test (2026-09-23).

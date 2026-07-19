---
taskId: 01KV8HMQYR5PVH3RG8NT5GHCFK
title: 'Spike: ACP integration research (go/no-go)'
status: backlog
priority: low
labels:
  - spike
  - research
  - acp
  - transport
workstream: WS11
workstreamId: WS11-3
effort: low
order: 16
created: '2026-06-16T15:43:47.159Z'
updated: '2026-06-16T15:43:47.159Z'
---
**Agent:** _tbd_ (effort: low) · Research Agent Client Protocol (Zed) fit into Kleron's adapter/KRA transport layer. No implementation.

**Goal:** Decide whether Kleron should consume ACP agents as a new transport. Resolve: (1) payoff — does ACP unlock agents/capability the current CLI/HTTP paths don't? (2) adapter fit — new `transportMode` in AgentSessionService vs layer over one? (3) relation to `mcpInjection` + marker grammar? (4) go/no-go pre-1.0. Deliverable = a ~1-page design note.

### Scope
- Read ACP spec (github.com/zed-industries/agent-client-protocol).
- `src/main/services/AgentSessionService.ts` — transportMode enum; where ACP would slot.
- `src/shared/adapters/types.ts:86-100` — `KleronAgentAdapter`; how `mcpInjection` would change for ACP.
- Compare ACP's tool/interaction model vs Kleron MCP tools, plan flow, permission modes.
- Check whether any existing brand natively exposes ACP, or if it's standalone agents.

### Verify
- Design note drafted (markdown); covers capability, spawn model, cost/benefit; clear go/no-go with rationale; links to spec.

### Lifecycle / sign-off
Spike only; no code commit. May spawn a follow-up if go. Push → in-review with the note linked. Context: [[pre-1-0-backlog-triage]].

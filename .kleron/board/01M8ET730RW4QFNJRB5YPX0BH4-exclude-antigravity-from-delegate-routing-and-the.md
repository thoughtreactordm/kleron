---
taskId: 01M8ET730RW4QFNJRB5YPX0BH4
title: Exclude Antigravity from delegate routing and the roster
status: in-progress
priority: urgent
labels:
  - p0
  - antigravity
  - delegate
workstream: WS40
workstreamId: WS40-1
order: 0
created: '2026-11-27T15:33:07.220Z'
updated: '2026-11-27T16:59:58.339Z'
---
## Why

Delegate runs are an agent loop: the orchestrator writes the prompt, Gemini runs it, and the orchestrator consumes the result. Antigravity's terms (Section 6) and every forum answer prohibit that on a consumer subscription, whatever the transport. The WS40-4 probe ([[spike-agy-acp-probe]]) showed `agy acp` itself doesn't block unattended or parallel use, so Kleron has to enforce this. See `docs/provider-terms-audit.md` §2.5.

## Scope

- Stop `src/main/services/delegate/runners.ts` from running Antigravity Cascade turns (the Cascade runner at about `:1850`–`:1901`).
- Drop Antigravity's live catalog from `src/main/services/delegate/roster.ts` (`antigravityCatalog()`), so subscription-backed models never appear as delegate candidates or ladder entries.
- Make sure the router and routing profiles can't pick an `antigravity` model, and that saved profiles naming one fall through cleanly with a visible note rather than failing silently.
- The Chat panel keeps Antigravity for now. This card only covers delegates. Gemini delegates come back through the ACP delegate runner card, for API key and Vertex sessions only.

## Done when

- No code path can dispatch a delegate job to a subscription-backed Antigravity session.
- A profile or explicit `model` naming an Antigravity model gets a clear error that says delegates need a Gemini API key or Vertex.
- Tests cover the exclusion; `npm run lint && npm run typecheck` pass.

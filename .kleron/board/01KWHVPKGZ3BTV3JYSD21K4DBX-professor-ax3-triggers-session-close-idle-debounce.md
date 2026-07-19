---
taskId: 01KWHVPKGZ3BTV3JYSD21K4DBX
title: Professor AX3 — triggers (session-close + idle-debounced)
status: in-review
priority: medium
labels:
  - professor
  - auto-extraction
  - triggers
  - lifecycle
workstream: WS5
workstreamId: WS5-8
dependsOn:
  - 01KWHVNXS2GZX4D1GM7JMTNXJ2
effort: high
order: 7
created: '2026-07-02T16:48:25.631Z'
updated: '2026-07-02T17:41:14.582Z'
---
**Spec:** `docs/specs/professor-auto-extraction.md` §Phase 3 · Depends on AX1 (extraction core).

**Goal:** Fire the extraction pass at defined moments: on **true session close** AND on a **debounced idle timer**, so long-lived persistent stream sessions still get processed mid-life. Both paths advance the watermark so each message is extracted at most once.

### Scope
- **Session-close hooks** (both funnel through `clearKleronToolConversation`, `kleronTools.ts:195`):
  - Stream/CLI: `proc.on('close')` — `src/main/services/ClaudeStreamSession.ts:303`.
  - HTTP-agentic: `stop(conversationId)` → `agent:complete` — `src/main/adapters/http-agentic/session.ts:653`.
- **Idle-debounce timer**: N minutes after last activity per conversation → run extraction for that conversation. `N = professor.extraction.idleDebounceMinutes` (key finalized in AX4).
- Both paths call `ProfessorExtractionService` and rely on the watermark for idempotency (no double-extraction).
- **Skip trivial sessions** below `professor.extraction.minMessages` (key in AX4).
- Watch-out: don't reap/trigger against a session parked on background tasks (cf. commit `a8e6d8d` — the stream-session reaper already guards this; mirror that intent).

### Verify
- Close a session → extraction runs once; leave a persistent session idle past the debounce → extraction runs on the new tail only; a 1–2 message session is skipped; no message is extracted twice across close+idle.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on AX1. Push → in-review. Context: [[professor-auto-extraction]] spec.

---
taskId: 01M3WX0EMJM9ANR5D9CVRDMDHG
title: >-
  Option-list permission contract: PermissionRequest.options +
  PermissionDecision.optionId, card renders agent-supplied choices
status: in-review
priority: high
labels:
  - kiro
  - acp
  - permissions
  - chat
  - ui
workstream: WS28
workstreamId: WS28-3
effort: medium
order: 29
created: '2026-10-01T23:32:48.398Z'
updated: '2026-10-02T00:19:16.787Z'
---
**Goal:** The permission contract only fits Claude. `PermissionDecision` (`src/main/services/ClaudeStreamSession.ts:183`) is `allow | deny`, and `PermissionRequest` (`src/shared/streamEvents.ts:159`) can't carry an agent-supplied option list. ACP agents send an authoritative `options[]` (`allow_once`, `allow_always`, `reject_once`, `reject_always`, each with an `optionId`) and expect the exact `optionId` back. This card extends the contract **additively**, so the Claude path is unchanged. It is brand-agnostic, depends on no other WS28 card, and can start immediately. Spec: [[kiro-cli-acp-integration]] § Permissions and security.

### Scope
- **Shared types:**
  - Move `PermissionDecision` out of `ClaudeStreamSession.ts` into `src/shared/` (re-export from the old location to avoid churn). Add an optional `optionId?: string`.
  - `PermissionRequest` gains `options?: { optionId: string; name: string; kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' }[]`.
  - Add an optional `policyDenied?: { reason: string }` for a request Kleron's command policy has already refused. The card shows it as denied, with no allow control.
- **Renderer permission card:**
  - When `options` is present, render exactly those choices: one `UButton` per option, colored by kind. Never synthesize options that weren't supplied.
  - Hide `allow_always` / `reject_always` for now (persistent consent is deferred). If hiding leaves no allow option, show deny/cancel only.
  - When `options` is absent, keep today's rendering byte-for-byte.
  - Reply via the existing `claudeStream:respondToPermission` IPC with `optionId` set.
- **Main:** `AgentSessionService.respondToPermission` passes the decision through unchanged. Claude's session ignores `optionId`.
- Read per-conversation state via the `*For(convId)` accessors ([[chat-store-focused-projections-trap]]). Use Nuxt UI only ([[nuxt-ui-no-scoped-css]]).

### Tests
- Type-level: the Claude, Antigravity and http-agentic sessions compile unchanged.
- Card renders the option list, hides `*_always`, renders `policyDenied`, and falls back to legacy rendering without `options`.

### Verify
- A Claude permission prompt is unchanged in the live app (screenshot).
- A synthetic `agent:permission-request` with `options` (dev fixture) renders the supplied choices and replies with the right `optionId`.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Owns the shared permission types and the renderer card for all of WS28. WS28-7 consumes this card's types and must not edit them.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification of the Claude regression.

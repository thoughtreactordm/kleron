---
taskId: 01M6H6GKC1XGBRQGKAE0CEXDE9
title: Wire chat and wellbeing events into notifications
status: in-progress
priority: high
labels:
  - 0.27.1
  - renderer
  - notifications
workstream: WS34
workstreamId: WS34-3
dependsOn:
  - 01M6H6G668YYNHJ8ZAR4J94K9F
order: 125
created: '2026-11-03T17:15:07.005Z'
updated: '2026-11-06T04:37:53.138Z'
---
Spec: [[spec-notifications]] §3.2.

**Goal:** the events that need you raise notifications through `window.api.notify`. Main decides whether anything is shown.

### Sources
- **attention**: `chatStore.ingestPermissionRequest` (`stores/chat.ts:1445`). This covers tool permission prompts and `kleron_ask_user`, which arrives as a synthetic `agent:permission-request` (`requestKleronDecision.ts:101`).
- **turnComplete**: the renderer's `turn:end` / `agent:complete` handling (`stores/chat.ts:1904`, `:1917`). Not `turn:waiting` (`:1920`).
- **turnError**: `agent:error` → `completeAgentMessage(…, 'error')` (`stores/chat.ts:1907-1912`). Not `agent:warning`.
- **wellbeing**: `fireAlert` in `stores/wellbeing.ts:259`: hydration, posture, Get Up, extreme usage and dynamic timers. Brutal mode still suppresses them. The in-app toast stays; the OS notification is for when Kleron isn't focused.

### Rules
- Use the `*For(convId)` accessors, never the focused projections such as `chatStore.messages` (they leak across mounted chat panels).
- The OS title/body can include the chat title and agent name. Every request also carries `push` content that meets N7 (type line, brand, project folder name; never chat titles, prompts, output or file names), so ntfy works as soon as WS34-4 lands.
- `target: { kind: 'conversation', conversationId }`, so a click opens that chat.
- Don't debounce with renderer timers; hidden windows throttle them. Main coalesces per target.

### Done when
- With Kleron unfocused, each of the five sources raises an OS notification. Clicking one opens the right conversation.
- With Kleron focused, nothing extra fires.
- `npm run lint && npm run typecheck` pass.

---
taskId: 01M7GVA760F29EX3XARVCHPRKW
title: 'Hub inbox: inline Allow and Deny'
status: in-review
priority: medium
labels:
  - p3
workstream: WS35
workstreamId: WS35-22
order: 24
created: '2026-11-16T00:15:05.406Z'
updated: '2026-11-16T00:56:19.903Z'
---
P3-e in [[spec-hub]] (H36).

**Scope**
- In the Needs-you inbox (`HubNeedsYou.vue`, `useNeedsYou.ts`), permission prompts and Familiar approvals get **Allow** and **Deny** inline, wired to the same handlers the chat's permission card and Familiar approval card use. Reuse those handlers rather than writing new ones.
- `ask_user` (AskUserQuestion / ExitPlanMode) and plan approvals stay links that open their space (they need the thread's context).
- Audit the feed: confirm that `conversationsNeedingInput` / `useChatAttention` cover every live space, not only the visible one. Fix the gap if one exists.
- A failure calls `notifyError` (for example, the session is gone).
- Unreachable notices are out of scope here (they arrive with P4).

**Done when** a permission prompt from a hidden live space can be allowed or denied from the Hub, and the tile dot, logo cycle and H19 sort clear as a result.

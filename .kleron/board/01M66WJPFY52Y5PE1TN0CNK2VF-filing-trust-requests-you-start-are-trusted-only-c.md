---
taskId: 01M66WJPFY52Y5PE1TN0CNK2VF
title: >-
  Filing trust: requests you start are trusted; only chat-agent hand-offs keep
  the Sidekick cap
status: todo
priority: medium
labels:
  - familiar
  - security
  - p2.8
workstream: WS31
workstreamId: WS31-66
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
effort: medium
order: 30
created: '2026-10-30T17:09:05.659Z'
updated: '2026-10-30T17:09:05.659Z'
---
Spec: [[spec-familiar]] D19 (amended 2026-10-30), [[spec-familiar-sidekick]] §4.4 and open question 4 (resolved 2026-10-30).

## Why
`untrustedRequest()` (`src/shared/familiar/types.ts`) returns true for `source: 'chat' | 'ui'` or any request with pinned context. So your own **Hand to Familiar…** on a card, or a Tell with a file pinned, can only be auto-filed (supervisor, rules, Jev) into directives no broader than Sidekick (`filing.ts` `noBroaderThan`, `RunEngine` supervisor filing checks). The owner decided their own hand-offs are trusted.

## Change
- `untrustedRequest` becomes: `source === 'chat'` (a chat agent's `kleron_familiar_handoff`) or, later, `source === 'event'` (P3). `tell` and `ui` are trusted whatever is pinned.
- Pinned *content* is still fenced as data in the prompt (D19). Only the filing cap changes.
- The supervisor's filing and `kleron_familiar_start` directive checks follow the new definition.
- The filing badge's popover says when the cap applied ("capped: from a chat agent").
- Tests in `filing` and `runEngine` for: a Tell with pins filed by rules into a broader directive (allowed), a UI hand-off filed by Jev into a broader directive (allowed), a chat hand-off asking for a broader directive (capped to Sidekick-or-narrower).

## Acceptance
- A kanban card handed to Familiar from the board can be auto-filed into a workstream-owner directive with worktree writes.
- A chat agent's hand-off can't.
- Lint, typecheck and tests pass.

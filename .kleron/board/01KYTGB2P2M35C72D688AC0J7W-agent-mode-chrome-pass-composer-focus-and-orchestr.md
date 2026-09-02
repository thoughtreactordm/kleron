---
taskId: 01KYTGB2P2M35C72D688AC0J7W
title: 'Agent Mode chrome pass: composer, focus, and orchestration affordances'
status: in-progress
priority: medium
labels:
  - renderer
  - chat
  - ux
  - layout
workstream: WS17
workstreamId: WS17-5
workstreamDependsOn:
  - WS10
dependsOn:
  - 01KYTGAK7HZZMFP61C1HQPHJQ7
  - 01KYTG60AHJQF80AJ0YNPT5N5B
effort: medium
order: 0
created: '2026-07-30T21:54:27.137Z'
updated: '2026-09-02T22:57:00.792Z'
---
**Agent:** _tbd_ (effort: medium) · make multi-agent work legible after the functional mode ships.

**Authority:** [[spec-agent-mode]]. Composer ownership and focus targeting are already decided and implemented before this card; this is the chrome/responsiveness pass.

**Goal:** In Agent Mode, several conversation panels remain usable at narrow widths and make focus, execution, and requests for attention readable at a glance.

### Scope
- Polish the per-panel composer at ~320px: collapse AgentSelectorBar controls into an accessible compact overflow/popover without changing their conversation target.
- Render Dockview active-panel focus clearly on each conversation panel. Global chat shortcuts from WS16-11 act only on the visibly active chat panel; with a non-chat panel active, target-required actions open the conversation launcher.
- Add tab states for idle, streaming, waiting on permission/question, and waiting on the user. Use conversation-keyed store accessors, not focused projections.
- Keep the persistent conversation sidebar absent in Agent Mode. Make conversation launch/focus quick through the palette, AgentsPanel/run cards, View/Chat, and links.
- Surface background conversations needing input through an existing global surface (prefer AgentsPanel/header attention state after auditing current coverage). Do not add a second notification center.
- Reuse WS10 density modes for narrow transcript/composer treatment. Do not introduce an Agent-Mode-only density system.
- Update onboarding/feature tour targeting to use layout roles/data attributes and adapt or skip the privileged-chat step in Agent Mode.
- Nuxt UI semantic utilities and established `type-*` classes throughout.

### Verify
- Four chat panels in a grid, two streaming, one waiting on permission → state is readable from tabs and global attention chrome.
- Tab/keyboard navigation always agrees with the visible target of chat shortcuts.
- At ~320px the composer, selectors, permission UI, queue, and task checklist remain usable with no horizontal clipping.
- A background request can be found and focused from global chrome.
- Chat/Agent Mode switches do not leave stale focus styling.
- `npm run lint && npm run typecheck` plus GUI verification from the main checkout.

### Lifecycle / sign-off
Depends on WS17-4 and WS16-11 (`ws16/chat-shortcuts`). Coordinate with WS10 density work. Branch `ws17/agent-mode-chrome`. Push → in-review.

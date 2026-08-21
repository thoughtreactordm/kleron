---
taskId: 01KYTG834DJXD6Q9AXC39DE4P3
title: Long tool-call results don't scroll the chat when expanded
status: in-review
priority: medium
labels:
  - renderer
  - chat
  - bug
  - ux
workstream: WS16
workstreamId: WS16-14
effort: low
order: 0
created: '2026-07-30T21:52:49.292Z'
updated: '2026-08-21T14:31:41.816Z'
---
**Agent:** _tbd_ (effort: low) · expanding a long tool result leaves you looking at the wrong part of the conversation.

**Goal:** Expanding a tool card with a long result behaves predictably — the expanded content is reachable and the chat scroll follows it.

### Reported symptom
"Extended tool call results are not scrolling the chat dropdown."

### What is known (verified)
- `ChatToolCard.vue` clips its own output: `.tool-card-pre { max-height: 10rem; overflow: auto }` (`~:282`), inside `.tool-card { overflow: hidden }` (`~:207`). So the result pane **is** independently scrollable — the bug is not "no scrollbar exists."
- Two plausible readings, and they need different fixes:
  1. **Scroll chaining** — the wheel/trackpad is captured by the inner 10rem pane and does not chain to the chat list once the inner pane hits its end, so the conversation feels stuck.
  2. **No scroll-into-view on expand** — clicking the header expands the card downward but the chat list doesn't follow, so the newly revealed content is below the fold. `Chat.vue` already has `scrollItemIntoView(el)` (`~:707`) and the store has a `scrollGeneration` counter (`stores/chat.ts:~325`) explicitly for "content changed in a way that affects scroll height" — a card expanding is exactly that event, and it may simply not be bumping the counter.
- Reading 2 is the stronger hypothesis given `scrollGeneration` exists precisely for this.

### Scope
- Reproduce first and identify which reading is correct before changing CSS ([[CLAUDE.md debugging approach]] — inspect the rendered DOM before theorizing about the cascade).
- If (2): bump `scrollGeneration` / call `scrollItemIntoView` on expand-collapse in `ChatToolCard.vue`, and make sure collapsing doesn't yank the viewport.
- If (1): `overscroll-behavior` on the inner pane, and reconsider whether a 10rem inner scroller is right at all — a long result may read better fully expanded into the chat flow with the chat list as the only scroller.
- Whichever: expanding a card while the chat is pinned to the bottom must not break the pinned-to-bottom behavior mid-stream.

### Verify
- Expand a tool card with several hundred lines of output → content is reachable and the viewport lands somewhere sensible.
- Wheel/trackpad past the end of the inner pane → the chat continues scrolling.
- Expand a card mid-stream while pinned to the bottom → still follows new messages.
- Collapse → no viewport jump.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws16/tool-card-scroll`. Push → in-review.

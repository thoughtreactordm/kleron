---
taskId: 01M3AXV81Q3FWVRXN53D04Z34V
title: 'chat: stale plan and permission cards become actionable again after a reload'
status: done
priority: high
labels:
  - chat-ui
  - permissions
  - bug
workstream: WS21
workstreamId: WS21-19
effort: medium
order: 45
created: '2026-09-25T00:01:06.601Z'
updated: '2026-11-27T15:50:47.725Z'
---
**After a renderer reload (Ctrl+R), old plan cards in a conversation came back with live Approve / Reject buttons, and clicking one re-sent an approval the agent had already acted on.**

## What happened (2026-09-24)

1. A question card from the agent was stuck; there was no way to dismiss it (see WS21-18). The user pressed Ctrl+R to clear it.
2. After the reload, a plan card from **earlier in the same conversation** rendered as `pending` with Approve / Reject enabled. The work in that plan had already been approved and executed: the cards were already created.
3. The user clicked Approve. That sent "Approved — proceed with the plan." as a brand-new user turn, so the agent got a second approval for finished work.

The user reports the buttons were enabled on more than one earlier card ("existing things"), so check permission prompts as well as plan cards.

## Likely cause (unverified, investigate first)

- `injectPlanPart` in `src/renderer/src/stores/chat.ts` (~3232) has two paths:
  - When a `decision` is passed, it builds a **locked** plan card (`status: 'approved' | 'rejected'`).
  - When no decision is passed, it falls back to the "legacy" path and appends an approvable card with `status: 'pending'`.
- The decision reaches it from `recordPermissionDecision` → `completeAgentMessage(..., planDecision)` (~1962-1976, and ~1823-1845).
- Hypothesis: that decision lives only in renderer memory, or isn't persisted on the message. After a reload, the message is rebuilt from storage without it, so `injectPlanPart` takes the legacy path and the plan comes back `pending`.
- Hypothesis for the plan cards whose `ExitPlanMode` call failed ("a blocking interaction is already awaiting the user"): they never got a decision at all, so they also render as pending legacy cards.
- `MessageParts.vue:87-97` disables the buttons only while `convIsStreaming` or when `status !== 'pending'`. Nothing checks whether the plan's turn is long over.

## Work

- Reproduce: approve a plan, reload, and check whether the card stays locked. Repeat with a plan whose `ExitPlanMode` errored, and with a resolved permission prompt.
- Persist the plan and permission decision with the message part (or derive it from the transcript: a later user turn or tool result means it was decided) so it survives a reload.
- A card is actionable only if it belongs to the **current, unresolved** request of a **live** session. Anything older renders as a read-only record, with a neutral "Superseded" or "Not answered" state for cards that never got a decision.
- Never let a historical card send a message into the conversation.

## Test

- **Unit:** rebuilding a conversation from storage never yields a `pending` plan or permission card for a request that was decided, errored or superseded; only the live request's card is actionable.
- **Live:** approve a plan, press Ctrl+R, and confirm the old card is locked and clicking it does nothing. Do the same with a question card after WS21-18 lands.

## Related

- WS21-18: dismiss a question without answering. It removes the reason the user had to reload.

## Resolution (2026-11-27)

Landed in `16ee0c0f`: `isPlanPartLive` in `stores/chat.ts` makes a plan card actionable only while it is the live request (tests in `chat.planCardLive.test.ts`), and an errored ExitPlanMode no longer becomes a pending card. Permission prompts are live in-memory requests and do not come back after a reload. Closed in the 2026-11-27 ticket hygiene pass.

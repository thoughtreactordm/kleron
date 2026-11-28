---
taskId: 01M3AXQ1WG4X8J6D4QT0QA579Q
title: 'chat: let the user dismiss an agent question without answering'
status: done
priority: medium
labels:
  - chat-ui
  - permissions
workstream: WS21
workstreamId: WS21-18
effort: low
order: 44
created: '2026-09-24T23:58:49.219Z'
updated: '2026-11-27T15:50:46.623Z'
---
**The "The agent needs your input" card has no way to decline.** It offers only its options, an optional note and Submit.

On 2026-09-24 the user wanted to skip a question and send a queued message instead. The question stayed pending, and that blocked the agent: its next approval request failed with "a blocking interaction is already awaiting the user". The queued message could only wait behind the question.

## Where

`src/renderer/src/components/chat/ChatPermissionPrompt.vue`, the question branch:
- header at :32
- note input at :109
- Submit at :139
- `submitAnswers` at :373

A deny path already exists: `store.denyPermission(convKey, requestId)` (:281, :476). The gated-tool branch uses it at :468-478.

## Work

Reuse the deny path; no new IPC.

- Add a **Skip** control beside Submit (`UButton`, `variant="ghost"`; check the Nuxt UI MCP for the house pattern). It resolves the question as declined via `store.denyPermission`, with an agent-facing message such as: "The user dismissed this question without answering. Do not re-ask it; continue with your best judgement or wait for their next message."
- If the user typed a note, Skip sends the note as a free-text answer instead. That's what "Other" plus a note does today, minus having to pick an option.
- `Esc` dismisses the card when it has focus.
- After a dismiss, the queued message is delivered next, exactly as it would be after an answer.

## Test

- **Unit:**
  - Skip calls `denyPermission` with the dismiss text
  - Skip with a note sends the note
  - the card closes
- **Live:** raise a question, dismiss it, and confirm the agent continues and can raise a new approval prompt immediately.

## Resolution (2026-11-27)

Landed in `16ee0c0f`: Skip button and Esc on question cards in `ChatPermissionPrompt.vue` (`dismissQuestion`, `questionDismiss`). Closed in the 2026-11-27 ticket hygiene pass.

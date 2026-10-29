---
taskId: 01M64RRNHX2KJ0RPNVGAK41PFF
title: >-
  Request threads: one card per request, owner replies that continue the
  session, Continue in chat
status: in-progress
priority: high
labels:
  - familiar
  - ui
  - architecture
  - p2.7
workstream: WS31
workstreamId: WS31-56
dependsOn:
  - 01M64RQJQNSJY8HNSZTD37X760
effort: high
order: 20
created: '2026-10-29T21:23:58.139Z'
updated: '2026-10-29T22:35:30.035Z'
---
Spec: [[spec-familiar-sidekick]] SK2, SK3, SK4, §4.1, §5. Open question 1 (wide-width reading pane) can be decided during this card. Default to inline expansion.

## Why
Every Tell is its own one-shot supervisor run, and `RunEngine.resume` refuses supervisor turns ("A Tell Familiar… turn is not resumed. Tell Familiar again instead."). The feed looks like a chat, but you can't reply.

## Change
- **Card kind.** `familiar_cards.kind` gains `request`, which takes over from `steer` for owner asks (steering an existing run still posts `steer`). The card stores `source` (`tell | ui | chat | schedule`), `filing` (explicit or default until the filing card lands) and the pin snapshot. `FamiliarCardAuthor` gains `owner`.
- **Replies.** The request's supervisor run stores its executor session id. A reply posts an `owner` update and resumes that session with the reply as the next user turn. Lift the resume refusal for supervisor runs that belong to a request. This is Claude-only, per `FAMILIAR_VERIFIED_BRANDS`.
- **Nesting.** Runs a request starts get `request_id` and nest under its card the way approvals nest under run cards (S5).
- **Feed UI (SK3).**
  - Collapsed: avatar and its state, latest headline, attachment strip, reply count, unread dot.
  - Expanded: the thread in the same bubble style, with an inline reply box and Details for the timeline.
  - Keep the fluid chat feel (day separators, grouping, avatars) and the perf work from f97e491b (row reuse, `content-visibility`).
- **Continue in chat.** `continueInChat` seeds the chat with the request thread and its attachments.
- **Migration.** Existing steer cards from owner Tells render as single-turn requests.

## Acceptance
- Ask → answer → reply → a follow-up answer that uses the earlier context, all in one card.
- A request that starts a run shows the run nested under it.
- Continue in chat opens a chat seeded with the thread.
- Lint, typecheck and tests pass.

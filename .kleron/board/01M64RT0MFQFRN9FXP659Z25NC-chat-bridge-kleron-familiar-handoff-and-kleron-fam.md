---
taskId: 01M64RT0MFQFRN9FXP659Z25NC
title: >-
  Chat bridge: kleron_familiar_handoff and kleron_familiar_result for chat
  agents
status: in-review
priority: medium
labels:
  - familiar
  - chat
  - architecture
  - p2.7
workstream: WS31
workstreamId: WS31-61
dependsOn:
  - 01M64RRNHX2KJ0RPNVGAK41PFF
  - 01M64RSGGZZGCJZBYRZSBCQ0ZV
effort: medium
order: 25
created: '2026-10-29T21:24:42.253Z'
updated: '2026-10-30T00:31:32.746Z'
---
Spec: [[spec-familiar-sidekick]] §4.8.

## Change
- **Chat agent tools.** Add two MCP tools in `src/main/kleron-tools/`. Chat agents get them (Familiar sessions don't), and only when `familiar.enabled` is on.
  - `kleron_familiar_handoff({ text, directive?, pins? })` → `{ requestId }` creates a request with `source: 'chat'` and back-links the conversation id.
  - `kleron_familiar_result({ requestId })` → `{ state, headline, body, attachments }`.
  - The names avoid `kleron_familiar_request`, which is the approval ask.
- **Trust.** Hand-off text is agent-authored, so it's fenced as untrusted data and can't mint grants. Filing follows the untrusted-source rule from the filing card.
- **Back-links.**
  - A request opened from a chat shows "from <chat title>", which focuses that chat.
  - The chat shows a compact card for the hand-off. Reuse the existing Kleron MCP tool-call rendering in chat, with no new message part unless that rendering can't carry it.
- **Familiar → chat.** Continue in chat is covered by the request threads card. Attachments dragging into chat is covered by the attachments card.

## Acceptance
- In a chat, asking the agent to "have Familiar research X" creates a request in the feed, linked back to the chat.
- Later, the chat agent fetches the result with `kleron_familiar_result` and uses it.
- With `familiar.enabled` off, neither tool is advertised.
- Lint, typecheck and tests pass.

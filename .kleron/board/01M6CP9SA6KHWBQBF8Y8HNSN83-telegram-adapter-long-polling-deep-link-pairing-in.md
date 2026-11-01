---
taskId: 01M6CP9SA6KHWBQBF8Y8HNSN83
title: >-
  Telegram adapter: long polling, deep-link pairing, inline buttons and reply
  chains
status: backlog
priority: low
labels:
  - familiar
  - connectors
  - telegram
workstream: WS32
workstreamId: WS32-9
dependsOn:
  - 01M6CP9JD7EHVR40QB7C50JPNP
effort: medium
order: 180
created: '2026-11-01T23:14:48.771Z'
updated: '2026-11-01T23:14:48.771Z'
---
Spec: [[spec-familiar-connectors]] §3.7. Phase 2: the second adapter on the same `ChatConnector` interface. If the interface needs to change, change it for both adapters rather than special-casing Telegram in the hub.

## Change
- `connectors/telegram/`: `getUpdates` long polling (`timeout=50`) over `fetch`, `offset` persisted in Familiar's store. Telegram keeps updates for 24 h, so presses made while Kleron is off arrive on restart; stale ones get an edit that says so.
- Pairing: `t.me/<bot>?start=<code>` deep link from Settings; `/start <code>` binds the owner's user id and the private chat.
- Buttons as inline keyboards (`callback_data` ≤ 64 bytes, same `custom_id` format); every callback query is answered.
- Threads → reply chains: the hub maps `reply_to_message.message_id` through `connector_refs` to the request.
- Bot command menu (`setMyCommands`): `/tell`, `/status`, `/pause`, `/resume`.
- Escape for Telegram's MarkdownV2 (or send plain text with entities) and clip to 4096 characters.
- Settings: enable the Telegram option in the provider select; token, pair link and status reuse WS32-4's UI.

## Acceptance
- Unit tests: offset persistence, reply-chain mapping, callback encoding, escaping.
- Live smoke: pair, test message, one approval, one reply.
- Lint and typecheck pass.

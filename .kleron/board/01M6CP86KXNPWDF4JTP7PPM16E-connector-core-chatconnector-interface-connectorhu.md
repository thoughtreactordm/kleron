---
taskId: 01M6CP86KXNPWDF4JTP7PPM16E
title: >-
  Connector core: ChatConnector interface, ConnectorHub, thread map, channel and
  source values, settings
status: in-review
priority: medium
labels:
  - familiar
  - connectors
workstream: WS32
workstreamId: WS32-2
dependsOn:
  - 01M6CP7X5ETBT9G453HTQ9QR7P
effort: high
order: 1
created: '2026-11-01T23:13:56.858Z'
updated: '2026-11-02T00:03:02.141Z'
---
Spec: [[spec-familiar-connectors]] C3, C4, C10, C11, §3.1, §3.2, §5.

**Serialize behind open WS31 cards** that touch `src/shared/familiar/types.ts`, `src/shared/settings/*` or `src/main/familiar/access.ts`.

## Change
- `src/main/familiar/connectors/types.ts`: `ChatConnector`, `OutboundMessage`, `ConnectorAction`, `MessageRef`, `InboundEvent`, `ConnectorStatus` as in §3.1.
- `connectors/hub.ts`: `ConnectorHub` owns the one live adapter and the binding, and starts and stops with `FamiliarHost` when `familiar.connector.enabled` changes. No adapter yet (a fake one for tests).
- Store: `connector_refs(provider, kind, item_id, channel_id, message_id, thread_id, created_at)` and the binding `{ provider, guildId?, channelId, ownerUserId }` in Familiar's SQLite store (`src/main/familiar/sql/`), with a migration.
- Types: `FamiliarChannel` gains `'connector'`, and `checkChannels` in `access.ts` keeps it. `RequestSource` gains `'connector'`, added to `SOURCES` in `access.ts`.
- Notices: confirm what `FamiliarNotice.itemId` carries for each `RunEngine` producer (`announceApproval`, parked, failed, finished, brief). Add `ref?: { approvalId?: string; requestId?: string }` only where it doesn't already identify the row.
- Notifier: `createFamiliarNotifier().alert` gains `deliverConnector(notice)` next to `deliverPush`, fire-and-forget. `FamiliarHost.alert` strips it when the access's `channels` lacks `'connector'`.
- Settings (`src/shared/settings/schema.ts`, `types.ts`, `metadata.ts`): the §5 keys, all `tier: 'ungated' // sub-setting of familiar.enabled`. Secrets `familiar.connector.discord.token` and `familiar.connector.telegram.token` in `SECRET_SETTING_KEYS`.
- Owner allowlist (C8) lives in the hub's inbound dispatch, unit-tested with the fake adapter.

## Acceptance
- With the fake adapter: a notice reaches `send` only when enabled, switched on for that event and allowed by the access's channels; an inbound event from a non-owner or another channel is dropped.
- `__tests__/modes.test.ts`, lint and typecheck pass.

---
taskId: 01M64RSPKR8AGDZ80BCDGCH1PC
title: >-
  Hand to Familiar…: entry points on kanban cards, files, selections, chat
  messages and the avatar
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - kanban
  - p2.7
workstream: WS31
workstreamId: WS31-60
dependsOn:
  - 01M64RQS92J7DV458R3SCZAM5V
  - 01M64RRNHX2KJ0RPNVGAK41PFF
effort: medium
order: 24
created: '2026-10-29T21:24:31.989Z'
updated: '2026-10-29T23:40:18.843Z'
---
Spec: [[spec-familiar-sidekick]] §4.2.

## Change
- **Menu entry.** **Hand to Familiar…** goes in the context menu of kanban cards (reuse `KanbanCardPopover`, not a custom dropdown), file tree nodes, editor and terminal selections (through the existing pin-selection providers), and chat messages.
- **Composer.** The action builds the same context card that pinning would (`CONTEXT_CARD_MIME` payload) and opens a small composer (`UPopover` or `UModal`, Nuxt UI only) prefilled with that pin. It has an optional directive picker and an Ask / Run choice. Sending creates a request with `source: 'ui'`.
- **Drop target.** The Familiar avatar (panel header and compact icon) accepts `CONTEXT_CARD_MIME` drops and opens the same composer.
- **Palette and shortcut.** Add a palette entry and shortcut for "Hand selection to Familiar…", following the standing policy that every feature ships its palette entries and shortcuts. Watch for `UContextMenu` nesting issues: wrap trigger chains from outside.

## Acceptance
- Each entry point opens the composer with the right pin.
- Sending shows a new request in the feed with the pin on its bubble.
- Dropping a file on the avatar does the same.
- Lint, typecheck and tests pass.

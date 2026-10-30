---
taskId: 01M64RQS92J7DV458R3SCZAM5V
title: 'Shared pin trays: context cards keyed by tray, pins in Tell Familiar…'
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - chat
  - p2.7
workstream: WS31
workstreamId: WS31-53
effort: medium
order: 17
created: '2026-10-29T21:23:29.184Z'
updated: '2026-10-29T23:03:53.880Z'
---
Spec: [[spec-familiar-sidekick]] SK10, §4.6.

## Why
`useContextCardsStore` reads `useChatStore().pinnedCardsFor(convId)`, so pin trays live on chat's `ConversationState`. Familiar can't take pins without a second pin system.

## Change
- **Renderer.** Move `pinnedCards` out of chat's `ConversationState` into `contextCards`, keyed by a string tray key. Chat keeps using its conversation id, and `pinnedCardsFor` becomes a thin read. `add`, `maxPinned`, `autoDismissOnSend`, `clearAll` and the project-close cleanup behave as before.
- **Tell bar.** Familiar's Tell bar gets `ContextCardStrip` (tray `familiar:new`, then `familiar:<requestId>` once requests exist), the `useFileDrop` paperclip, paste and drop, and `context:pin-selection` when the Familiar panel is focused.
- **Sending.** Serialize with `imageMode: 'file'`. `supervise` gains `context: string`, which `buildSupervisorPrompt` fences as data (D19) beside the already-fenced owner text.
- **Snapshot.** Store the sent pins on the steer card (request card once card 5 lands) as display snapshots (type, title, summary), with image paths, and show them on the "you" bubble.

## Acceptance
- Chat pinning works as before: drag, paste, paperclip, pin-selection, auto-dismiss, max pinned. Existing contextCards tests pass.
- Pinning a file and an image in Tell Familiar… reaches the supervisor prompt fenced as data, and the bubble shows both pins.
- Lint, typecheck and tests pass.

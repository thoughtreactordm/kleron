---
taskId: 01M64RR0J1G1X48ASN16KW1KQJ
title: 'Card attachments: artifacts, images, links, cards and docs on Familiar''s cards'
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - architecture
  - p2.7
workstream: WS31
workstreamId: WS31-54
effort: high
order: 18
created: '2026-10-29T21:23:36.638Z'
updated: '2026-10-29T23:17:41.590Z'
---
Spec: [[spec-familiar-sidekick]] SK9, SK11, §4.7, §5.

## Why
`FamiliarCardUpdate` carries text only (`headline`, `body`, `next`, `actions`), and the closing answer is clipped to `SAID_MAX = 2_000` (`RunEngine.ts`). Research results, artifacts and media have nowhere to go.

## Change
- **Type.** `FamiliarCardUpdate.attachments?: FamiliarAttachment[]` with kinds `artifact | image | link | file | card | doc | video` (§5).
- **Host collection.** When a Familiar session's tool result is `kleron_create_artifact`, `kleron_screenshot_artifact`, a kanban card create or a wiki create, attach it to the run's next card update. This does not depend on the agent reporting it.
- **Agent report.** `kleron_familiar_report` gains an optional `attachments` argument for links and images. The host fetches image URLs into `userData/familiar/media/<cardId>/` and stores paths, never base64 in the `updates` JSON.
- **Long answers (SK11).** A closing answer over `SAID_MAX` is written as a markdown artifact and attached. The card body carries the clipped summary.
- **Rendering.** An attachment strip on `FamiliarMessage`/`FamiliarFeedCard`, reusing `ChatArtifactCard`, the image `<figure>` pattern from `MessageParts.vue`, `UCard` rows for links and files, kanban chips for cards and wiki links for docs. Nuxt UI only, no left accent borders.
- **Drag out.** Every attachment is a `CONTEXT_CARD_MIME` drag source, so it can be pinned into a chat.
- **Cut.** Generative media stays cut (spec-artifacts §9). Link previews and video handling belong to the separate link-previews card.

## Acceptance
- A supervisor turn that creates an artifact and cuts a card shows both on its card without calling report. An answer over 2000 chars arrives as an attached artifact.
- A reported image URL renders from the local media copy.
- Dragging an artifact attachment into chat pins it.
- Lint, typecheck and tests pass.

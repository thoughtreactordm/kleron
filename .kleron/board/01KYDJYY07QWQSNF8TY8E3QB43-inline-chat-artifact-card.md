---
taskId: 01KYDJYY07QWQSNF8TY8E3QB43
title: Inline chat artifact card
status: in-review
priority: medium
labels:
  - artifacts
  - renderer
  - chat
workstream: WS14
workstreamId: WS14-7
dependsOn:
  - 01KYDJXEE805BWWZWWNY6K6339
effort: medium
order: 8
created: '2026-07-25T21:30:07.237Z'
updated: '2026-07-26T18:00:04.570Z'
---
Every artifact gets an inline reference in the transcript with Open / Reopen affordances — the half of the claude.ai experience that lives in chat rather than the panel. Spec: [[spec-artifacts]] §8.

### Scope
- Add `{ type: 'artifact'; artifactId: string; artifactType: string; title: string; version: number }` to `ChatMessagePart` in `src/renderer/src/types/chat.ts` (alongside the existing `plan` / `diff-card` / `kanban-card` variants).
- `ChatArtifactCard.vue` in `src/renderer/src/components/chat/`, modeled on `ChatDiffCard.vue` and `ChatPlanCard.vue`. Card-style visuals consistent with the recent tool-call card work.
- Wire into `MessageParts.vue` / `RoundPart.vue` render switch, and add the `Segment` union member + detection branch in `useMessageSegments.ts`.
- Persist in chat.db so the card survives restart — the on-disk store means an old card can still open its artifact, which is the whole reason storage isn't in-memory.
- Card shows title, type badge and current version; click opens or refocuses the panel.

### Verify
- Artifact creation emits an inline card in the same turn.
- Card click opens the panel in an adjacent group; second click on the same card refocuses rather than duplicating.
- Restart the app, scroll back to an old conversation, card still opens the artifact.
- A card whose artifact directory was deleted degrades to a clear missing-artifact state.
- `npm run lint && npm run typecheck`.

### Lifecycle
Independent of WS14-4/5/6 once WS14-3 lands. Push → in-review.

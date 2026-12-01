---
taskId: 01M8R2M129FEVTPB08VQBFY3HD
title: >-
  CSS & raw-HTML cleanup: .chat-card* consolidation,
  MediaPanel/ChatFileReference, raw controls → Nuxt UI
status: in-review
priority: medium
labels:
  - hardening
  - nuxt-ui
workstream: WS46
workstreamId: WS46-4
order: 6
created: '2026-12-01T05:53:09.703Z'
updated: '2026-12-01T15:22:28.027Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream A → A3, bullets 2–3 (placeholder `HYG-4`, D9). Golden Rule #2.

## Scope
- Consolidate the duplicated `.tool-card-*` `<style>` blocks (`ChatToolCard.vue`, `ChatSubagentCard.vue`, `SubagentDetail.vue`, `ChatDiffCard.vue`) onto `.chat-card*` in `src/renderer/src/assets/main.css`.
- Delete the duplicate `.scrollbar-thin` (`ContextCardStrip.vue:180-199`) and the dead `.pixelated` (`PokemonFlyout.vue:131-135`).
- Migrate `MediaPanel.vue:661-773` and `ChatFileReference.vue:197-282` to Tailwind/Nuxt UI tokens.
- Replace raw controls: `KeyboardShortcutsSettings.vue:13,117` `<table>` → `UTable`; `ChatPermissionPrompt.vue:108` `<textarea>` → `UTextarea`; raw `<button>` → `UButton` in `PokemonFlyout.vue:6,57` and `TodoFlyout.vue:9,62,79`.

## Out of scope
Prose panel files (WS36 deletes them) and WS45-owned settings tabs.

## Done when
Visual parity is checked in the running app (light and dark themes). Lint, typecheck and tests pass.

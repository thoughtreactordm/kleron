---
taskId: 01M8R2NETVHQNRY0MD1J6W19D5
title: >-
  Decompose Chat.vue, CommandPalette.vue (typed mode providers) & App.vue
  boot/commands
status: in-review
priority: medium
labels:
  - hardening
  - modularity
workstream: WS47
workstreamId: WS47-7
dependsOn:
  - 01M8R2N9TFX8RHFHYTF6W47HMK
order: 9
created: '2026-12-01T05:53:56.569Z'
updated: '2026-12-01T19:54:35.242Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B5, last bullet (placeholder `MOD-7`, D4). Runs after the chat-store decomposition (`MOD-6`).

## Scope
- **`Chat.vue`**: extract `retryStreamSession` (`L1468-1610`) into `useChatSend.ts`/`useChatRetry.ts`, and the scroll physics (`L1005-1295`) into `useChatScroll.ts`. Keep the flex-measure typing-lag fix intact.
- **`CommandPalette.vue` (1,610 LOC)**: split into typed per-mode provider modules. This removes 3 of the repo's 7 `any`s.
- **`App.vue`**: extract the boot wiring into `useAppBootstrap.ts`, and consolidate the 14 tiny `use*Commands.ts` files and 3 `use*OpenHandler.ts` files.

## Done when
Chat send/retry/scroll, every palette mode and app boot behave the same in the running app. Lint, typecheck and tests pass.

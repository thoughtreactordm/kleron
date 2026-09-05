---
taskId: 01M1QWRAD3K8ARM4GEZAQV8N1P
title: 'Hydration loading feedback: store flag + skeletons + sidebar spinners'
status: in-review
priority: high
labels:
  - perf
  - ux
  - chat
workstream: WS20
workstreamId: WS20-3
effort: high
order: 10
created: '2026-09-05T04:20:46.114Z'
updated: '2026-09-05T04:47:09.060Z'
---
Tier 4 of [[spec-chat-performance]]. There is currently **no** loading state for conversation hydration — `hydrateConversation` (`src/renderer/src/stores/chat.ts`) sets no flag, and the only spinner anywhere is the replay indicator (`Chat.vue:101`).

**Scope**
- Per-conversation `hydrating` flag in `convStates` + `isHydratingFor(convId)` accessor (focused-projection convention per [[ws17-2-deprivilege-chat-id]] — no cross-panel leakage via a global).
- Skeleton message rows in `Chat.vue` while hydrating (a few shimmer bubbles, alternating user/agent alignment).
- Spinner on the selected conversation row in ChatSidebar and the Agents panel while its hydration is in flight.
- Perceived-speed: immediately render conversation title + last-message preview from the already-loaded summary while real messages hydrate.

**Acceptance**
- Cold-selecting the jumbo conversation shows skeletons instantly (no dead frames), then swaps to content; cached conversations switch with no flash of skeleton.

---
title: Spec — Chat Performance
created: '2026-09-05T04:20:10.027Z'
updated: '2026-09-05T04:20:10.027Z'
---
# Spec — Chat Performance

**Workstream:** WS20 · **Status:** draft · **Date:** 2026-09-05

## Problem

Long-running chats degrade the whole app, not just the chat panel. Three user-visible symptoms:

1. **Streaming slows everything down** as a reply grows — typing, panel drags, and terminal output all stutter while an agent streams into a long message.
2. **Boot cost + jitter**: the app eagerly hydrates the last conversation's *entire* history before settling, and mounting it causes visible layout jitter.
3. **No loading feedback**: selecting a conversation (sidebar or Agents panel) or waiting on the boot preload gives dead frames — no skeleton, no spinner, no flag in the store to even drive one.

## Audit findings (2026-09-05, HEAD ≈ 9ea5878d)

### Streaming hot path — per-token costs

- `appendPart` (`src/renderer/src/stores/chat.ts:844`) mutates the reactive tail part, rebuilds the whole flat `msg.content` via `buildFlatContent` (`chat.ts:2478`), and bumps the scroll counter — **on every delta, unbatched**.
- The mutation invalidates the `segments` computed (`src/renderer/src/composables/useMessageSegments.ts:67`), which rebuilds the full segment list and **spreads fresh `{...part, count: 1}` objects for every tool-use** — tool-card props churn identity every token.
- `renderedTextHtml` (`useMessageSegments.ts:165`) uses a **local cache that resets on every recompute**, so *every text part in the message* re-runs markdown-it + Shiki (`src/renderer/src/utils/markdown.ts:89`), synchronously, per token. Cost is quadratic in reply length.
- `groupRoundParts()` is called **in the template** (`src/renderer/src/components/chat/MessageParts.vue:157`), rebuilding groups on every render.
- `isLastAssistantMessage` (`src/renderer/src/components/chat/AgentMessage.vue:129`) filters the entire conversation array inside *every* agent-message instance — O(n·m) per re-render.

### Long-chat scaling

- **No virtualization, no windowing, no `v-memo`, no `shallowRef`/`markRaw`** anywhere in chat code. Every historical message is a deeply-reactive proxy tree and a live component subtree.
- All hydrated conversations stay in `convStates` (`chat.ts:395`) forever — no eviction; memory grows with every conversation visited in a session.

### Data layer / boot

- `init()` awaits `switchConversation(lastId)` → `hydrateConversation` → `chatGetMessages` fetches **all messages + all parts** in one IPC call (`src/main/services/ChatDatabase.ts:155`, `SELECT * … ORDER BY sortOrder ASC`, no LIMIT anywhere in the DB layer).
- better-sqlite3 runs **synchronously on the Electron main process** — a big read stalls every other IPC channel (terminal, git, window chrome) → the boot jitter.
- `getConversationSummaries` (`ChatDatabase.ts:273`) runs a correlated per-conversation subquery for last-message previews, and `persistMessage` calls `loadConversations()` after **every agent message** (`chat.ts:1250`) — re-running that aggregate once per turn, scaling with total conversation count.

### Feedback

- `hydrateConversation` (`chat.ts:2182` area) sets **no loading flag**. The only indicator anywhere is the history-replay spinner (`Chat.vue:101`). Cache-miss selection renders nothing until hydration completes.

## Design

Four tiers, ordered by felt-win ÷ risk. Tier 1 items are independently shippable; Tiers 2–3 interlock (windowing ↔ pagination).

### Tier 0 — Measure first

A dev-only perf harness so every card proves its win:

- **Jumbo fixture**: a script/dev-command that seeds `chat.db` with a synthetic conversation (~1,000 messages: markdown with fenced code, multi-part tool rounds, diffs) plus ~50 sibling conversations for summary-query realism.
- **Timing marks**: `performance.mark/measure` around delta ingestion, hydration, and first-paint of the message list; logged behind a dev flag. No production overhead.

### Tier 1 — Streaming hot path

1. **Batched delta ingestion.** Buffer incoming parts per streaming message and flush once per animation frame (~16–33 ms). One reactivity flush per frame instead of per token. `notifyScroll` moves to the flush. Stop rebuilding `msg.content` per delta — `buildFlatContent` runs once at turn completion (it exists for persistence/fallback, not live rendering).
2. **Persistent markdown cache.** Replace the reset-per-recompute cache in `renderedTextHtml` with a persistent cache keyed by part identity + text version, so only the mutating tail part re-renders through markdown-it/Shiki; completed parts keep their HTML for the life of the component. Kills the quadratic cost.
3. **Stable segment/group identity.** Memoize `segments` so unchanged parts map to the *same* segment objects across recomputes (stop spreading tool-use parts each pass); move `groupRoundParts` out of the template into a cached computed keyed the same way. Downstream tool cards then see stable props and skip re-render.
4. **O(1) last-message check.** One store-level `lastAgentMessageIdFor(convId)` map maintained on append/complete, replacing the per-component filter.

### Tier 2 — Long-chat scaling

5. **Windowed rendering, not virtualization (for now).** Render only the last N messages (default ~50) with a "Show earlier messages" affordance expanding in chunks. True virtualization fights dynamic heights, collapsible rounds, and stick-to-bottom; windowing captures most of the win with a fraction of the risk. Window size gets a settings key (`chat.renderWindow` or similar — settings schema + SettingsChat tab per standing policy). Virtua/TanStack Virtual stays a future option if traces still demand it.
6. **Freeze completed messages.** On turn completion and on hydration from DB, mark messages raw/frozen so only the in-flight message is reactive. Historical messages only ever change by wholesale replacement (which stays supported).
7. **LRU eviction of hydrated conversations.** Keep the ~3 most recently focused `convStates`; evict others (never a streaming one). Re-hydration is cheap once reads are bounded.

### Tier 3 — Data layer & boot

8. **Paginated message reads.** `chatGetMessages(conversationId, { limit, beforeSortOrder })` cursor on the existing `(conversationId, sortOrder)` index. Hydrate the last ~window worth; older pages load on "Show earlier". IPC payloads become bounded.
9. **Deferred boot hydration.** `init()` stops awaiting `switchConversation` — paint the shell, show the hydration skeleton, hydrate on the next idle tick. Combined with pagination: boot goes from "load everything" to "load 50, after first paint".
10. **Summaries denormalization.** Move `lastMessagePreview`/`messageCount` onto the `conversations` table (maintained on insert, migration backfills), and replace the per-persist `loadConversations()` with an in-memory patch of the one affected summary (or a targeted single-summary IPC).
11. *(Deferred, only if traces still show main-process stalls after 8–10: move better-sqlite3 into a `worker_thread`. Expected unnecessary once queries are bounded.)*

### Tier 4 — Loading feedback

12. **Hydration state + skeletons.** Per-conversation `hydrating` flag with an `isHydratingFor(convId)` accessor (focused-projection convention — no cross-panel leakage). Skeleton message rows in `Chat.vue`, spinner on the selected sidebar/Agents row, and an instant "header + last-message preview" render from the summary already in memory while real messages hydrate.

## Non-goals

- True list virtualization (explicitly deferred; windowing first).
- Worker-thread SQLite (deferred pending post-Tier-3 traces).
- Any change to message *persistence shape* (schema gains denormalized summary columns only).
- Chat feature/UX changes beyond loading feedback — density modes, animations etc. stay untouched (WS10 territory).

## Risks & constraints

- **File overlap forces serialization**: most Tier 1–2 cards touch `stores/chat.ts` and/or `useMessageSegments.ts` — respect card `dependsOn` chains; don't parallelize those in worktrees.
- **Freezing messages** must not break wholesale-replacement paths (hydration, replay, plan/diff injection at completion) — injections happen *before* freezing.
- **Windowing × stick-to-bottom**: "Show earlier" must preserve scroll position (anchor to the previously-topmost message).
- **Pagination × hydrated-cache semantics**: `hydrated` currently means "everything is in memory"; it becomes "tail is in memory" — audit every consumer of `state.hydrated` (streaming authority at `chat.ts:1382`, `:1919` etc.).
- Verify wins with the Tier 0 harness before/after each card; no speculative micro-optimizations beyond this spec.

## Card cut

| Card | Scope | Depends on |
|---|---|---|
| Perf harness + jumbo fixture | Tier 0 | — |
| Batched delta ingestion | Tier 1.1 | harness |
| Persistent markdown render cache | Tier 1.2 | harness |
| Stable segments + memoized grouping | Tier 1.3 | markdown cache (same file) |
| O(1) last-agent-message lookup | Tier 1.4 | batching (same store paths) |
| Paginated message reads (DB+IPC) | Tier 3.8 | — (main-process, parallel-safe) |
| Windowed rendering + lazy older pages | Tier 2.5 + 3.8 renderer side | pagination, stable segments |
| Freeze completed messages + LRU eviction | Tier 2.6–7 | batching, windowing |
| Hydration loading feedback | Tier 4 | — (UI + store flag) |
| Deferred boot hydration | Tier 3.9 | loading feedback, windowing |
| Summaries denormalization + per-persist fix | Tier 3.10 | — (parallel-safe with renderer work) |

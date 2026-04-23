# Create context card Pinia store with add/remove/reorder/serialize

**Branch:** `m2/wsa-card-store`
**Card:** https://www.notion.so/344735a359b281bf8dd8dd74f292d062
**Phase:** M2 — Context-Aware / WS-A: Context Card System

## Summary

Pinia store that manages pinned context cards — add, remove, reorder, clear, and serialize them into the structured block format consumed by the agent context injection flow.

- **`useContextCardsStore`** — Composition-API-style Pinia store with `cards` reactive state, `pinnedCards` computed (filtered + ordered), and `cardCount` computed for badge display.
- **CRUD actions** — `add(card)` deduplicates by stable ID before appending; `remove(id)` splices by ID; `reorder(ids)` applies a supplied ordering with defensive tail for any unmentioned cards; `clearAll()` empties the list.
- **`serialize()`** — Produces the `[Context: N items pinned]` header block followed by `--- type: title ---\n{content}` sections for each pinned card; returns an empty string when no cards are pinned.

## Files Changed

- `src/renderer/src/stores/contextCards.ts` — New store file; exports `useContextCardsStore` with all required actions, getters, and serialization logic

## Test Plan

- [ ] Import `useContextCardsStore` in a component or devtools console — verify it initializes with an empty `cards` array
- [ ] Call `add(card)` with a valid `ContextCard` — verify `pinnedCards` and `cardCount` update reactively
- [ ] Call `add(card)` with the same `id` twice — verify deduplication (card appears once)
- [ ] Call `remove(id)` — verify card is removed and `cardCount` decrements
- [ ] Call `reorder([id2, id1])` — verify `pinnedCards` returns cards in the new order
- [ ] Call `clearAll()` — verify `cards` is empty and `cardCount` is 0
- [ ] Call `serialize()` with cards pinned — verify output matches `[Context: N items pinned]\n\n--- type: title ---\n{content}` format
- [ ] Call `serialize()` with no cards — verify it returns an empty string
- [ ] Run `npm run typecheck` — compiles cleanly with no errors in the new store file

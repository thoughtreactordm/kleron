# Context card improvements: auto-dismiss toggle, quick actions, image paste

**Branch:** `m3/p4-context-cards`
**Card:** https://www.notion.so/352735a359b2817da43dd00e4af8ccfe
**Phase:** P4: Response Parsing & Context

## Summary

Wire the existing `autoDismissOnSend` setting into the submit flow and add a quick toggle in the context card strip, add hover quick-action buttons on each card chip, and support clipboard image paste as a new `image` context card type with vision-aware serialization.

- **Auto-dismiss toggle** — Added a toggle button in the context card strip header that reads/writes `contextCards.autoDismissOnSend` immediately. Wired `contextCardsStore.clearAll()` in `Chat.vue`'s `onSubmit` so cards are cleared after send when the setting is enabled.
- **Quick action buttons** — Added a hover action bar on each `ContextCardChip` with four buttons (Explain, Test, Refactor, Review). Each button emits an `action` event that bubbles through `ContextCardStrip` → `Chat.vue`, composing `"[verb] the following:\n[card content]"` and submitting it to the active agent.
- **Image paste** — Added a `@paste` handler on the sticky prompt area that detects clipboard images, converts them to data URLs, and creates `image`-type context cards with preview thumbnails. Added `supportsVision` flag to `AgentConfig` and set it on Claude, OpenAI/Codex, and Gemini agents. The `serialize()` function now provides `"[Image attached — model does not support images]"` as a text fallback for non-multimodal agents.

## Files Changed

- `src/shared/contextCards.ts` — Added `image` to `ContextCardType` union
- `src/renderer/src/types/agent.ts` — Added `supportsVision` optional flag to `AgentConfig` interface
- `src/renderer/src/composables/useAgentConfig.ts` — Set `supportsVision: true` on Claude, OpenAI/Codex, and Gemini agent bases
- `src/renderer/src/stores/contextCards.ts` — Added `image` to label map, updated `formatCard` with vision-aware image handling, `serialize()` now accepts `supportsVision` param
- `src/renderer/src/components/chat/ContextCardStrip.vue` — Added auto-dismiss toggle button with tooltip, forwarded `action` event from chips, imported settings store
- `src/renderer/src/components/chat/ContextCardChip.vue` — Added hover quick action bar (Explain/Test/Refactor/Review), added `action` emit, added `image` to icon map, updated `thumbnailUrl` to handle `image` card type
- `src/renderer/src/components/chat/ContextCardPreview.vue` — Added `image` to icon and label maps
- `src/renderer/src/views/Chat.vue` — Added `@paste` handler for clipboard images, `onContextCardAction` handler for quick actions, wired `autoDismissOnSend` in `onSubmit`, passed `supportsVision` to `serialize()`

## Test Plan

- [ ] Add context cards, verify auto-dismiss toggle is visible in the strip and toggles immediately
- [ ] Send a message with cards pinned and auto-dismiss ON — cards should clear after send
- [ ] Send a message with cards pinned and auto-dismiss OFF — cards should remain
- [ ] Hover over a context card chip — quick action buttons (Explain, Test, Refactor, Review) should appear above the chip
- [ ] Click a quick action button — verify the correct prompt is composed and submitted (`[verb] the following:\n[card content]`)
- [ ] Copy an image to clipboard and paste into the chat input area — an image context card with preview thumbnail should appear in the strip
- [ ] Send a message with an image card pinned using a Claude/OpenAI/Gemini agent — image context included with `[Image: filename]` marker
- [ ] Send a message with an image card pinned using a non-vision agent (Ollama/Pi) — text fallback `[Image attached — model does not support images]` should appear in the serialized prompt

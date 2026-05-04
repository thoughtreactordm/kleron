# Add copy and retry buttons to chat messages

**Branch:** `m3/p3-copy-retry`
**Card:** https://www.notion.so/352735a359b281cf86d4f92df0a0c813
**Phase:** P3: Diff Cards & Actions

## Summary

Adds clipboard copy and retry affordances to assistant messages in the chat panel, giving users one-click access to message text, individual code block content, and the ability to re-run the last turn.

- **Message copy button** — Hover-revealed button at the top-right of each assistant message copies the full message text to the clipboard; icon swaps to a check for brief feedback, then resets.
- **Code block copy buttons** — Injected by the Shiki markdown renderer into each fenced code block at render time; copies only that block's raw content independent of the message copy button.
- **Retry button** — Visible only on the last assistant message; calls `removeLastTurn()` on the chat store (which splices both the assistant and preceding user messages and clears the session ID), restores the user message text to the input, and re-submits via the existing `onSubmit` path. Disabled while the agent is streaming.
- **Diff handling improvement** — Refined how the markdown renderer processes diff-syntax code blocks to avoid display artifacts when retry produces a fresh response.

## Files Changed

- `src/renderer/src/components/chat/ChatMessageItem.vue` — copy button, retry button, hover state, clipboard feedback, `isLastAssistantMessage` computed
- `src/renderer/src/stores/chat.ts` — `removeLastTurn()` action: splices last assistant + user messages, clears active session ID, returns user message text
- `src/renderer/src/utils/markdown.ts` — injects per-block copy buttons into rendered HTML at Shiki post-process step; improved diff block handling
- `src/renderer/src/views/Chat.vue` — retry handler: calls `removeLastTurn`, restores input value, calls `onSubmit`

## Test Plan

- [ ] Hover over an assistant message — copy button appears at top-right; move cursor away — button hides
- [ ] Click the message copy button — full message text is on the clipboard; icon briefly shows a checkmark then reverts
- [ ] Hover over a fenced code block inside a message — copy button appears at top-right of the block
- [ ] Click the code block copy button — only that block's content is copied (not the whole message)
- [ ] Retry button is visible only on the last assistant message, not on earlier ones
- [ ] Click retry — the preceding user message is re-sent, the old assistant response is replaced by the new one
- [ ] While the agent is streaming, the retry button is disabled and non-interactive

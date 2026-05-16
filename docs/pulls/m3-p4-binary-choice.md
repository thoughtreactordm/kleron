# Build binary choice detection parser and button UI

**Branch:** `m3/p4-binary-choice`
**Card:** https://www.notion.so/352735a359b281ceb849ebad3ca66b9f
**Phase:** P4: Response Parsing & Context

## Summary

Add binary yes/no choice detection to agent messages with a compact button pair UI that auto-sends the response on click.

- **Parser utility** — `extractBinaryChoice(text)` detects closed yes/no questions using linguistic heuristics: any question starting with an auxiliary verb (do/does/is/are/can/could/will/would/should/shall/has/have/had/may/might) and ending with `?`. Rejects open-ended wh-questions, simple "X or Y?" alternatives (but allows compound-clause ", or..." which is still binary), code blocks, and deeply indented lines.
- **Type system** — Added `binary-choice` variant to `ChatMessagePart` with `selectedKey?: 'yes' | 'no'` for tracking user selection state.
- **Store wiring** — `injectBinaryChoicePart(msg)` runs after MCQ injection in `completeAgentMessage`. Skips if MCQ already detected. Completely independent code path from MCQ — no shared functions.
- **Button UI** — Compact horizontal Yes/No button pair rendered in the segment flow alongside MCQ and diff cards. Selected button highlights with primary color; unselected fades. Disabled during streaming or after selection.
- **Submission** — Clicking a button sets `selectedKey`, fills the input with "yes" or "no", and calls `onSubmit()` to send immediately.

## Files Changed

- `src/renderer/src/utils/extractBinaryChoice.ts` — New parser utility with closed-question detection, code block stripping, and "or" heuristics
- `src/renderer/src/types/chat.ts` — Added `binary-choice` variant to `ChatMessagePart` union type
- `src/renderer/src/stores/chat.ts` — Import parser, add `injectBinaryChoicePart` function, call it in `completeAgentMessage`, handle in `buildFlatContent`
- `src/renderer/src/components/chat/ChatMessageItem.vue` — Added `BinaryChoicePart` type, `binary-choice` segment kind, button template, and `onBinaryChoice` emit handler
- `src/renderer/src/views/Chat.vue` — Added `@select-binary-choice` event binding and `submitBinaryChoice` handler

## Test Plan

- [ ] Binary choice buttons appear for "Should I..." and "(yes/no)" patterns
- [ ] Binary choice buttons appear for other closed questions (e.g. "Do you think...", "Is this correct?", "Can I proceed?")
- [ ] Buttons do NOT trigger for code examples containing yes/no (fenced code blocks)
- [ ] Buttons do NOT trigger for non-question text (no `?`, or starts with wh-word)
- [ ] Buttons do NOT trigger for "X or Y?" alternative questions
- [ ] Buttons DO trigger for compound "..., or does it...?" questions
- [ ] Clicking a button sends the response immediately
- [ ] Selected button highlights, other button fades after selection
- [ ] Buttons disabled while agent is streaming
- [ ] No interference with existing MCQ extraction

# Build skill suggestion parser and SkillSuggestionBar component

**Branch:** `m3/p4-skill-suggestions`
**Card:** https://www.notion.so/352735a359b2816d9795ed7be8336f04
**Phase:** P4: Response Parsing & Context

## Summary

Adds a parser that detects valid skill references in agent responses and a UI bar that surfaces them as clickable action buttons above the prompt input.

- **`extractSkillSuggestions` parser** — Scans agent response text for `/<skill>` and `/<skill>:<subskill>` patterns, strips fenced code blocks to avoid false positives, validates each match against the registered slash-commands list, and deduplicates. Inline backtick-wrapped references (`` `/task-review` ``) are unwrapped rather than deleted so the regex still matches.
- **`SkillSuggestionBar.vue` component** — Renders a row of action buttons (icon + skill name) above the chat prompt with enter/leave transitions. Emits a `run` event on click; auto-hides via `v-if` when no suggestions are active.
- **Store integration (`chat.ts`)** — Tracks `activeSkillSuggestions` ref, calls `updateSkillSuggestions` on foreground agent message completion, clears on user-typed messages. A `preserveSkillSuggestions` flag prevents clearing when a skill button is clicked so remaining suggestions stay visible.
- **Chat.vue wiring** — Places `SkillSuggestionBar` directly above `UChatPrompt`, binds suggestions from the store, and implements `onSkillSuggestionRun` which sets the preserve flag then submits the skill command as input.

## Files Changed

- `src/renderer/src/utils/extractSkillSuggestions.ts` — New file: parser function and `SkillSuggestion` interface
- `src/renderer/src/components/chat/SkillSuggestionBar.vue` — New file: suggestion button bar component
- `src/renderer/src/stores/chat.ts` — Added skill suggestion state, update/clear/preserve logic, exposed in store return
- `src/renderer/src/views/Chat.vue` — Imported SkillSuggestionBar, placed above prompt, added run handler with preserve flag

## Test Plan

- [ ] Send a message that triggers an agent response mentioning registered skills (e.g. `/task-review`, `/gsd:help`) — verify buttons appear above the prompt
- [ ] Verify patterns inside fenced code blocks (``` /skill ```) do NOT produce suggestion buttons
- [ ] Verify random `/paths` or `/file.txt` patterns that aren't registered skills do NOT produce buttons
- [ ] After suggestions appear, type and submit a manual message — verify the bar disappears
- [ ] Click one skill button — verify it runs (text submitted to agent) and the remaining skill buttons stay visible
- [ ] When no suggestions are active (agent response has no skill patterns) — verify the bar is hidden

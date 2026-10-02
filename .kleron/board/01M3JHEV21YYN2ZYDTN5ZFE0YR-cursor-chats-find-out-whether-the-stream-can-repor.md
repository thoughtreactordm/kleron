---
taskId: 01M3JHEV21YYN2ZYDTN5ZFE0YR
title: >-
  Cursor chats: find out whether the stream can report usage, and say so when it
  can't
status: triage
priority: low
labels:
  - ctx
  - usage-hud
  - cursor
triageKind: suggestion
dependsOn:
  - 01M3JHD62G2Y70S2C02WV7ACF0
order: 12
created: '2026-09-27T22:58:32.623Z'
updated: '2026-09-27T22:58:32.623Z'
---
Card C7 of the ctx + plan usage review (2026-09-27). The review's proposed cards C1–C6 didn't cover finding F8; this card does. Sibling cards: C1 = 01M3JHD62G…, C2 = 01M3JHD7GG…, C3 = 01M3JHD90N…, C4 = 01M3JHDACT…, C5 = 01M3JHDBSX…, C6 = 01M3JHDCYV….

Depends on: C1 (01M3JHD62G2Y70S2C02WV7ACF0), because if Cursor turns out to send usage, the Claude path covers it only once C1's per-block dedupe (F1) is fixed.

## Why
Cursor chats show only session lifetime and turn count in the HUD: no tokens, cache, cost or ctx bar. Nobody has checked whether Cursor's CLI can report usage at all, so today the HUD silently renders less for Cursor with no explanation.

## Findings covered
### F8. Cursor: stream carries no usage or cost (medium, CONFIRMED absence)

What happens. Cursor runs through `AgentParser` with `usageSource: 'cursor'` (`1567-1576`) via `agent -p --output-format stream-json` per turn (`cursor/session.ts:96-100`). The Cursor fixture (`StreamParserService.cursor.test.ts`) has no `usage` on any frame and no cost on `result`; the parser's Cursor branches (`1009-1088`) handle tool calls and thinking only. The HUD therefore shows lifetime and turn count only (if Cursor emits `system/init` per turn; it does in the fixture shape). Whether Cursor's CLI can be asked for usage is PLAUSIBLE unknown. F1 applies to Cursor too if it ever emits per-block `assistant` frames with usage.

Fix direction. Probe one real Cursor stream for `usage`/cost fields; if absent, the plan-usage popover is the only source and the ctx block should say so rather than render nothing. If present, the Claude path covers it once F1 is fixed.

(Line numbers refer to `src/main/services/StreamParserService.ts` and `src/main/adapters/cursor/session.ts` on branch `feat/provider-usage`.)

## Scope
1. Capture one real multi-turn Cursor stream (`agent -p --output-format stream-json`, including a tool call) and save it as a test fixture next to `StreamParserService.cursor.test.ts`. Check every frame for `usage`, token counts, cost, or model/context-window fields, and check whether Cursor's CLI has a flag or setting that adds them.
2. If usage exists: map it through the existing `AgentParser` usage path (no Cursor-specific HUD code), and add parser tests on the real fixture.
3. If it doesn't: when a conversation's brand emits no usage, the HUD shows a short muted note in the ctx slot (e.g. "no token usage from Cursor"), so the missing figures read as a provider limit and not a bug. Plan usage (Cursor's monthly requests) still shows via the provider usage bar.

## Files
- `src/main/services/StreamParserService.ts` (Cursor branches around `1009-1088`, usage source `1567-1576`)
- `src/main/adapters/cursor/session.ts` (`96-100`, how the CLI is invoked)
- `src/main/services/__tests__/StreamParserService.cursor.test.ts` and a new real-capture fixture
- `src/renderer/src/components/chat/ChatUsageHUD.vue` (only if the "no usage" note is needed)

## Acceptance
- [ ] A real Cursor stream capture is committed as a fixture, and the card records whether it carries usage or cost.
- [ ] If it does: tokens, cache, cost and the ctx bar show for Cursor chats, with parser tests on the real capture.
- [ ] If it doesn't: Cursor chats show a short note in place of the empty ctx figures, and the monthly-requests bar still works.
- [ ] No Cursor-only logic in the HUD beyond the shared "brand reports no usage" note.

## Test plan
- Parser test against the real Cursor fixture: assert exactly which usage fields are (or are not) produced.
- Hands-on: a Cursor chat in a packaged build, two turns with one tool call; compare the HUD against the capture.

## Open questions
- Does Cursor's `agent -p --output-format stream-json` ever carry usage or cost? (Review open question 7.)

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).

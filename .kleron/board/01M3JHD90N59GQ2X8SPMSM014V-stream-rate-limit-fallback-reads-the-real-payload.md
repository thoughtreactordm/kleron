---
taskId: 01M3JHD90N59GQ2X8SPMSM014V
title: Stream rate-limit fallback reads the real payload (unifiedWindows)
status: in-review
priority: high
labels:
  - usage-hud
  - claude
  - quick-win
  - WS11-9
triageKind: bug
order: 8
created: '2026-09-27T22:57:41.376Z'
updated: '2026-09-28T00:50:43.874Z'
---
Card C3 of the ctx + plan usage review (2026-09-27). Sibling cards: C1 = 01M3JHD62G…, C2 = 01M3JHD7GG…, C4 = 01M3JHDACT…, C5 = 01M3JHDBSX…, C6 = 01M3JHDCYV….

## Why
F2, F13. The feature's own fallback bar shows 0% against this CLI.

The stream parser looks for rate limit utilization under `percentUsed`, but modern Claude CLI emits utilization inside `unifiedWindows.*.utilization`. Consequently, fallback rate limit indicators in the HUD report 0% even under heavy usage, and rate-limit pills do not expire correctly when triggered by weekly events.

## Findings covered

### F2: `rate_limit_event` percent read from `percentUsed`; current CLI sends `unifiedWindows.*.utilization`

- **Severity**: high
- **Status**: CONFIRMED
- **Brand(s)**: Claude
- **File:line**: `src/main/services/StreamParserService.ts:926-948`; `src/renderer/src/components/chat/ChatUsageHUD.vue:414-439`

What happens. The parser reads `info.percentUsed` and `info.resetsAt`, keyed by `info.rateLimitType`:

```ts
if (isFiveHour) {
  if (typeof info.resetsAt === 'number') this.fiveHourResetsAt = info.resetsAt
  if (typeof info.percentUsed === 'number') this.fiveHourPercentUsed = info.percentUsed
}
```

The real event (capture line 2) has no `percentUsed`. It has `rateLimitType: "five_hour"`, `resetsAt`, and `unifiedWindows: { five_hour: { utilization: 0.78, resetsAt }, seven_day: { utilization: 0.68, resetsAt } }`. So `fiveHourResetsAt` is set, `fiveHourPercentUsed` stays undefined, and the seven-day window is never captured from the stream because it arrives inside the same event rather than as a separate `rateLimitType: 'seven_day'` event. The new test (`StreamParserService.rateLimit.test.ts`) encodes only the `percentUsed` shape, so it passes against a shape this CLI does not send.

Failure scenario. Provider poll not yet landed, disabled, or failed (`ChatUsageHUD.vue:441-446` falls back to `streamWindows`). `streamWindows` pushes a Session window because `fiveHourResetsAt != null`, with `percentUsed: s.fiveHourPercentUsed ?? 0`. The HUD draws "Session 0%" with a live countdown while the account is actually at 78%. The `isOverPacing` marker and colour thresholds are all computed from 0.

Cross-over. This is the same data `claudeUsage.ts` fetches from the OAuth usage endpoint. Reading `unifiedWindows` makes the stream a real fallback (and a free per-turn refresh) instead of a decoy.

Fix direction. Read `unifiedWindows` when present (utilization is a 0..1 fraction; multiply by 100), fall back to `percentUsed` for older CLIs, and carry any further keys (model-scoped `seven_day_*`) through the same humanizer `claudeUsage.ts` already has (`KNOWN_WINDOWS`, `140-158`).

Verify. Add the capture's line 2 verbatim to the rate-limit test and assert `fiveHourPercentUsed === 78` and `sevenDayPercentUsed === 68` from a single event. Keep the existing `percentUsed` cases.

### F13: Rate-limit pill expires on the five-hour reset even when the status came from a weekly event

- **Severity**: low
- **Status**: CONFIRMED
- **Brand(s)**: Claude
- **File:line**: `src/renderer/src/components/chat/ChatUsageHUD.vue:585-594`; `StreamParserService.ts:952-954`

`rateLimitStatus` is set from any `rate_limit_event` (`952-954`), including weekly ones, and never cleared. The pill hides only when `fiveHourResetsAt` has passed (`ChatUsageHUD.vue:588`). A weekly `rate_limited` shows the pill until the five-hour reset and then disappears while still limited; if the only event seen was weekly, `fiveHourResetsAt` is undefined, the check at `588` short-circuits, and the pill never expires at all. A five-hour limit that was later lifted by an `allowed` event does clear (status is overwritten), so this is mostly the weekly case. Fix alongside F2: carry the window type with the status and expire on that window's reset.

## Scope
`StreamParserService.ts:925-956`; `ChatUsageHUD.vue:414-439`, `585-594`; `StreamParserService.rateLimit.test.ts`.

## Files
- `src/main/services/StreamParserService.ts:925-956` (rate_limit_event parsing and unifiedWindows / percentUsed extraction)
- `src/renderer/src/components/chat/ChatUsageHUD.vue:414-439`, `585-594` (streamWindows fallback mapping and rate-limit pill expiry)
- `src/main/services/StreamParserService.rateLimit.test.ts` (rate limit unit test suite)
- `src/main/services/usage/claudeUsage.ts:140-158` (KNOWN_WINDOWS map)
- `src/shared/providerUsage.ts` (destination for shared KNOWN_WINDOWS map)

## Acceptance
- [ ] `unifiedWindows.five_hour.utilization` and `.seven_day.utilization` populate both windows from one event; `percentUsed` still works for older CLIs.
- [ ] Model-scoped keys (`seven_day_opus`, `seven_day_sonnet`, ...) pass through to the HUD with the labels from `claudeUsage.ts` `KNOWN_WINDOWS` (move that map to `src/shared/providerUsage.ts`).
- [ ] The rate-limit pill expires on the reset of the window whose event set the status.
- [ ] The fixture uses capture line 2 verbatim.

## Test plan
Add capture line 2 verbatim to `StreamParserService.rateLimit.test.ts` and assert `fiveHourPercentUsed === 78` and `sevenDayPercentUsed === 68` from a single event. Keep existing `percentUsed` cases.

## Open questions
1. Which Claude CLI version produced the 2026-09-17 capture, and does the `percentUsed` shape in the current test exist on any version Kleron supports? (Decides whether C3 (01M3JHD90N…) needs both shapes.)

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).

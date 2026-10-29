---
taskId: 01M5ZS7PBHT95HCVYYDBTR8CC6
title: >-
  Tell Familiar… bar: prompt on top of the feed, @run and @mandate scoping,
  palette entry and shortcut
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - p2.5
workstream: WS31
workstreamId: WS31-37
dependsOn:
  - 01M5ZS75KEPPSB358PHFZEQ4GM
  - 01M5ZS60FZBNJYRWBZ1T2TXT5C
effort: medium
order: 182
created: '2026-10-27T22:55:58.318Z'
updated: '2026-10-29T01:05:28.990Z'
---
**Goal:** The one place you talk to Familiar. Spec: [[spec-familiar-summary]] S8, §4.5.

### Scope
- **Bar** at the top of the Summary feed: `UChatPrompt` (check it in the Nuxt UI MCP first), or `UTextarea` plus a send `UButton`.
  - Typing `@` suggests runs (goal label plus state) and mandates. The chosen scope shows as a removable chip, and only one scope is allowed.
  - Send calls `familiar:supervise`. While the supervisor turn runs, show its progress on its pending steer card. Don't block the bar.
  - Failures go through `notifyError` with a next step: the mandate is paused, the cap is spent, or Familiar is off.
- **Entry points:**
  - A **Steer…** action on run cards and in the run detail opens the bar pre-scoped to that run. This replaces the test-only action from the steering-plumbing card.
  - Palette: **Familiar: Tell Familiar…**, which focuses the bar and opens the panel if needed.
  - A shortcut in `src/shared/shortcuts.ts`, listed in the shortcut settings, with no collisions.
- Nuxt UI only. No scoped CSS.

### Verify
- Scoped and unscoped prompts reach the supervisor with the right scope.
- The palette entry and shortcut open and focus the bar from anywhere.
- Error paths show actionable toasts.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.

---
taskId: 01KYTGDNWVXF6PNC71YF23M38J
title: 'Preview input dispatch: click, type, scroll'
status: in-review
priority: medium
labels:
  - main
  - preview
  - mcp
  - cdp
workstream: WS18
workstreamId: WS18-4
dependsOn:
  - 01KYTGD1EDPTC6H4Z1RC0DRSJZ
effort: medium
order: 3
created: '2026-07-30T21:55:52.346Z'
updated: '2026-09-03T23:14:35.466Z'
---
**Agent:** _tbd_ (effort: medium) · the agent can look; now let it reach a state it can't get to by URL alone.

**Goal:** An agent can click, type and scroll in the preview — enough to open a modal, fill a form, or reach a state that only exists after interaction — and verify the result via the readback tools.

### Scope
- **Tools**: `kleron_preview_click({ selector })`, `kleron_preview_type({ selector, text, submit? })`, `kleron_preview_scroll({ selector? | to })`.
- **New CDP surface.** `cdp-wrappers.ts` currently wraps DOM / CSS / Accessibility / Runtime / Page but **not `Input`** (verified). Add `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent` wrappers there, alongside the existing ones — not inline in a tool handler.
  - Real input events, not `element.click()` via `Runtime.evaluate`. Synthetic DOM clicks skip pointer/focus behavior and produce false passes on exactly the interactions worth testing.
- **Selector → coordinates**: resolve the selector, use `DOM.getBoxModel` (already used by `screenshot()` at `:330`) for the center point, and dispatch there. Fail clearly when the selector matches nothing, matches many, or is off-screen — "clicked nothing successfully" is the worst possible outcome.
- **Scroll into view first** for an off-screen target, then dispatch.
- **`submit?`** on type dispatches Enter, since form-then-submit is the common case and two round-trips for it is wasteful.
- **Post-action settle**: return after a bounded wait for DOM mutation / network idle, so an agent screenshotting immediately afterward sees the result rather than the pre-click frame. Same mechanism as the navigation card's wait-for-ready — share it.
- **Approval is stricter here than for readback.** Input mutates the user's running app, which can hit real APIs and real data. Whatever the spec decided for session-scoped grants, input needs its own explicit opt-in, and the "agent is driving" indicator must be visible while it happens.
- `Input.insertText` vs per-key dispatch: per-key is more faithful for anything listening on keydown; `insertText` is faster. Support both if the difference bites, but default to faithful.

### Verify
- Agent clicks a button that opens a modal → modal is open, confirmed by a follow-up screenshot.
- Agent fills a two-field form with `submit: true` → the app receives the submit, not just the values.
- Selector matching nothing / matching many → distinct, actionable errors; nothing is clicked.
- Off-screen element → scrolled into view and clicked.
- A React/Vue controlled input receives the typed value in component state, not just the DOM (this is where synthetic events fail).
- The "agent is driving" indicator is visible for the duration.
- `npm run lint && npm run typecheck`.

### Spec alignment ([[spec-agent-driven-preview]] §3.2, §3.4, §4, §8, §9, §10)
- **Tier:** input (default OFF via `agents.preview.allowInput`). Requires its **own** `gatePreview('input', …)` grant — an observe grant never authorizes input. Tool not advertised when the setting is off.
- **New CDP surface:** add `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` wrappers to `cdp-wrappers.ts` (the `Input` domain is unwrapped today — verified). Real events, not `element.click()` via evaluate.
- **Shared settle (§3.4):** reuse the navigation card's wait-for-ready as the post-action settle — do not build a second mechanism; there is no `kleron_preview_wait_stable` tool.
- **Feedback (§10):** the "agent is driving" indicator must be live for the duration, and each action pulses the target (reuse `highlight()` on the resolved node before dispatch).
- **Curated:** none — input is never handed to the smallest/least-steerable models by default.

### Lifecycle / sign-off
Depends on the readback card — input without readback is an agent acting blind. Branch `ws18/preview-input`. Push → in-review.

---
taskId: 01KYTGE904F0Z42DXWEYCQ3QA6
title: Agent self-review loop over the preview
status: in-review
priority: medium
labels:
  - main
  - preview
  - mcp
  - agents
  - ouro
workstream: WS18
workstreamId: WS18-5
workstreamDependsOn:
  - WS13
dependsOn:
  - 01KYTGDNWVXF6PNC71YF23M38J
effort: medium
order: 4
created: '2026-07-30T21:56:11.907Z'
updated: '2026-09-03T23:35:39.393Z'
---
**Agent:** _tbd_ (effort: medium) · the payoff card — tools existing is not the same as agents using them.

**Goal:** "Change the button, then check it looks right" actually happens: the agent edits, waits for HMR, screenshots, evaluates, and iterates — without the user prompting each step.

### Scope
- **Discoverability is the whole problem.** Tools that exist but are never invoked deliver nothing. [[claude-ignores-mcp-tool-descriptions]] is directly on point: Opus ignores MCP tool descriptions and needs system-prompt steering, while Codex obeys descriptions fine.
  - **The lever already exists — use it, don't build a second one.** The Runtime Adapter ships a **Claude Steer Strength** setting whose own description states the case exactly: "Claude ignores tool descriptions, so this system-prompt steer is the real lever" (`SettingsRuntimeAdapter.vue:92-93`). Extend that steer to cover preview verification rather than adding a parallel prompt-injection path.
  - Kleron also already does card-aware MCP nudges for the kanban lifecycle ([[kanban-lifecycle-mcp-reinforcement]]), and `kleronTools.ts` has the machinery — `nudgeBlocks()` (`:324`), `lifecycleNudge()` (`:265`), `professorNudge()` (`:299`). A **preview nudge** — "a preview is running at <url>; you can screenshot it to verify" — belongs in that family, injected only when a session is live.
- **Dev-server timing.** After a file edit, HMR needs a moment. The agent screenshotting immediately gets the old frame and "verifies" the wrong thing. Either the screenshot tool waits for a settle signal (shared with the navigation card's wait-for-ready) or a `kleron_preview_wait_stable` exists. Prefer the former — one fewer tool for the model to get wrong.
- **Ouro integration** (WS13): a preview-check step is a natural loop guard — "screenshot, judge, continue or escalate" is exactly the hybrid guard model Ouro already implements. Wire preview verification as an available guard/executor step if it falls out cheaply; note it as a follow-up if it doesn't.
- **Failure honesty.** When the agent can't verify (no session, HMR stalled, dev server crashed, Runtime Adapter disabled), it must say so rather than assert success. A confidently wrong "looks good" is worse than no verification at all — build the tool errors to make that hard.
- Document the intended loop in `[[spec-agent-driven-preview]]` so it's a designed workflow rather than emergent behavior.

### Verify
- End to end, per brand: "make the primary button green and check it worked" → the agent edits, waits, screenshots, and reports on what it actually saw.
  - Test **Claude, Codex and Cursor** (full MCP registry) and — if the spec put preview tools in the curated set — at least one **http-agentic** model, since that path sees a different, smaller menu.
  - Record which brands do it unprompted and which need steering; the result of that experiment is a deliverable of this card, and it is what tunes the steer setting.
- Introduce a deliberate visual bug → the agent notices it in the screenshot and corrects.
- Kill the dev server mid-loop → the agent reports it can't verify, rather than claiming success.
- Edit → screenshot with no wait → confirm the settle mechanism prevents a stale frame.
- Turn the Runtime Adapter off (`agents.mcp.enabled`) → no preview tools advertised, no nudge injected, no broken half-state.
- `npm run lint && npm run typecheck`.

### Spec alignment ([[spec-agent-driven-preview]] §3.4, §10, §13)
- **Settle, not a new tool:** the stale-frame fix is the shared wait-for-ready folded into `navigate`/`reload`/input + `screenshot` (§3.4) — no `kleron_preview_wait_stable`.
- **Nudge + steer (§10):** the preview discoverability nudge rides the existing `nudgeBlocks()`/`lifecycleNudge()` family and the Runtime Adapter's **Claude Steer Strength** setting — inject only when a session is live; do not add a parallel prompt-injection path.
- **Curated caveat:** the http-agentic look loop is `navigate + current + snapshot + console` (§9) — a vision-less local model verifies via `snapshot`, not screenshot. Frame the per-brand experiment accordingly.
- **Ouro guard (§13):** wire a "screenshot/snapshot → judge → continue/escalate" preview step as a first-class guard only if it falls out cheaply; otherwise a noted follow-up.

### Lifecycle / sign-off
Depends on the input card. Related to WS13 (Ouro). Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws18/preview-self-review`. Push → in-review.

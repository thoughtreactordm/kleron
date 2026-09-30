---
taskId: 01M3JXN1BS5RCQYKRBKKVRCEBK
title: >-
  Antigravity: an exhausted quota leaves the turn spinning; Kleron ignores the
  server's RESOURCE_EXHAUSTED steps and nudges instead
status: in-review
priority: high
labels:
  - bug
  - antigravity
  - cascade
  - quota
  - error-handling
triageKind: bug
order: 14
created: '2026-09-28T02:31:38.594Z'
updated: '2026-09-28T02:56:19.755Z'
---
Found live 2026-09-27 22:26–22:30 local (B7, `feat/provider-usage` 15b2bd72; the protocol code is the same on `0-24-0-integration`). Gemini's 5-hour quota was at 100% (Antigravity: "Baseline model quota reached … will refresh 10:40:01 PM"). Sending `hi` in a new Gemini 3.8 Flash (High) chat left the turn on "Greasing the gears…" with no error.

### What the server actually reported
`GetCascadeTrajectorySteps` for the cascade (`f52e5f7e-b12a-474c-a109-aeef8c3997b6`), captured live to `docs/plans/usage-port/getcascadetrajectorysteps.json` (gitignored):

- #0, #1: `CORTEX_STEP_TYPE_USER_INPUT` (warm-up, then the user's `hi`), `DONE`.
- #2–#8: seven `CORTEX_STEP_TYPE_ERROR_MESSAGE`, each `CORTEX_STEP_STATUS_DONE`, with
  `errorMessage.error.shortError` = `API error (attempt N): RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13m27s.` and an `errorId`. No `shouldShowUser`/`shouldShowModel` flags.
- The server retries by itself with growing backoff: attempts at 02:26:33, :37, :43, :56, 02:27:22, 02:28:03, 02:30:10 UTC. The turn never ends on its own before the quota resets.

### What Kleron did
Kleron log (`C:\temp\kleron-qa-profiles\b7-usage\logs\diagnostics.jsonl`): `warmup-done` at 22:26:31, then nothing until `stall-nudge` (idleMs 90014, attempt 1) at 22:29:33.

- `AntigravityCascadeProtocol.ts:675-688`: an `ERROR_MESSAGE` step is surfaced only when `errorMessage.shouldShowUser` is set, and then only as a non-fatal `error` event. These steps have no flags, so all seven were dropped silently.
- The stall watchdog (`cascadeStallWatchdog.ts`, `DEFAULT_MAX_STALL_NUDGES = 1`; protocol `:1103-1139`) saw 90 s without a step and **sent `STALL_NUDGE_TEXT` ("…Continue the task from where you left off.") into the cascade** (`:1122-1126`). That is an extra user message queued behind a quota error: once the quota resets, the model gets `hi` plus the nudge. Each new error step also counts as progress, so the watchdog can go a long time before giving up.
- Result: the chat spins until the quota resets (up to 5 hours on the session window, days on the weekly one), the user sees no reason, and the session stays connected the whole time.

### Fix direction
1. In the step mapper, treat an `ERROR_MESSAGE` whose `shortError`/`userErrorMessage`/`fullError` contains `RESOURCE_EXHAUSTED` or `code 429` (quota) as **fatal**, regardless of `shouldShowUser`: emit one `error` event with a readable message ("Gemini quota reached for this plan. Resets in 13m27s." using the server's own "Resets in …" text), then cancel the invocation (`cancelInvocation`) so the server stops retrying, and end the turn.
2. Don't stall-nudge while the newest step is a retrying `ERROR_MESSAGE`: a nudge can't help a quota or rate error, and it queues a stray message.
3. Optional: log `quota-exhausted` with the reset time, and refresh the provider usage snapshot so the HUD's Session bar and warning match.
4. Keep other `ERROR_MESSAGE` handling as is (the `shouldShowUser` rule still applies to non-quota errors).

### Acceptance
- [ ] With the quota exhausted, a new Gemini chat's first message ends within a few seconds with the quota message and its reset time; no spinner, no nudge.
- [ ] The server stops retrying after the turn ends (no further ERROR_MESSAGE steps in the cascade).
- [ ] After the quota resets, the next message in the same chat works normally and the stray nudge text is not in the history.
- [ ] Unit tests with the fake Cascade client: quota ERROR_MESSAGE → fatal error + cancel; a non-quota ERROR_MESSAGE without shouldShowUser is still ignored; no stall nudge after a quota error.

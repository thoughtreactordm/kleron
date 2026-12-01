---
taskId: 01M8QD1HZ4BFVQ7Y8DGG2DW6BK
title: >-
  Providers: brand pages with an Account row first, timeouts in seconds, notes
  as one muted line
status: in-review
priority: medium
labels:
  - settings
  - providers
workstream: WS45
workstreamId: WS45-17
dependsOn:
  - 01M8QD1B5VV37MVA1NNTCYF12G
order: 9
created: '2026-11-30T23:36:04.323Z'
updated: '2026-12-01T03:42:14.446Z'
---
Implements `spec-settings-providers` **PR7, PR8, PR11, PR12**, with the per-brand contents taken from § 3 of the spec.

**Scope**
- Every brand page starts with an Account row: fix button, `StatusDot` and Re-check. "Sign in with" moves up beside it (PR7). Anthropic's Console key goes under Claude's "API credits".
- Brand pages: Claude, Codex, Cursor, Antigravity, Kiro, OpenRouter and Vercel AI Gateway (PR8). Reuse `SecretInput`, `useSignInAlerts`, `useAntigravityModels` and `runLogin`. Don't duplicate the sign-in logic. Keep the existing `antigravity.apiAuth` behaviour and `agyDelegateSignIn()` gating (already shipped).
- `*.turnTimeoutMs` are shown and edited in seconds with `UInputNumber` (30–600, step 10). Every numeric field on these pages uses `UInputNumber` (PR11).
- Notes are one muted line at the bottom of the page. Doc-status warnings stay a `UAlert`, as on Antigravity (PR12).
- Labels: use the `metadata.ts` labels, and update the metadata wherever the spec's wording differs, so search matches what's on screen.
- Spec gaps (Kiro sign-in probe, the Gemini API key setting name): use what exists today. If a gap blocks you, call `kleron_task_blocked`. Don't invent new settings keys.

**Done when:** every brand's settings are reachable only from its brand page, nothing is left orphaned from the old tabs, and every timeout shows in seconds. Lint, typecheck and tests pass.

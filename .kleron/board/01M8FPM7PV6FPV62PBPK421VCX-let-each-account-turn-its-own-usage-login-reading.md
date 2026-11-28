---
taskId: 01M8FPM7PV6FPV62PBPK421VCX
title: Let each account turn its own usage login reading on or off
status: in-review
priority: medium
labels:
  - usage
  - privacy
workstream: WS40
workstreamId: WS40-13
order: 2
created: '2026-11-27T23:49:38.133Z'
updated: '2026-11-28T00:02:47.772Z'
---
## Why

`usage.readCliLogins` is one switch for every brand whose plan usage reads a CLI login: Claude (the token goes to `api.anthropic.com/api/oauth/usage`), Codex (`chatgpt.com/backend-api/wham/usage`) and Antigravity (`agy -p /usage`). A user who doesn't want Kleron touching their Claude login, but does want Codex and Antigravity figures, can only turn all three off. This follows from the provider terms audit's P1 usage-reader items (`docs/provider-terms-audit.md` §3.2, §4.2).

## Scope

- Replace `usage.readCliLogins` with one boolean per brand: `usage.readLogin.claude`, `usage.readLogin.codex`, `usage.readLogin.antigravity`, each `tier: 'ungated'` (privacy control).
- Migrate: a saved `usage.readCliLogins: false` turns all three off. Then drop the old key.
- ProviderUsageService asks per brand. Turning one off stops only that brand's poller and publishes its `readingOff` snapshot.
- Settings → Accounts: a switch on each of those rows, with a one-line disclosure of what is read and where it goes. The global switch and its disclosure leave Settings → Chat.
- The usage popover's "reading off" button opens Accounts.

## Done when

Turning Claude off leaves Codex and Antigravity polling. Every user who had the old switch off ends up with all three off. Tests cover the per-brand gate and the migration. `npm run lint && npm run typecheck` and the suite pass.

---
taskId: 01M887QBYWD99QSE6K15DPYD7Q
title: 'Usage HUD: real off switch for reading CLI logins, plus disclosure'
status: in-review
priority: medium
labels:
  - privacy
  - credentials
  - usage
workstream: WS38
workstreamId: WS38-5
order: 126
created: '2026-11-25T02:14:31.130Z'
updated: '2026-11-25T02:45:03.033Z'
---
## Problem

To show plan limits, the usage fetchers read the Claude Code OAuth token (`~/.claude/.credentials.json` or the macOS Keychain, `src/main/services/usage/claudeUsage.ts`) and the Codex token (`~/.codex/auth.json`, `codexUsage.ts`). Each sends it to that vendor's own fixed endpoint. It's read-only and never refreshed or stored, which is fine. Two gaps:

1. **No real opt-out.** `chat.hud.providerUsage` only hides the HUD (`ChatUsageHUD.vue:386`). Any turn on a brand still wakes its poller (`ProviderUsageService.ts`), so the tokens are read and sent even with usage turned off.
2. **Impersonation optics.** The requests send `User-Agent: claude-code/<version>` (`claudeUsage.ts:387`) and `codex-cli` (`codexUsage.ts:533`). "A third-party app reads your Claude login and pretends to be the CLI" is the framing a critic would use.

## Scope

- Add a per-brand setting, or one global `usage.readCliLogins` (schema, metadata `tier`, Settings UI). When off, the Claude and Codex fetchers make no file or keychain reads and no HTTP calls. Decide whether to fold `chat.hud.providerUsage` into it or keep both.
- In Settings, next to the toggle, say plainly what's read and where it's sent.
- Decide on the user-agent: keep it if the endpoint requires it (test whether a `Kleron/<version>` UA is accepted). Otherwise send an honest UA. Record the decision in the card.
- Update the Claude/Codex rows of the privacy page (kleron-site `app/pages/privacy.vue`) to mention the switch.

## Acceptance

- With the setting off, no credential-file or keychain reads happen (instrumented or spied in a test), and no requests go to `api.anthropic.com/api/oauth/usage` or `chatgpt.com/backend-api/wham/usage`.
- The HUD shows a clear "usage reading off" state rather than "signed out".

## Decisions (2026-11-24, PR #216)

- **Setting:** one global `usage.readCliLogins` (default on, `tier: 'ungated'`), in Settings → Chat with a plain list of what's read and where it goes. The service gates fetchers marked `readsCliLogin` (Claude, Codex). When it's off, the service never calls them and publishes a `readingOff` snapshot instead.
- **`chat.hud.providerUsage` kept separate.** It's a display-only toggle for every brand, including API-key brands. Folding it in would hide OpenRouter and Vercel balances just to stop reading CLI logins.
- **User agent: honest `Kleron/<version>` for both.** Tested live with one read-only GET per variant:
  - Anthropic's `/api/oauth/usage` returned 200 for `Kleron/0.28.0-rc.5`, for `claude-code/2.1.0` and for Node's default UA, so the CLI UA isn't required.
  - Codex was inconclusive: the local token had expired, and every UA got the same 401.
  - A non-401 refusal on Codex falls back to session logs. Re-test on a live Codex login.
- **Privacy page:** the Claude/Codex rows exist only as uncommitted edits in the kleron-site checkout, and the repo has no remote. The patch is in the PR #216 description for the owner to apply.

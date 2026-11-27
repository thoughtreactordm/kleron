---
taskId: 01M8FMJNA3J1NKMV4Y9YCPCBXA
title: Show Antigravity plan usage from agy /usage on Google sign-in
status: in-review
priority: medium
labels:
  - antigravity
  - usage
workstream: WS40
workstreamId: WS40-12
dependsOn:
  - 01M8ET87QD8NK6QHKFZXK4CSQB
order: 1
created: '2026-11-27T23:13:49.376Z'
updated: '2026-11-27T23:24:18.919Z'
---
## Why

WS40-6 deleted the Cascade usage fetcher, which read plan quota off the IDE language server's private user-status endpoint. Since then, Google subscription users get no plan usage: the bottom-bar meter and the Antigravity row in Accounts are gone. Per-chat token counts and context fill still arrive over ACP.

agy 1.5.18 has a documented, read-only replacement. In print mode, read-only slash commands answer "without starting an agent turn, spending quota, or leaving a conversation behind" (agy changelog). Checked live on 2026-11-27: `num_turns: 0`, all token counts 0, `conversation_id: ""`, exit 0.

## Source

`agy -p "/usage" --output-format json` (`/quota` returns the same) → `command.data.groups[]`:

```json
{ "name": "Gemini Models", "description": "Models within this group: Gemini 4 Neon, …",
  "buckets": [
    { "id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.966, "reset_time": "2026-12-04T15:58:57Z" },
    { "id": "gemini-5h",     "window": "5h",     "remaining_fraction": 0.897, "reset_time": "2026-11-28T01:58:57Z" } ] }
{ "name": "Claude and GPT models", "buckets": [ { "id": "3p-weekly", … "reset_time": "1970-01-01T00:00:00Z" }, … ] }
```

`agy -p "/credits" --output-format json` → `command.data.remaining_credits`, `upgrade_uri`.

## Scope

- A `createAntigravityUsageFetcher` in `src/main/services/usage/`, wired in `providerUsageHost.ts` with source `'cli-command'`, following the Codex/Claude fetchers.
- Run it only when `antigravity.enabled` is on, `agy` is installed (`agyInstalled()`) and `antigravity.apiAuth` is `google`. Never spawn `agy` otherwise. Respect `usage.readCliLogins`.
- Map each group to a shared quota pool (`providerUsage.ts` already models pools): the `5h` bucket is the session window and `weekly` the weekly window. Read a `1970-01-01` reset as "unused, no reset".
- Show remaining AI credits when above 0.
- Add Antigravity back to `PROVIDER_SIGN_IN` as a CLI sign-in (`agy`), so it shows in Accounts.
- Classify failures per `errorStrategy`: not signed in counts as signed-out, a timeout or non-zero exit is transient.

## Out of scope

Gemini API key and Vertex sign-ins (decided 2026-11-27). Those users watch AI Studio and Cloud Console, and agy's `/usage` exits 2 on a key anyway. Show no plan windows for them; don't call Google APIs on the user's credentials.

## Done when

On a Google sign-in, the bottom bar and Accounts show Gemini's 5-hour and weekly remaining, with reset times. Key and Vertex sign-ins never run the command. Tests cover the JSON mapping, the 1970 reset, the auth gating and exit-code handling. `npm run lint && npm run typecheck` and the suite pass.

## Notes (2026-11-27, branch `ws40/agy-usage`, cut from `ws40/delete-cascade`)

- Built in `src/main/services/usage/antigravityUsage.ts`. The real runner was checked against live agy 1.5.18 on a Google sign-in: 4 pooled windows, the 1970 buckets read as 0% with no reset, `/credits` at 0 so no credits line. Each run takes about 1.6 s and leaves nothing in its temp cwd.
- Print mode has no `--disable-telemetry` flag (agy exits 2 on it). The fetcher passes `--print-timeout 15s` instead.
- Guard: if agy ever answers `/usage` or `/credits` with `num_turns > 0` (a release that treats it as a prompt), the fetcher stops for the session.
- Not seen live: the signed-out output. Pointing `HOME` at an empty dir didn't sign agy out, because the login lives outside `HOME`. Detection reuses `isAgySignInFailure`, and only on a non-SUCCESS reply.
- Key and Vertex sign-ins get an `unmetered` snapshot (plan name "Gemini API key" / "Vertex AI"). Accounts shows them as signed in, and the bottom bar skips them.
- Accounts shows Antigravity as not set up while the opt-in is off or `agy` is missing, using the shared `useAntigravityModels().installed` probe.
- The `usage.readCliLogins` label is now "Read CLI Logins for Plan Usage", and its copy covers agy.
- Tried in the running app: switching to the Google sign-in brings in the bottom-bar entry.
- Found while trying it (both fixed on this branch):
  - The Settings status sat on "Checking agy…" because the chat store's `availableAgents` watcher re-ran the catalog read on every failed result, respawning `agy acp` about once a second. A degraded result now stands for 30 s, or until a forced Re-check (ee410f0a).
  - `agy acp` refused the Google sign-in ("Authentication required") because Kleron never sent `authenticate`. It now sends `oauth-personal` with a 15 s timeout. The user approved the reversal of the WS40 rule on 2026-11-27. The live catalog read then returned Google AI Pro with 27 models (5ac0862d). See the update in `spike-agy-acp-probe`.

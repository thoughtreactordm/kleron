---
taskId: 01M6CP8PMXMBSD2NFWXQXGN5FA
title: >-
  Pairing and Settings: bot token, invite link, /pair code, status badge, test
  message, palette entries
status: in-review
priority: medium
labels:
  - familiar
  - connectors
  - discord
  - ui
workstream: WS32
workstreamId: WS32-4
dependsOn:
  - 01M6CP8E2X22BSRD2KN0881ZPH
effort: medium
order: 3
created: '2026-11-01T23:14:13.274Z'
updated: '2026-11-02T00:36:30.264Z'
---
Spec: [[spec-familiar-connectors]] §3.3 (private server note), §3.5, §5.

## Change
- `connectors/pairing.ts`: validate the token (`GET /users/@me`), build the invite URL from the application id (scopes `bot applications.commands`; View Channel, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History), mint a 6-digit code valid for 10 minutes, register `/pair` on the guild the bot is in, and bind `{ guildId, channelId, ownerUserId }` on a matching `/pair code:…`. Reply "Paired with Kleron on *host*".
- Unpair clears the binding and the registered commands. A new token clears the binding.
- IPC for status, pair, unpair and test, added to the existing Familiar IPC, not a new channel family.
- **Settings → Familiar → Chat app** in `SettingsFamiliar.vue`, next to Push, built from Nuxt UI (`USwitch`, `USelect`, `UInput` for the token, `UBadge` for status, `UButton`s): enable, provider (Telegram disabled until WS32-9), token, status badge, Invite bot, Pair (shows the code), Unpair, Send test, detail level with the "not end-to-end encrypted" note, allow-approve, per-event switches, and a hint that ntfy can be turned off once this works.
- **Send test** posts "*Name*: test message" with Approve/Deny no-op buttons that round-trip.
- Command palette: "Familiar: Pair chat app", "Familiar: Send chat app test", "Familiar: Unpair chat app".
- Errors (bad token, missing intent, pairing timeout) via `notifyError` with an Open settings action.

## Acceptance
- From a clean state, a live bot is invited, paired from the owner's private server, and the test message's buttons round-trip.
- A `/pair` from another user or with a wrong or expired code does nothing.
- Lint and typecheck pass.

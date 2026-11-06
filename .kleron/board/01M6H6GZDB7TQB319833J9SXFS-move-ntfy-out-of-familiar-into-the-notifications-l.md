---
taskId: 01M6H6GZDB7TQB319833J9SXFS
title: Move ntfy out of Familiar into the notifications layer
status: in-progress
priority: medium
labels:
  - 0.27.1
  - main
  - settings
  - notifications
workstream: WS34
workstreamId: WS34-4
dependsOn:
  - 01M6H6G668YYNHJ8ZAR4J94K9F
  - 01M6H6GCWQP39R54VD7WWY8XC8
order: 125
created: '2026-11-03T17:15:19.336Z'
updated: '2026-11-06T04:42:51.522Z'
---
Spec: [[spec-notifications]] §3.1, §3.3, decisions N2, N3, N7.

**Goal:** the ntfy push relay becomes a channel of the notifications layer, available to every type. **Chat connectors (Discord/Telegram) stay Familiar-only and are untouched** (N2).

### Scope
- Move `sendPush`, `pushServer`, `sendTestPush` and `PushMessage` from `src/main/familiar/push.ts` to `src/main/services/notifications/ntfy.ts`; existing tests move with them. `waitingLine` and the notice-to-message mapping stay in Familiar, which passes `push` content to `notify()`. Familiar's approval and parked notices go out as type `attention`; finished and brief go out as `familiar`.
- Service: the ntfy channel in `notify()`, with per-type switches and `notifications.ntfy.when`:
  - `'away'`: screen locked, or `powerMonitor.getSystemIdleState(300)` reports idle.
  - `'unfocused'` and `'always'`.
  - ntfy content keeps the N7 privacy rule.
- Settings:
  - `notifications.ntfy.enabled` (`{ min: 'nimble' }`, with a reason comment; add a row to the Tier decisions table in [[spec-experience-modes]]).
  - `notifications.ntfy.when`.
  - `notifications.ntfy.{attention,turnComplete,turnError,familiar,wellbeing}`. Defaults per spec §3.2; wellbeing is off.
  - Secrets `notifications.ntfy.server/topic/token` in `SECRET_SETTING_KEYS`.
- Migration (spec §3.3 table):
  - `familiar.push.enabled` → `ntfy.enabled`; if it was true, `when = 'always'`.
  - `approval ∨ parked` → `ntfy.attention`.
  - `finished ∨ brief` → `ntfy.familiar`.
  - Move the three secrets by copying the raw `enc:v1:` / `plain:v1:` value. **First verify the ciphertext isn't bound to the key name**; if it is, re-encrypt through SecretsService in main.
  - Delete the old `familiar.push.*` keys.
- UI: the ntfy fields move from `SettingsFamiliar.vue:407-460` into the Phone (ntfy) group of `SettingsNotifications.vue`. IPC `familiar:pushTest` → `notifications:ntfyTest`. "Send Test Notification" now also pushes when ntfy is enabled.
- Probe: does `getSystemIdleState` work on Wayland (Hyprland)? If it always reports active, `away` degrades to locked-or-unfocused. Record the result in the spec, §7.

### Done when
- An existing Familiar ntfy setup keeps pushing after upgrade, with no re-entry (migration unit tests, plus a live test push).
- A chat `turnComplete` push arrives on the phone while you're away.
- `npm run lint && npm run typecheck` pass.

---
taskId: 01M887PQGDNWP4F13GJW6V9B5D
title: >-
  Plaintext secrets fallback off by default; redact settings.json sent to the
  editor
status: in-review
priority: high
labels:
  - security
  - credentials
  - settings
workstream: WS38
workstreamId: WS38-2
order: 134
created: '2026-11-25T02:14:10.186Z'
updated: '2026-11-25T03:26:18.581Z'
---
## Problem

1. `secrets.allowPlaintextFallback` defaults to `true` (`src/shared/settings/defaults.ts:327`). On Linux without a keyring, every API key, bot token and ntfy secret is saved as `plain:v1:<key>` in `settings.json`. That file is written 0644 by `writeJsonFile` and `writeFileContent` (`src/main/services/SettingsService.ts:40,234`). The userData dir is 0700, which limits other users, but any agent running as the user can read it.
2. `settings:openFile` reads the raw `settings.json` and sends it to the renderer (`src/main/ipc/settingsHandlers.ts:56-57`). Under the fallback that hands plaintext keys to the renderer, which breaks the "renderer never sees plaintext" invariant in `src/shared/settings/secrets.ts`.
3. `settings:writeFile` writes raw content with no secret-key guard (`settingsHandlers.ts:75`), unlike `settings:set`.

## Scope

- Default the fallback to `false`. Existing installs that already hold `plain:v1:` values keep working: keep the fallback on for them through a migration, and show the existing warning in SettingsProviders.vue.
- When the fallback blocks a save, the toast explains the fix: install or unlock a Secret Service keyring, or turn on the fallback in Settings.
- `settings:openFile`: blank every secret value before sending (reuse `redactSecrets` / `isStoredSecretValue`).
- `settings:writeFile`: keep stored secret values from the current file when the incoming content has them blanked. Reject writes that change a secret key's value. Point the user to the Providers tab.
- Write `settings.json` with mode 0600, or route it through `JsonFileStore`, which already opens with 0o600.
- Tier metadata is unchanged (sub-setting).

## Acceptance

- With `plain:v1:` keys present, opening settings.json in the editor shows blanks, and saving it doesn't wipe the keys.
- A fresh install with no keyring refuses to save a key and says why.
- `settings.json` is 0600 after any write.

---
taskId: 01M887PFMRDSWZ3QK12YNA221H
title: Encrypt Discord webhook tokens in squad.db
status: in-review
priority: high
labels:
  - security
  - credentials
workstream: WS38
workstreamId: WS38-1
order: 130
created: '2026-11-25T02:14:02.133Z'
updated: '2026-11-25T03:09:33.548Z'
---
## Problem

Each Familiar's Discord webhook token is stored as plaintext in the `connector_webhooks` table of `squad.db` (`src/main/familiar/connectors/connectorTables.ts`, `toWebhook` reads `r.token`). It never goes through `SecretsService`. Any process running as the user, including a prompt-injected agent, can read it and post to the paired channel as a Familiar. Every other connector credential (bot tokens) is already safeStorage-encrypted.

## Scope

- Encrypt the webhook token at rest using the same safeStorage path `SecretsService` uses. Keep `squad.db` as the store and save an `enc:v1:` blob. Don't add a new secret settings key per webhook.
- Migrate existing rows on startup: encrypt plaintext tokens in place.
- Follow the plaintext-fallback rules from the WS38 fallback card. If there's no keyring and the fallback is off, refuse to create the webhook and report it with `notifyError`.
- Open `squad.db` (and its `-wal`/`-shm` files) with mode 0600 (`squadMain.ts:172`, `new BetterSqlite3(file)`).

## Acceptance

- No plaintext `token` value remains in `squad.db` after one launch with a keyring available.
- Webhook posting and avatar updates still work. Not verified live today, so check against a real Discord server.
- Unit test covers the encode/decode round trip and the migration.

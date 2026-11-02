---
taskId: 01M6ENPWF0D7GMCB1E5M5CV5TG
title: Move SecretsService to async safeStorage before Electron 46
status: done
priority: medium
labels:
  - electron
  - secrets
workstream: WS33
workstreamId: WS33-9
dependsOn:
  - 01M6EFMMZQEX2P2E8QVQGSCCRX
order: 14
created: '2026-11-02T17:42:58.268Z'
updated: '2026-11-02T21:37:12.320Z'
---
## Why

Electron 45 deprecates the sync `safeStorage.isEncryptionAvailable()`, `encryptString()` and `decryptString()`, and **Electron 46 removes them** (stable due about 2027-01-05, tentative). The replacements are `isAsyncEncryptionAvailable()`, `encryptStringAsync()` and `decryptStringAsync()`. See `spec-electron-upgrade` row C1.

`SecretsService` (`src/main/services/SecretsService.ts:40-48`) is fully synchronous, and about 15 call sites read secrets synchronously: `index.ts:222`, `ipc/secretsHandlers.ts`, `ipc/settingsHandlers.ts:50`, `ipc/giphyHandlers.ts`, `familiar/familiarHostMain.ts`, `familiar/FamiliarHost.ts:327`, `familiar/github.ts`, `platform/environment.ts:175` (via `ClaudeStreamSession.start`), `adapters/http-agentic/providers/resolve.ts`, `services/decision/index.ts`, `services/usage/providerUsageHost.ts`.

## Approach

Keep reads synchronous over a decrypted in-memory cache, so callers don't change:

- Add `SecretsService.init(): Promise<void>`. It checks `isAsyncEncryptionAvailable()`, decrypts every stored secret with `decryptStringAsync`, and fills a private cache. Await it in `app.whenReady()` **before** anything that reads secrets (the `encryptPlaintextSecrets()` migration at `index.ts:222`, Familiar host start, the decision service, usage polling).
- `get()` and `status()` read the cache synchronously. Calling `get()` before `init()` resolves is a bug: throw in dev, log to diagnostics in production.
- `set()` becomes `async` and uses `encryptStringAsync`, then updates the cache. Only its IPC callers (`secretsHandlers.ts`) and the plaintext migration change.
- Keep the existing `electronCrypto()` seam so the vitest tests swap in a fake async crypto. Update `__tests__/SecretsService.test.ts`.
- The cache holds plaintext in main-process memory for the app's lifetime, the same as today in practice. Write this trade-off into the class doc comment.
- If async encryption is unavailable (Linux with no keyring), keep today's behaviour and status reporting, and surface it through the existing `secrets` status, not a new path.

## Done when

- No sync `safeStorage` calls remain (`rg "safeStorage\.(isEncryptionAvailable|encryptString|decryptString)\b" src` is empty).
- There is no deprecation warning on boot under Electron 45.
- Secrets saved under the sync API still decrypt under the async one, on Linux (libsecret/kwallet), macOS (Keychain) and Windows (DPAPI). **Verify this explicitly**, because the async path may use a different key provider.
- `npm run lint && npm run typecheck`, `npx vitest run` green.

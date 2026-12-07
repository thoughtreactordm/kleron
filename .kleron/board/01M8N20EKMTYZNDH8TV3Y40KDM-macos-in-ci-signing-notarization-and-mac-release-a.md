---
taskId: 01M8N20EKMTYZNDH8TV3Y40KDM
title: 'macOS in CI: signing, notarization and mac release artifacts'
status: todo
priority: high
labels:
  - release
  - macos
  - signing
workstream: WS16
workstreamId: WS16-31
dependsOn:
  - 01KYTG0BGRZRHE95D6HFBJ4CZY
effort: medium
blocked: true
order: 0
created: '2026-11-30T01:44:44.914Z'
updated: '2026-12-06T18:32:41.752Z'
---
**Spec:** [[spec-release-tracks]] (R16, §3.5). **Blocked on:** an Apple Developer Program membership (Michael, personal device and Apple ID, not the work laptop).

**Goal:** macOS joins CI (it is hand-built until then, R17), and CI signs and notarizes it, so the DMG opens without Gatekeeper warnings, the app self-updates, and macOS OS notifications work (spec-notifications §1.3).

### Credentials (no Mac needed)
1. Enrol (individual, $99/yr) on the web or in the Apple Developer app on an iPhone.
2. **Developer ID Application** certificate:
   - generate the signing request on Linux: `openssl req -new -newkey rsa:2048 -nodes -keyout devid.key -out devid.csr`
   - upload it in the developer portal
   - convert the downloaded `.cer` and the key to a `.p12` with `openssl`
3. **App Store Connect API key** (`.p8`), Developer role, for notarization.
4. Repo secrets: `CSC_LINK` (base64 `.p12`), `CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`. Pass them only to the mac job.

### Scope
- **macOS in CI.** Add an arm64 `macos-latest` entry to the shared packaging workflow, so it runs for PR builds and releases. Add a `zip` mac target next to `dmg` (the mac updater installs from the zip). Add the mac set to `release-artifacts.mjs`: `.dmg`, `.zip`, blockmaps, `latest-mac.yml`. Pass the signing secrets to the mac job only.
- **`electron-builder.yml`.** Remove `identity: null`. Set `hardenedRuntime: true` and `notarize: true`, with `entitlements` and `entitlementsInherit` pointing at `resources/entitlements.mac.plist`.
- **Hardened runtime check.** node-pty, better-sqlite3, every language server, Piper and whisper must still launch. Add `com.apple.security.cs.disable-library-validation` only if one of them fails.
- **Updater.** The runtime signature check from WS16-30 flips mac from `external` to self-updating with no code change. Confirm it.

### Verify (needs a Mac)
- `spctl -a -vv /Applications/Kleron.app` passes, and `stapler validate` passes on the DMG.
- First launch shows no Gatekeeper prompt.
- An older signed build self-updates to a newer one.
- An OS notification shows.

No Intel (x64) builds: arm64 only (decided 2026-11-29).

Branch `ws16/macos-signing`. Push → in-review.

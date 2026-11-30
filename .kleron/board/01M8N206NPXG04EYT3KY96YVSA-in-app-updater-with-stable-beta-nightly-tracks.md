---
taskId: 01M8N206NPXG04EYT3KY96YVSA
title: In-app updater with Stable / Beta / Nightly tracks
status: todo
priority: high
labels:
  - release
  - updater
  - settings
workstream: WS16
workstreamId: WS16-30
dependsOn:
  - 01KYTG0BGRZRHE95D6HFBJ4CZY
effort: high
order: 128
created: '2026-11-30T01:44:36.788Z'
updated: '2026-11-30T01:44:36.788Z'
---
**Spec:** [[spec-release-tracks]] (R11–R15, §3.2–3.4). Port Oscine's update module (`oscine/src/main/update/`, `oscine/src/shared/update.ts`) and add tracks; don't write a new updater.

### Scope
- **Dependency.** Add `electron-updater`, and make sure `electron-builder.yml` packs it.
- **`src/shared/update.ts`.** The status shapes over IPC, plus pure track logic:
  - filter a release list by track (R12)
  - pick the newest by semver
  - decide between an upgrade and a track-change downgrade (R13)
- **`src/main/update/driver.ts`.** Oscine's `pickAutoUpdater` ESM fix, copied exactly with its test. The named export is `undefined` under ESM, and that left Oscine 1.0.2–1.1.2 unable to update.
- **`src/main/update/service.ts`.** Resolve the target release from `GET /repos/thoughtreactordm/kleron/releases?per_page=30` (unauthenticated), then `setFeedURL({ provider: 'generic', url: <release download base> })`.
  - `autoDownload = false`; download on click; `quitAndInstall` on "Restart to update".
  - Never construct the updater under `npm run dev`.
- **Install channel.** `nsis` | `appimage` | `mac` | `external` | `dev`. Treat `.deb`, unpacked trees and **unsigned** mac builds (check the code signature at runtime) as `external`: show "Update available" with a release-page link (R15).
- **IPC.** Follow the existing handler pattern in `src/main/ipc/`, preload bridge, and a small renderer status store.
- **Settings.**
  - Keys: `updates.track` (`stable` | `beta` | `nightly`, default `stable`) and `updates.checkOnLaunch` (default `true`).
  - Wire both into `schema.ts` and `metadata.ts`, with `tier: 'ungated'` and a reason comment.
  - In `SettingsGeneral.vue`, add an **Updates** section: version + track, track picker, the check / download / restart button, and a downgrade confirm when switching to a less bleeding-edge track.
- **Version label.** Show the track next to `v…` in `TopMenu.vue` for beta and nightly builds.
- **Checks.** Check once on launch (quiet: `swallowTransient`, and a 403 rate-limit counts as transient). A user-started check that fails calls `notifyError` with a Retry action.
- **Palette.** Add **Check for Updates**, plus **Restart to Update** while an update is ready.
- **Diagnostics.** Tags `update:check`, `update:available`, `update:downloaded`, `update:error`. Add them to the AGENTS.md tag list in the same PR.

### Verify
- Unit tests for track filtering, ordering (`beta.10` > `beta.2`, nightly vs beta vs stable) and downgrade rules.
- Packaged AppImage and NSIS on Beta: an older beta updates to a newer one.
- Switching Beta → Stable offers the older stable with the confirm. Stable never sees a beta.
- A `.deb` install shows the release-page link.
- Dev mode never calls GitHub.
- `npm run lint && npm run typecheck && npm run test:run`.

Branch `ws16/in-app-updater`. Push → in-review.

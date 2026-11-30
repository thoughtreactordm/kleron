---
title: 'Spec: Release tracks (nightly, beta, stable) and in-app updates'
created: '2026-11-30T01:43:48.591Z'
updated: '2026-11-30T01:43:48.591Z'
---
# Spec: Release tracks (nightly, beta, stable) and in-app updates

Workstream: **WS16 Release**. Release: lands ahead of 1.0; the first stable release cut by CI is whichever version follows it. Status: draft 2026-11-29.

Kleron publishes builds on three tracks from this repo's GitHub Releases, and the app updates itself on the track the user picks. Windows and Linux can ship this immediately, unsigned. macOS ships unsigned DMGs for download until the Apple Developer ID is in place; after that it self-updates like the others.

## 1. Premise

- The repo went public on 2026-11-29. Public repos get free Actions minutes on every runner, macOS included, so the "Mac minutes bill at 10x" reason `build.yml` skips macOS no longer applies.
- `build.yml` already packages Windows and Linux per PR label or dispatch and uploads workflow artifacts. Nothing publishes a Release.
- `electron-builder.yml` has `publish: generic` pointing at a placeholder `https://example.com/auto-updates`. No updater code exists in `src/`.
- Oscine already ships this for one track: a version-bump release gate, a draft that is only published once every platform uploads, a `release-artifacts.mjs` that defines and checks each platform's file set, and an `electron-updater` service with a working ESM import fix (`oscine/src/main/update/`). Port those, don't reinvent them (golden rule 1).
- The previous card (WS16-2, written at 0.15.1) predates all of this and is replaced by the cards in §5.

## 2. Locked decisions

| # | Decision | Choice |
|---|---|---|
| R1 | Tracks | **Stable**, **Beta**, **Nightly**, all in this repo's Releases. No separate nightly repo. |
| R2 | What triggers a stable release | A push to `main` whose `package.json` version is a plain `x.y.z` with no release yet. The version is the trigger (as in Oscine): no hand-made tags, re-runs are idempotent, and the tag cannot drift from `package.json`. |
| R3 | What triggers a beta release | A push to a `**/integration` branch whose version is `x.y.z-alpha.N`, `-beta.N` or `-rc.N` with no release yet. Published as a GitHub *prerelease*. Alpha, beta and rc all go to the Beta track. |
| R4 | Nightly builds | A scheduled build once a day from the branch in the repo variable `NIGHTLY_BRANCH` (defaults to `main`; point it at the active integration branch while a release is in flight). Skipped when that branch hasn't moved since the last nightly. |
| R5 | Nightly versioning | CI stamps `x.y.z-nightly.YYYYMMDD.RUN` from the branch's base version at build time, never committed. Each nightly is its own prerelease tagged `v…-nightly.…`, because `electron-updater` needs a semver tag on every release it reads. CI deletes nightlies older than the newest **7**. |
| R6 | Version format | Pre-release numbers always follow a dot: `-alpha.N`, `-beta.N`, `-rc.N`, `-nightly.DATE.RUN` (recorded in AGENTS.md). Without it semver sorts `beta10` before `beta2`. |
| R7 | Wrong-branch versions | A prerelease version on `main` or a plain version on an integration branch fails the gate loudly rather than publishing. |
| R8 | Publishing | The gate opens a **draft** release; each platform job uploads to it; a final job publishes it only after every platform has uploaded. Stable releases are marked *Latest*; prereleases are never marked *Latest*, so `releases/latest` (and the website's Download button) only ever reaches stable. |
| R9 | Artifacts | Windows: NSIS `-setup.exe` + `.blockmap` + `latest.yml`. Linux: AppImage + `.deb` + `latest-linux.yml`. macOS: `.dmg` + `.zip` + blockmaps + `latest-mac.yml`. The mac `.zip` is new and required: the macOS updater installs from the zip, not the DMG. One script (`scripts/release-artifacts.mjs`, ported) defines each set and fails the job if a file is missing. |
| R10 | Snap | **Dropped.** It needs a Snap Store account to be useful, and nobody installs a snap from a Releases page. |
| R11 | Updates are track-aware | The app resolves the newest release on the user's track itself (GitHub Releases API, filtered by R12, newest by semver), then points `electron-updater` at that release's assets with a generic feed. It doesn't rely on `electron-updater`'s own GitHub channel logic, which matches channels by tag prefix and gets prerelease ordering wrong. |
| R12 | What each track sees | Stable: non-prerelease only. Beta: stable + alpha/beta/rc. Nightly: everything. A beta user is therefore offered a stable release when it is the newest. |
| R13 | Changing track | Moving to a *less* bleeding-edge track (Nightly → Beta → Stable) offers the newest build on the new track even when it is an older version (`allowDowngrade`), with a confirm that says so. Otherwise downgrades are never offered. |
| R14 | Update UX | Check on launch (once, quietly) and from an **Updates** section in **Settings → General**, the version label in the top menu, and the palette. Never auto-installs: "Restart to update" stays the user's click. Failures from the launch check stay quiet (`swallowTransient`); a check the user starts reports through `notifyError`. |
| R15 | Installs that can't self-update | `.deb` installs, unpacked trees and **unsigned macOS** builds show "Update available" with a link to the release page, as Oscine does for `.deb`. `npm run dev` never constructs the updater. |
| R16 | Signing | Windows: unsigned for now (SmartScreen warns; NSIS updates still work). macOS: Developer ID signing and notarization in CI once the Apple account exists (WS16-31). Until then the mac DMG is unsigned and download-only. Release bodies carry a one-line install note per unsigned platform. |

## 3. Design

### 3.1 Workflows

- **`build.yml`** stays the packaging check on PRs (label `build` or dispatch). Add macOS back now that minutes are free: arm64, `macos-latest`.
- **`release.yml`** (new) holds the three triggers. It reuses the packaging steps through a reusable workflow (`workflow_call`) extracted from `build.yml`, so there is one definition of how each platform builds.
  - `on: push` to `main` and `**/integration` → **gate** job → per-platform **build + upload** → **publish**.
  - `on: schedule` (daily, 07:00 UTC) and `workflow_dispatch` → **nightly gate** (has `NIGHTLY_BRANCH` moved since the last nightly's target commit?) → stamp version → same build + upload → publish as prerelease → **prune** old nightlies.
- The gate is Oscine's: read `package.json`, reuse a leftover draft if a previous run died, skip if the version is already published, and refuse wrong-branch versions (R7). Prereleases are created with `--prerelease --latest=false`; stable releases with `--latest`.
- Release notes come from `gh release create --generate-notes` (the house style is Conventional Commits). The stable release body adds the per-platform install notes (R16).
- Permissions: `contents: write` on the gate, upload and publish jobs only; nothing else gets write.

### 3.2 Updater (`src/main/update/`, `src/shared/update.ts`)

Port Oscine's module and adapt it:
- `shared/update.ts`: the status shapes over IPC, plus the track logic as pure functions: parse a release list, filter by track (R12), pick the newest by semver, decide whether it is an upgrade or an allowed track-change downgrade (R13). This is where the tests live.
- `main/update/driver.ts`: Oscine's `pickAutoUpdater` ESM fix, as-is.
- `main/update/service.ts`: owns the updater. Before each check it resolves the target release (R11) and calls `setFeedURL({ provider: 'generic', url: <release download base> })`. `autoDownload = false`; download on the user's click; `quitAndInstall` on "Restart to update".
- Install channel detection as in Oscine (`nsis` | `appimage` | `mac` | `external` | `dev`), with `mac` treated as `external` until the app is signed (check the code signature at runtime rather than trusting a build flag).
- IPC follows the existing handler pattern in `src/main/ipc/`; the renderer gets a small status store, not a new abstraction.
- GitHub API: unauthenticated `GET /repos/thoughtreactordm/kleron/releases?per_page=30`, at most once per launch plus manual checks, which fits easily inside the 60-requests-per-hour anonymous limit.

### 3.3 Settings

| Key | Type | Default | Tier |
|---|---|---|---|
| `updates.track` | `'stable' \| 'beta' \| 'nightly'` | `'stable'` | `ungated`. Every mode needs updates. |
| `updates.checkOnLaunch` | boolean | `true` | `ungated` |

Both go in `src/shared/settings/schema.ts`, `metadata.ts` (tier with reason comment) and a new **Updates** section in `SettingsGeneral.vue`, which also shows the current version, its track, and the check / download / restart button. A nightly or beta build shows its track next to the version, including the `v…` label in `TopMenu.vue`.

### 3.4 Command palette and diagnostics

- Palette: **Check for Updates**, and **Restart to Update** while an update is ready.
- Diagnostics tags (add to AGENTS.md in the same PR): `update:check` (info: track, current, target), `update:available` (info), `update:downloaded` (info), `update:error` (warn for launch checks, error for user-started ones).

### 3.5 macOS signing (WS16-31)

None of this needs a Mac:
1. Enrol in the Apple Developer Program (individual, $99/yr) from the web or the Apple Developer app on an iPhone. Use a personal device and Apple ID, not the work laptop.
2. Create a **Developer ID Application** certificate. Generate the signing request on Linux with `openssl` and upload it in the developer portal; export the cert and key as a `.p12` with `openssl`.
3. Create an **App Store Connect API key** (`.p8`) for notarization.
4. Repo secrets: `CSC_LINK` (base64 `.p12`), `CSC_KEY_PASSWORD`, `APPLE_API_KEY` (the `.p8` contents), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.
5. `electron-builder.yml`: `identity` unset (picked from `CSC_LINK`), `hardenedRuntime: true`, `notarize: true`, and `entitlements` + `entitlementsInherit` pointing at `resources/entitlements.mac.plist`. Check that node-pty, better-sqlite3, the language servers, Piper and whisper all launch under the hardened runtime. If not, add `com.apple.security.cs.disable-library-validation`.
6. Once signed, the mac install channel switches from `external` to self-updating (R15), and macOS OS notifications start working (spec-notifications §1.3).

Testing on a Mac is the only step that needs one.

## 4. Platform notes

- **Windows**: NSIS self-updates unsigned. SmartScreen shows "Windows protected your PC" until a build earns reputation or is signed. The install note says "More info → Run anyway". Signing later: Azure Trusted Signing is the cheapest current option. Its own card when wanted.
- **Linux**: the AppImage self-updates. The `.deb` is apt-managed, so it gets the release-page link (R15).
- **macOS**: arm64 only today (`mac.target`). Unsigned builds hit Gatekeeper; the install note says to right-click → Open, or run `xattr -cr /Applications/Kleron.app`.

## 5. Card breakdown

| Card | Scope | Depends on |
|---|---|---|
| **WS16-2** Release pipeline: stable + beta | `release.yml` gate/build/publish, reusable packaging workflow from `build.yml`, ported `release-artifacts.mjs`, mac `.zip` target, drop snap, replace the placeholder `publish:` block with `provider: github`, macOS back in `build.yml`, install notes. | — |
| **WS16-29** Nightly track | schedule + dispatch, `NIGHTLY_BRANCH` variable, skip-if-unchanged, version stamping, prune to 7. | WS16-2 |
| **WS16-30** In-app updater with tracks | port Oscine's update module, track resolution (R11–R13), settings + General-tab Updates section, palette, diagnostics tags, `electron-updater` dependency. | WS16-2 |
| **WS16-31** macOS signing + notarization | §3.5. **Blocked** on the Apple Developer account. | WS16-2 |

The website's Download page (kleron-site board) links stable through `releases/latest` and beta through the newest non-nightly prerelease. It only depends on WS16-2.

## 6. Risks

- **Bad stable release.** A broken build marked *Latest* reaches every Stable user on their next launch. Mitigation: stable only comes from `main` through a PR, the gate refuses wrong-branch versions, and a release can be pulled back to draft. Users who already updated need a fixed patch, because downgrades are never pushed.
- **Nightly churn.** Daily nightlies on a busy branch mean a download every day for Nightly users. Acceptable: they chose the track.
- **GitHub API limits.** Anonymous calls are capped at 60 per hour per IP. One call per launch plus manual checks is far below it; a 403 is treated as a quiet transient on the launch check.
- **`electron-updater` ESM import.** The named `autoUpdater` export is `undefined` from an ESM dynamic import. Oscine shipped three versions unable to update because of it. Port `driver.ts` exactly, and keep its test.

## 7. Verification

- Dispatch `release.yml` on a scratch branch with a `0.0.0-beta.1` version → a draft prerelease with every R9 file → published → not marked *Latest* → `releases/latest` unchanged. Delete it afterwards.
- A prerelease version pushed to `main` (in a scratch repo or with the gate in dry-run) fails the gate.
- A nightly dispatch with no new commits skips; with a new commit it publishes, and the eighth nightly prunes the oldest.
- Installed AppImage and NSIS builds on the Beta track: an older beta updates to a newer one; switching to Stable offers the older stable with the downgrade confirm; Stable never sees a beta.
- `.deb` install: "Update available" links to the release page.
- After WS16-31, on a Mac: the signed DMG opens without Gatekeeper warnings (`spctl -a -vv`), self-updates, and shows OS notifications.

## 8. Open questions

1. **Intel Mac builds.** The 2015 MacBook Pro is Intel and can't run the arm64 DMG. Shipping x64 too means a second mac job on an Intel runner (`macos-13`), the Piper `darwin-x64` checksum filled in (it is empty in `fetch-piper.cjs`), and whisper built for x64. Also check that Electron 45 still supports macOS 12 Monterey, the last release the 2015 MBP runs. Ship x64 publicly, build it only for testing, or skip it?
2. **Nightly from where by default?** `main` only moves at release time, so nightlies of `main` would rarely change. The default may be better as the active integration branch, updated as releases roll.

## Related

- [[spec-notifications]] (macOS notifications need signing)
- [[spec-experience-modes]] (tier declarations)
- Oscine: `.github/workflows/ci.yml` (release-gate, release-build, release-publish), `scripts/release-artifacts.mjs`, `src/main/update/`, `src/shared/update.ts`

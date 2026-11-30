---
taskId: 01KYTG0BGRZRHE95D6HFBJ4CZY
title: 'Release pipeline: stable + beta tracks to GitHub Releases'
status: todo
priority: high
labels:
  - ci
  - build
  - release
  - infra
workstream: WS16
workstreamId: WS16-2
effort: medium
order: 4
created: '2026-07-30T21:48:35.736Z'
updated: '2026-11-30T01:44:18.523Z'
---
**Spec:** [[spec-release-tracks]] (R1–R3, R6–R10, R16, §3.1). Rewritten 2026-11-29; the 0.15.1-era version of this card is obsolete.

**Goal:** a version bump publishes a release. A plain `x.y.z` pushed to `main` becomes a stable release marked *Latest*. An `-alpha.N`, `-beta.N` or `-rc.N` pushed to a `**/integration` branch becomes a prerelease on the Beta track. No hand-made tags.

### Scope
- **Reusable packaging.** Extract `build.yml`'s per-platform build into a `workflow_call` workflow so PR builds and releases share one definition. Add macOS (arm64, `macos-latest`) back to `build.yml`, since public-repo minutes are free.
- **`release.yml`.** Port Oscine's `release-gate` → `release-build` → `release-publish` (`oscine/.github/workflows/ci.yml`):
  - Read the version from `package.json`.
  - Reuse a leftover draft; skip if already published.
  - Refuse wrong-branch versions (R7): a prerelease on `main`, or a plain version on an integration branch.
  - Create prereleases with `--prerelease --latest=false` and stable releases with `--latest`.
  - Publish only after every platform has uploaded.
- **Artifacts.** Port `scripts/release-artifacts.mjs`. It is the one definition of each platform's set (R9) and fails if a file is missing:
  - win: `-setup.exe`, `.blockmap`, `latest.yml`
  - linux: AppImage, `.deb`, `latest-linux.yml`
  - mac: `.dmg`, `.zip`, blockmaps, `latest-mac.yml`
- **`electron-builder.yml`:**
  - Add a `zip` mac target; the mac updater installs from it.
  - Drop `snap`.
  - Replace the placeholder `publish: generic / example.com` with `provider: github`, owner `thoughtreactordm`, repo `kleron`.
  - Builds still run with `--publish never`; only the script uploads.
- **Release body.** `--generate-notes`, plus one install line per unsigned platform:
  - Windows SmartScreen: "More info → Run anyway"
  - macOS Gatekeeper: right-click → Open, or `xattr -cr`
- **Docs.** Update AGENTS.md **Versioning & Branches**: "Tags on `main` are meant to trigger release builds; that CI/CD is not built yet" becomes the real trigger rule.

### Out of scope
Nightlies (WS16-29), the in-app updater (WS16-30), macOS signing (WS16-31), Windows signing.

### Verify
- On a scratch branch, dispatch with a `0.0.0-beta.1` version. Expect a draft prerelease carrying every R9 file (check the job log, not just the green tick), published, not *Latest*, and `releases/latest` unchanged. Delete it afterwards.
- A prerelease version on `main` fails the gate.
- Re-running a finished release is a no-op; re-running a failed one reuses its draft.
- `npm run lint && npm run typecheck` (and `actionlint` if it's available).

Branch `ws16/release-pipeline`. Push → in-review.

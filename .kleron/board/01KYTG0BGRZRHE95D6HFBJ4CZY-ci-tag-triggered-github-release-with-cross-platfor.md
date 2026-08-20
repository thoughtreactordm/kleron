---
taskId: 01KYTG0BGRZRHE95D6HFBJ4CZY
title: 'CI: tag-triggered GitHub Release with cross-platform artifacts'
status: backlog
priority: high
labels:
  - ci
  - build
  - release
  - infra
workstream: WS16
workstreamId: WS16-2
dependsOn:
  - 01KYTFZPRGBS7CVCG4QEBTFZPR
effort: medium
order: 0
created: '2026-07-30T21:48:35.736Z'
updated: '2026-08-04T17:27:06.879Z'
---
**Agent:** _tbd_ (effort: medium) · pushing a tag should produce a downloadable 1.0, not a manual artifact hunt.

**Goal:** `git tag v1.0.0 && git push --tags` builds all three platforms and attaches the installers to a GitHub Release with generated notes. **Unsigned and no auto-update** — that is a deliberate 1.0 scope call, recorded on this card so nobody "helpfully" adds it.

### Current state (verified)
- `electron-builder.yml` has **no `publish:` block** at all, and the mac workflow passes `--publish never`.
- `electron-updater` / `electron-log` are **not** dependencies; no `autoUpdater` code anywhere in `src/`.
- `directories.output: dist/${version}` — artifacts land in a versioned folder, so the upload glob must be `dist/*/…` not `dist/…`. The existing mac workflow's `path: dist/*.dmg` matches **nothing**. Confirm this; it may mean that workflow has never actually uploaded a DMG.
- Artifact names: `${name}-${version}.dmg` (`dmg.artifactName`), `${name}-${version}-setup.exe` (`nsis.artifactName`), linux defaults for AppImage/snap/deb.

### Scope
- Extend `build.yml` (from the CI matrix card) or add `release.yml`: trigger on `push: tags: ['v*']`, run the same three-platform matrix, then a final job that downloads all artifacts and creates the Release.
- Use `softprops/action-gh-release` or `gh release create`. Draft or prerelease flag driven by whether the tag has a suffix (`v1.0.0-rc.1` → prerelease).
- **Version consistency check** as a job step: fail if the tag does not match `package.json` `version` (currently `0.15.1`). Silent drift here is the classic release bug.
- Attach: mac `.dmg`, windows `-setup.exe`, linux `.AppImage` + `.deb`. Decide whether `snap` ships — it needs a store account to be useful and may be worth dropping from `electron-builder.yml:69-73`.
- Generate release notes from commits (Conventional Commits are already the house style, so `--generate-notes` will read well).
- **Record the unsigned reality in the release body**: macOS users will hit Gatekeeper ("damaged / unidentified developer") and Windows users SmartScreen. A one-line install note per platform costs nothing and prevents the "the app is broken" issue. `mac.identity: null`, `hardenedRuntime: false`, `notarize: false` at `electron-builder.yml:59-66` are what make this necessary.

### Verify
- Push a throwaway tag (`v0.0.0-test`) on a branch → Release is created as a draft with all four artifact types attached, glob actually matched (check the job log, not just the green check).
- Download the linux AppImage from the Release, run it on a clean machine, confirm the app boots and language servers work (`smoke:lsp` already gates this in the build job).
- Tag/`package.json` mismatch fails the job.
- Delete the test release and tag afterward.

### Lifecycle / sign-off
Depends on the CI matrix card. Explicitly **out of scope**: Apple Developer ID signing, notarization, Windows code signing, `electron-updater`. If those are wanted later they are their own cards. Branch `ws16/ci-release`. Push → in-review.

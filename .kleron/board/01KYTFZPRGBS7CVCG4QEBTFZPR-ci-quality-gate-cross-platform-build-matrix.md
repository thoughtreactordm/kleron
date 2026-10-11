---
taskId: 01KYTFZPRGBS7CVCG4QEBTFZPR
title: 'CI: quality gate + cross-platform build matrix'
status: in-review
priority: high
labels:
  - ci
  - build
  - infra
workstream: WS16
workstreamId: WS16-1
effort: medium
order: 0
created: '2026-07-30T21:48:14.480Z'
updated: '2026-10-02T19:52:15.736Z'
---
**Agent:** _tbd_ (effort: medium) · one manual mac workflow is the entire CI story today.

**Goal:** Every push and PR runs the same gate the workflow docs already demand locally (`npm run lint && npm run typecheck`, plus `test:run`), and all three platforms build on demand from one matrix workflow instead of a mac-only one-off. Unsigned — signing/notarization is explicitly out of scope for 1.0.

### Outcome (PR #130, branch `ws16/ci-matrix`)
- **The "current state" below was stale.** `build-mac.yml` had already been untracked and gitignored in `6fff24cf`, so the repo had no CI at all. The gitignore line is gone.
- **`ci.yml`** runs lint, then `electron-vite build`, typecheck, and `test:run`.
  - It runs on every PR and on pushes to `main` and `**/integration`, in about 5 minutes.
  - The build step is needed because typecheck depends on the gitignored auto-import `.d.ts` files.
  - The Electron binary can't be skipped (some suites import `electron`), so its download is cached instead.
- **`build.yml` covers Windows and Linux only. macOS was deferred by the user** because macOS runner minutes bill at 10x on this private repo.
  - The workflow documents how to re-add macOS as arm64-only, and why `--universal` would break the single-arch TTS/STT `extraResources`.
  - It runs on dispatch, with one toggle per platform, or on a PR labelled `build`.
- **Verified:**
  - The gate fails on a deliberate lint error and passes after the revert.
  - Windows (about 12 minutes) and Linux (about 9 minutes) built, `smoke:lsp` passed on both, and artifacts uploaded.
  - The CI AppImage contains piper, whisper and voices, and both binaries run.
  - Not yet checked: GUI launch of the AppImage.
- **Side fixes:**
  - A flaky Kiro `clientTools` process-group test now polls with `vi.waitFor`.
  - Actions moved to their Node 24 majors.
  - The Windows Piper digest is pinned.
- **Follow-ups:** a macOS build once the minutes are acceptable; pinning the macOS Piper digests.

### Current state (as of card creation — stale, see Outcome)
- `.github/workflows/build-mac.yml` is the **only** workflow. `workflow_dispatch` only, `macos-latest`, `npm install`, then `npx electron-vite build && npx electron-builder --mac --universal --publish never`, then `upload-artifact` of `dist/*.dmg`.
- It **skips typecheck on purpose** (comment at `:20`: "already enforced locally before push") and never runs lint or tests.
- It calls `electron-builder --mac --universal`, but `electron-builder.yml:45-49` declares mac target `dmg` / `arch: [arm64]` only — the `--universal` flag and the config disagree. Settle which one wins.
- It bypasses `npm run build:mac`, so it also skips `fetch:piper`, `fetch:whisper` and `smoke:lsp` — the packaged app it produces has **no TTS/STT binaries and no language-server smoke check**. Whatever DMG that workflow has been emitting is not the app.
- No linux or windows workflow exists, despite `build:win` / `build:linux` scripts and full `win:` / `linux:` blocks in `electron-builder.yml`.

### Scope
- **`.github/workflows/ci.yml`** — on `push` and `pull_request`: install, `npm run lint`, `npm run typecheck`, `npm run test:run`. One ubuntu job; this is the fast gate.
  - `postinstall` runs `@electron/rebuild` for `better-sqlite3` — confirm it works on a clean CI runner, and cache `node_modules` / the electron download so the gate stays fast.
  - Beware [[electron-extract-zip-hangs]]: the electron postinstall extract has failed silently before. If CI hits it, the fix pattern is already known.
- **`.github/workflows/build.yml`** — replaces `build-mac.yml`. Matrix over `macos-latest` / `windows-latest` / `ubuntu-latest`, `workflow_dispatch` with a per-platform toggle, each job running the real `npm run build:<platform>` script so piper/whisper fetch and `smoke:lsp` are included. Upload each platform's artifacts.
  - `smoke:lsp` is the payoff — it is what makes [[asar-unpacked-test-false-pass]] and the dependency-closure class of bug catchable in CI rather than after release.
  - Windows: verify `fetch-piper.cjs --platform win32` and `fetch-whisper.cjs --platform win32` work on a windows runner (they may assume POSIX unzip).
  - `NODE_OPTIONS: --max-old-space-size=4096` carried over from the mac job; apply per-platform as needed.
- Delete `build-mac.yml` once the matrix job covers it. Do not leave both.
- Decide and document the `--universal` vs `arm64`-only question in the workflow, not just in a commit message.

### Verify
- Open a PR with a deliberate lint error → the gate fails. Fix it → passes.
- Manually dispatch the build workflow for all three platforms → three artifact sets, `smoke:lsp` green in each.
- The linux AppImage from CI launches and TTS/STT binaries are present under `resources/` (the current mac workflow's output would fail this).
- `npm run lint && npm run typecheck` locally still clean.

### Lifecycle / sign-off
No code dependencies; blocks WS16 release card. Branch `ws16/ci-matrix`. Push → in-review.

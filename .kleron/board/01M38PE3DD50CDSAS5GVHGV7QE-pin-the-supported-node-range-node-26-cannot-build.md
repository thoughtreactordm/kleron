---
taskId: 01M38PE3DD50CDSAS5GVHGV7QE
title: >-
  Pin the supported Node range: Node 26 cannot build better-sqlite3 on Windows
  (engines field, README, .node-version)
status: in-review
priority: medium
labels:
  - dependencies
  - onboarding
  - windows
  - native-modules
workstream: WS16
workstreamId: WS16-24
effort: low
order: 3
created: '2026-09-24T03:13:06.981Z'
updated: '2026-11-03T20:59:27.228Z'
---
**Goal:** Stop the next contributor from losing an evening to a fresh `npm install` on Node 26. The README currently says "Node.js 22 LTS or newer", which is wrong: `package.json` has no `engines` field, and Node 26 breaks the native build chain.

### Evidence (2026-09-23, Windows 11, Node 26.3.1, npm 12.0.2, VS2022 Build Tools)
1. `better-sqlite3` 12.9.0 ships prebuilt binaries for Node 20 to 25 only. On 26, `prebuild-install` warns "No prebuilt binaries found" and falls through to a source build. This matches the `EBADENGINE` warning npm prints on every install.
2. The source build fails: `LINK : fatal error LNK1117: syntax error in option 'opt:lldltojobs=2'`. Node 26's header bundle (`node-gyp/Cache/26.3.1/include/node/common.gypi:265,278`) carries clang/lld flags (`-flto=thin`, `/opt:lldltojobs=`), because Node 26 is built with clang-cl on Windows, but node-gyp resolves the MSVC toolchain, whose `link.exe` rejects them. Not fixable from the project side.
3. An install that already has a built `better-sqlite3` keeps working (this is why the dev build ran all day), which makes the failure look random when it finally bites.

### Scope
- `package.json`: add `"engines": { "node": ">=22 <26" }` (confirm the upper bound against the `better-sqlite3` prebuild matrix for the version in the lock at the time).
- Add `.node-version` (and `.nvmrc` with the same content) pinning the current LTS, so fnm/nvm/volta pick it up.
- README "Prerequisites": replace "22 LTS or newer" with the exact range and one sentence on why (native modules: `better-sqlite3`, `node-pty`, `esbuild`, plus the Electron ABI rebuild in `postinstall`).
- Consider `engine-strict=true` in `.npmrc` so npm refuses rather than warns. Decide deliberately; it also affects CI runners.
- CI: add a matrix leg on the lower bound so the range is tested, not asserted (relates to the cross-platform build matrix card under WS22).

### Verify
- On Node 26: `npm install` fails fast with the engines message instead of a linker error 10 minutes in.
- On Node 24: clean `npm install` completes, `npm run dev` starts, chat persistence works (sqlite loads).

### Parallelization
Independent. `package.json` edit only; coordinate with the dead-weight removal card if they land the same day.

### Lifecycle / sign-off
Push → in-review. Human check: one clean install on the pinned version. Suggest retagging to WS22 (Cross-Platform) once pmRoot's workstream registry catches up with main; WS22 does not exist in the registry on the branch the board is currently served from.

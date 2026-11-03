---
taskId: 01M38PCFAPC1WJNCJ884AR9P3C
title: >-
  Dependency hygiene guard: test that every runtime dependency is referenced and
  types live in devDependencies
status: in-review
priority: high
labels:
  - dependencies
  - supply-chain
  - quality-gate
  - tests
workstream: WS16
workstreamId: WS16-20
effort: medium
order: 0
created: '2026-09-24T03:12:13.643Z'
updated: '2026-11-03T21:30:34.644Z'
---
**Goal:** Fix the class, not the instance. Four dead packages sat in `dependencies` because nothing checks that a runtime dependency is actually used. WS16-18 (`c98dfd44`) removed them; this card stops the next one. Add a drift guard in the same spirit as the curated-tool-menu guard (`src/main/adapters/http-agentic/tools/curatedKleronToolNames.test.ts`, PR #94): a vitest that reads `package.json` and fails on any entry that cannot justify itself.

### Rules the guard enforces
1. Every `dependencies` entry is imported or required somewhere under `src/` (or a workspace package), or is named in `electron.vite.config.*` / `electron-builder` config, or is in an explicit `DELIBERATE_RUNTIME_DEPS` set with a one-line reason (e.g. a package loaded by name at runtime via `createRequire`, like `better-sqlite3` in `ChatDatabase.ts:2`).
2. No `@types/*` package in `dependencies`.
3. Every `DELIBERATE_RUNTIME_DEPS` entry still exists in `package.json` (no stale allowances).
4. The first test asserts the scanner found a non-trivial number of imports, so the rest cannot pass vacuously.

Read imports statically (regex over `.ts`, `.mts`, `.vue`, `.js` under `src/`), the same way the curated-menu guard reads registry sources, so the test runs in the node environment without electron.

### Also, cheap
- `npm audit --omit=dev --audit-level=high` as a CI step in `ci.yml`, non-blocking (`continue-on-error`), so new advisories on runtime deps are at least visible.
- Keep `allowScripts` in `package.json` reviewed: it is the install-script allowlist under npm 12, and every entry there is a package that runs code at install time.

### Verify
- Guard starts green on this branch (WS16-18 has landed).
- Prove the guard is load-bearing: temporarily add an unused package name and an `@types/*` entry to `dependencies`, watch the test go red naming them, restore.

### Lifecycle / sign-off
Push → in-review. No human verification.

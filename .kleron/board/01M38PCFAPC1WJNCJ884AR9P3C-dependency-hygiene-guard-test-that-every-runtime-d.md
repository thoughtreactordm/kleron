---
taskId: 01M38PCFAPC1WJNCJ884AR9P3C
title: >-
  Dependency hygiene guard: test that every runtime dependency is referenced and
  types live in devDependencies
status: todo
priority: high
labels:
  - dependencies
  - supply-chain
  - quality-gate
  - tests
workstream: WS16
workstreamId: WS16-20
effort: medium
order: 15
created: '2026-09-24T03:12:13.643Z'
updated: '2026-09-24T03:12:13.643Z'
---
**Goal:** Fix the class, not the instance. Four dead packages sat in `dependencies` because nothing checks that a runtime dependency is actually used. Add a drift guard in the same spirit as the curated-tool-menu guard (`src/main/adapters/http-agentic/tools/__tests__/`, PR #94): a vitest that reads `package.json` and fails on any entry that cannot justify itself.

### Rules the guard enforces
1. Every `dependencies` entry is imported or required somewhere under `src/`, or is named in `electron.vite.config.*` / `electron-builder` config, or is in an explicit `DELIBERATE_RUNTIME_DEPS` set with a one-line reason (e.g. a package loaded by name at runtime via `createRequire`, like `better-sqlite3` in `ChatDatabase.ts:2`).
2. No `@types/*` package in `dependencies`.
3. Every `DELIBERATE_RUNTIME_DEPS` entry still exists in `package.json` (no stale allowances).
4. The first test asserts the scanner found a non-trivial number of imports, so the rest cannot pass vacuously.

Read imports statically (regex over `.ts`, `.mts`, `.vue`, `.js` under `src/`), the same way the curated-menu guard reads registry sources, so the test runs in the node environment without electron.

### Also worth adding, cheap
- `npm audit --omit=dev --audit-level=high` as a CI step, non-blocking at first, so new advisories on runtime deps are at least visible.
- Keep `allowScripts` in `package.json` reviewed: it is the install-script allowlist under npm 12, and every entry there is a package that runs code at install time.

### Verify
- Prove the guard is load-bearing: temporarily add an unused package name to `dependencies` in a scratch copy, watch the test go red naming it, restore.
- Guard passes on `main` once the dead-weight removal card has landed. If run before that, it must fail on exactly `@biomejs/js-api`, `@biomejs/wasm-web` and `@types/qrcode`, which is a useful check that the scanner is right.

### Parallelization
Land after the dead-weight removal card so the guard starts green. Otherwise independent.

### Lifecycle / sign-off
Push → in-review. No human verification.

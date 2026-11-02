---
taskId: 01M6EFNGMFR1AYJ7AWVCZYQBXY
title: Upgrade vitest 3 → 4
status: backlog
priority: low
labels:
  - test
  - deps
workstream: WS33
workstreamId: WS33-6
order: 178
created: '2026-11-02T15:57:21.931Z'
updated: '2026-11-02T15:57:21.931Z'
---
## Why

vitest 3.2.7 pulls in tinypool ≤2.1.1, which has critical prototype-pollution-to-RCE advisories (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr), and `@vitest/mocker` has a path-traversal file read (GHSA-82fw-gwwq-j7x9). These only affect the test runner and can't be reached from shipped code, but they're the biggest remaining contributor to the audit's critical count.

## Scope

- Bump `vitest` to `^4.1.12`. npm audit suggests 5.x, but 4.1.11+ already clears the advisories. Only go to 5 if it's painless.
- Work through the vitest 4 migration guide: config changes (pool options, `workspace` → `projects`, coverage provider), mocking API changes, and reporter changes.
- Keep the constraint that main-process tests can't import electron-bound modules (see the vitest-no-electron-stub memory note). Don't add an electron stub as a side effect.
- Check that the gitignored live harnesses (`.claude/ws31-live`, `.claude/ws32-probe`) still run under vite-node if they share the config.

## Done when

`npx vitest run` passes with the same counts as before the bump (5002 passed / 4 skipped at the time of writing), and `npm audit` shows no vitest/tinypool findings.

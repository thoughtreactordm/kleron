---
taskId: 01M6EVG97WSPGMENQTNZ3W9W3S
title: Replace ReturnType<typeof vi.fn> with Mock in tests
status: backlog
priority: low
labels:
  - test
  - cleanup
workstream: WS33
workstreamId: WS33-11
dependsOn:
  - 01M6EFNGMFR1AYJ7AWVCZYQBXY
effort: low
order: 173
created: '2026-11-02T19:24:13.431Z'
updated: '2026-11-02T19:24:13.431Z'
---
## Why

Under vitest 4, `ReturnType<typeof vi.fn>` resolves to `Mock<Procedure | Constructable>`. That type can't be assigned to plain function types, and if you call it TypeScript reports "not callable, did you mean `new`?". The vitest 4 upgrade (WS33-6) fixed the 9 files that broke typecheck by switching them to vitest's `Mock` type, which defaults to `Mock<Procedure>`. About 130 uses in 35 other test files still compile today. Each one breaks as soon as someone passes the mock where a typed function is expected.

## Scope

- In every test file under `src/` and `packages/`, replace `ReturnType<typeof vi.fn>` with `Mock`, and add `type Mock` to the file's existing `from 'vitest'` import.
- Where a mock gets used with `new`, use `Mock<Constructable>` or a specific constructor signature. Don't fall back to the union.
- Find them with: `grep -rln 'ReturnType<typeof vi.fn>' src packages`
- The change is mechanical. Don't refactor the tests in the same pass.

## Done when

- `grep -rn 'ReturnType<typeof vi.fn>' src packages` returns nothing.
- `npm run lint && npm run typecheck` passes.
- `npx vitest run` counts are unchanged (5007 passed / 4 skipped as of WS33-6).

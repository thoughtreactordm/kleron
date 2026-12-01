---
taskId: 01M8R4TW5BTGHEBBK00C0SXBF7
title: Trim the WS31 policy classifier and run tiers to what Squad uses
status: in-review
priority: low
labels:
  - hardening
  - dead-code
workstream: WS46
workstreamId: WS46-7
dependsOn:
  - 01M8R2KPREB9G2RDBE80M7MS93
order: 3
created: '2026-12-01T06:31:51.209Z'
updated: '2026-12-01T15:00:22.012Z'
---
Follow-up to WS46-2 ([[spec-codebase-hardening]] D2). WS46-2 deleted the PolicyGate. Squad (WS37) only uses `parseShell` (`policy/shell.ts`), `classifyGit` / `classifyGh` / `gitSubcommand` (`policy/git.ts`), `classifyConnector` / `connectorOf` (`policy/connectors.ts`) and `clip` from `policy/classify.ts`.

## Scope
- `src/main/familiar/policy/classify.ts`: `classify()` and its `kleron_familiar_*` tool-name table now have only tests left. Keep `clip` (moving it somewhere neutral if `classify.ts` goes) and delete the rest. Trim `policy/__tests__/policy.test.ts` to match.
- `src/shared/familiar/tiers.ts`: drop the run-tier constants (`UPKEEP_`, `CHAIN_STEP_`, `CHAIN_LAND_`, `SUPERVISOR_`, `COORDINATOR_`, `PM_`, `COORDINATOR_LAND_RUN_TIERS`), `DEFAULT_TIERS`, `HARD_NEVER`, `tierFor`, `stricter`, the MCP trust helpers and any of the policy vocabulary (`ActionClass`, `PolicyTier`, …) that nothing live uses. Delete the file if nothing is left.
- `src/main/familiar/policy/types.ts`: keep only what `git.ts` / `connectors.ts` / `shell.ts` need.
- Remove any `ClassifyOptions` fields left without a reader (`readOnlyDelegates`, `trustedMcp`).

## Done when
- The squad's hard lines and hand-backs classify exactly as before (`hardLines`, `handBacks`, `squadThreads` tests pass), with no dead exports left in `policy/` or `tiers.ts`.
- Lint, typecheck and tests pass.

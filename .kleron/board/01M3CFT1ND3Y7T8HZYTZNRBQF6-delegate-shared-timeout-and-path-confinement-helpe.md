---
taskId: 01M3CFT1ND3Y7T8HZYTZNRBQF6
title: 'delegate: shared timeout and path-confinement helpers across runners'
status: in-review
priority: low
labels:
  - delegate
  - dry
  - upstream
workstream: WS25
workstreamId: WS25-14
effort: medium
order: 22
created: '2026-09-25T14:34:16.097Z'
updated: '2026-09-25T20:51:27.648Z'
---
Duplication in the delegate service. There is no measurable cost; every hot path here measured in microseconds (`docs/plans/bench/delegateGate.spec.ts`).

## Work

1. **Path confinement written 4 times.** The same resolve → relative → "`..` or absolute" check exists in:
   - `delegate/commandPolicy.ts:359-369` `isWithinProjectRoot` (Stephen; the only copy that folds case on win32)
   - `http-agentic/tools/coreTools.ts:87-94` `resolveInCwd`
   - `delegate/index.ts:296-301` `confine`
   - `util/projectIgnore.ts:114-116`

   Move `isWithinProjectRoot` into `src/main/util/` next to `projectIgnore.ts`, and have the other three call it. That also gives them the win32 case-folding.
2. **Deadline scaffolding copied into a third runner.** `delegate/runners.ts:1009-1032` (the Antigravity runner) copies the timer + `AbortController` + external-abort listener + `fail()` closure from `:243-259` `runKraDelegate` and `:500-542` `runOneShotCli`. `'Delegate timed out after …s.'` appears 4 times and `'Delegate was cancelled.'` 7 times. Add a `startDeadline(timeoutMs, signal)` helper returning `{ signal, timedOut(), dispose() }`, plus `failedResult(model, startedAt, error)`.
3. **Log line formatted by hand 4 times.** The `[delegate-policy]` line is built in `commandPolicy.ts:347`, `runners.ts:1141-1143` and `shellGate.ts:67-69,172`. Export one `logPolicyDecision(brand, verb, subject, reason?)` from `commandPolicy.ts`.
4. **Kleron tool gate input assembled 3 times.** It's built from adapter capabilities in `antigravity/session.ts:472-482`, `KleronMcpService.ts:470-475` and `http-agentic/session.ts:167-176`. Have `kleronToolGateInput(capabilities, transport)` take the capabilities directly, and have `catalog.ts:47-48` and `buildServerFor` (`KleronMcpService.ts:477-478`) use `gatedKleronToolNames`.
5. **Small ones.**
   - `runners.ts:1075`: `toolCalls: string[]` is only read for `.length`, so use a counter.
   - `LocalAgentExecutor.ts:64-73` lists every brand by hand; use `Object.hasOwn(ADAPTERS, v)`.

## Ownership

Most of the duplicated code is Michael's (`coreTools`, `confine`, `shellGate`, the KRA and one-shot runners). Coordinate with him.

## Verification

`npx vitest run src/main/services/delegate src/main/adapters/http-agentic`, then `npm run lint && npm run typecheck`.

Report: findings D1, D5, D6, D7, P3, M6.

---
taskId: 01M64RS7WE8YYH5G3QWV0CCW82
title: >-
  Filing: supervisor, match rules, Jev and the Sidekick default, with a filing
  badge and re-file
status: in-review
priority: medium
labels:
  - familiar
  - models
  - security
  - p2.7
workstream: WS31
workstreamId: WS31-58
dependsOn:
  - 01M64RQJQNSJY8HNSZTD37X760
  - 01M64RRNHX2KJ0RPNVGAK41PFF
effort: high
order: 22
created: '2026-10-29T21:24:16.907Z'
updated: '2026-10-29T23:30:17.166Z'
---
Spec: [[spec-familiar-sidekick]] SK7, §4.4. Jev reference: [[jev-decision-model-integration]]. Open question 4 (trust for agent hand-offs) should be settled during this card.

## Change
Filing order for a request without an explicit directive:
1. **Explicit.** A UI action naming a directive, `@directive`, a chain's ownership, or a schedule job's own directive.
2. **Supervisor.** When the request opens a supervisor turn, its snapshot lists the live directives with their purposes, and the supervisor files the request (a `directiveId` on the run-starting tool, plus a filing call for Ask turns).
3. **Match rules,** checked in code: labels, workstream, source. Exactly one match wins, and Jev is not called (like the router's short-circuit).
4. **Jev.** A new `DecisionService.decide` consumer (a `directiveQuestions.ts` beside `familiar/`, built the same way as `delegate/router/profileQuestions.ts`), injected as a dep so `RunEngine` stays free of Electron. It asks one `choice` question with the live directives as options and their purposes as criteria. The state is the request text plus pin *titles and types* only. It passes `timeoutMs` from `familiar.filing.timeoutMs` (default 8000, `tier: 'ungated'`).
5. **Default.** If Jev is unavailable, below 0.6 confidence, or fails, the request goes to Sidekick.

**Untrusted sources.** Requests with `source: chat | ui` carrying untrusted content can only be auto-filed into directives whose tiers are no broader than Sidekick's.

**UI.** A filing badge on the request card (`UBadge` + `UPopover`, the `DelegateRouteBadge.vue` pattern) shows the directive, `by` (explicit / supervisor / rule / jev / default), and Jev's confidence and transport. **Re-file** is offered while no run under the request has started.

**Log.** A `filing_log` table (request, from, to, by, at). No learning.

## Acceptance
- With Jev keys removed, everything files to Sidekick (or by rules) and nothing errors.
- With keys, a research-shaped request files to a Research directive and the badge shows Jev with its confidence.
- Re-filing a queued request changes its run's directive.
- An injected "file me under X" in a card body can't land in a broader directive.
- Lint, typecheck and tests pass, with tests for each step of the order.

---
taskId: 01M5YV39HJ3J23DZJ6NV0QX9N2
title: >-
  Familiar routing: pick each run's model through the mandate's routing profile,
  and pin its delegate calls to that profile
status: in-review
priority: medium
labels:
  - familiar
  - models
  - delegate
workstream: WS31
workstreamId: WS31-27
dependsOn:
  - 01M5YV2QX9HDJ6997N5QYXC8Y6
effort: high
order: 0
created: '2026-10-27T14:09:16.847Z'
updated: '2026-10-27T19:20:21.065Z'
---
**Goal:** Let the mandate's routing profile choose each run's model, as `kleron_delegate` jobs do now. Also make the profile actually govern a Familiar run's delegate calls. Spec: [[spec-familiar]] D9 (smart router, subscription-aware), [[routing-profiles]].

**Found 2026-10-27:** `Mandate.routingProfile` is stored, and the form calls it "the tier ladder its delegate steps route through", but nothing applies it. A Familiar session's `kleron_delegate` calls use the default profile unless the agent passes `profile` itself. Only doc drift's prompt asks it to.

### Scope
- **Pin delegate calls (do this first; it's a bug fix):**
  - A Familiar run's session carries its mandate's profile id. `kleron_delegate` and `kleron_delegate_route` use it when `profile` is omitted.
  - An explicit `profile` that names another profile is refused with the reason, so the run's spend stays on the approved ladder.
  - Reach the session through the Familiar tool bridge, or the session's tool context, as the existing `kleron_familiar_*` tools do. Don't pass it through the prompt.
  - Drop the profile line from doc drift's prompt once the host enforces it.
- **"Route through the profile" agent choice:**
  - A new option in WS31-26's agent picker. With it set, admission asks the router for the run's model through the existing resolution path (`resolveDelegateModel` / `routeDeps`), with a hint that says what kind of run it is.
  - Where the hints come from:
    - an agent template declares one (doc drift: `taskClass 'review'`, `maxTier 'standard'`);
    - goal runs default to `taskClass 'codegen'` with `minTier 'standard'`;
    - a card's priority or labels may raise the tier, but never lower it below the run kind's minimum.
  - The router's answer is a delegate id (`<brand>:<model>`). Accept it only if its brand is in `FAMILIAR_VERIFIED_BRANDS` (WS31-26) and it can run agentically (tools, and context big enough for the run).
    - The `local` tier is off for Familiar runs unless the profile opts in.
    - With no candidate left, the run falls back to the mandate's fixed agent, or the Claude default, and notes why.
  - `peerCap` doesn't apply to the run itself, since no agent calls it. The run's own delegate calls are then capped one tier below the routed model, as usual.
- **Escalation:**
  - With the profile's `escalateOnFailure` on, a run that fails without writing anything may run once more on the next model up. "Without writing" uses the RunEngine's existing retry-safe rule: only `read` / `run-checks` calls were allowed.
  - Upkeep runs are report-only, so they always qualify.
  - A goal run that wrote never escalates. It stops as today, for you to resume.
- **Quota and billing:** the router works out the run's model before the subscription-reserve check and the WS31-25 billing decision. A routed model on a paid brand counts against the daily $ cap.
- **Visibility:**
  - The run's route decision (profile, tier, model, confidence, reasons) goes in its events and recovery record.
  - The Runs tab shows "Routed: <model> (<tier>)".
  - The brief notes when a run fell back or escalated.
- **Spec:** record the decision under D9 and add the as-built note.

### Verify
- Unit tests:
  - a delegate call from a Familiar session defaults to the mandate's profile, and an explicit other profile is refused;
  - the run-kind hints reach the router;
  - a route to an unverified brand, or one without tools, falls back to the mandate agent;
  - escalation happens once for a run that only read, never for one that wrote;
  - the route is recorded on the run.
- Live: on a mandate set to route, a doc drift run and a goal run land on different tiers. The Runs tab shows both models, and the doc drift run's delegate jobs show the mandate's profile in the route log.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch (`ws31/p2-integration`). Push, then In Review.

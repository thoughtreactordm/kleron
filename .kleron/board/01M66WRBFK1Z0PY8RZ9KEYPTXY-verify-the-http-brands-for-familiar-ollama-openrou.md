---
taskId: 01M66WRBFK1Z0PY8RZ9KEYPTXY
title: >-
  Verify the HTTP brands for Familiar (Ollama, OpenRouter): live run, steering
  and request replies
status: in-review
priority: medium
labels:
  - familiar
  - models
  - p3
workstream: WS31
workstreamId: WS31-83
dependsOn:
  - 01M66WNVCMVXE97YNE9Y4V1J85
effort: high
order: 47
created: '2026-10-30T17:12:10.992Z'
updated: '2026-10-31T02:12:40.817Z'
---
Spec: [[spec-familiar-p3]] P10, §4.6; [[spec-familiar]] D22. Harness: `.claude/ws31-live` ([[live-gate-harness]]). Field notes: [[ollama-v1-ignores-num-ctx]], [[catalog-tools-flag-unreliable]], [[delegate-routing-field-lessons]].

## Change
- Run the live Familiar scenario on the in-process HTTP agentic loop with an OpenRouter tool-calling model and a local Ollama model (native `/api/chat`, so `num_ctx` holds): the gate at the top of `HttpAgenticSession.runTool`, the `kleron_familiar_*` tools, findings, cost (OpenRouter $ into the daily cap) and the local tier.
- **Steering:** the in-process loop can take a steer between tool calls; implement it there.
- **Request replies:** continue from the session's in-process history (persist enough to survive a restart, or declare that a reply after restart seeds a new session with the thread).
- Decide which models qualify (tool-calling, context ≥ 64k, per the router's `refuseRouteCandidate`) and whether verification is per brand or per model; record it.
- Fix what breaks, then add the HTTP brands to `FAMILIAR_VERIFIED_BRANDS`. The router's local tier stays off unless the profile's `familiarLocal` is on.

## Acceptance
- The harness passes on one OpenRouter model and one Ollama model; a request answered by each accepts a reply; steering works between tool calls.
- Lint, typecheck and tests pass.

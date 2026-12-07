---
taskId: 01M7WQW77FEVGWQ9KY4997EA2Q
title: 'Agent tools over the project model: kleron_model_*'
status: done
priority: high
labels:
  - p2
workstream: WS3
workstreamId: WS3-17
dependsOn:
  - 01M7WQVV5YCVPM43HJ8V7QBNW3
branch: vivi/ws3-17-agent-tools-over-the-project-model
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/18'
order: 26
created: '2026-11-20T15:05:54.157Z'
updated: '2026-12-06T23:23:27.254Z'
---
Spec: [[spec-widget-sdk-inspectors]] (§4.3, W3).

Agents read and write the same model the inspector shows, through the same `ProjectModelService` methods. A small fixed tool set; widgets never register their own tools.

## Scope
- `src/main/kleron-tools/model.ts`, registered in `KLERON_TOOLS`:
  - `kleron_model_types`: list declared types with a short schema summary (not the full schema, to keep context small)
  - `kleron_model_query`, `kleron_model_get`: reads, `hubScope: 'read'`
  - `kleron_model_write`: gated through `requestKleronDecision`, `hubScope: 'write'`; skippable via `agents.mcp.alwaysAllow`
- Results are compact text with record refs, so agents can pass them back unchanged.
- Rich chat rendering for the write tool's permission card (show the record and the field changes).
- No model in the space → a clear tool error that says how to add `.kleron/model.json`.

## Done when
- Tool tests via `KLERON_TOOLS` in vitest (see the WS31-5 loading notes).
- In the dev instance, an agent queries the fixture, writes one record after approval, and the open inspector updates live.

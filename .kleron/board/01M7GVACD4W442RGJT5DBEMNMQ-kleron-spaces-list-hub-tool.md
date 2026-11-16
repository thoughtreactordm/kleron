---
taskId: 01M7GVACD4W442RGJT5DBEMNMQ
title: kleron_spaces_list Hub tool
status: in-review
priority: medium
labels:
  - p3
workstream: WS35
workstreamId: WS35-23
dependsOn:
  - 01M7GVA39QG2Z7FQ7NSGEG8J74
order: 25
created: '2026-11-16T00:15:10.753Z'
updated: '2026-11-16T01:08:52.379Z'
---
P3-b in [[spec-hub]].

`kleron_spaces_list`, gated by `gateHub`, returns every registered space with:
- id, name, kind, pinned;
- runtime state (live, inactive, suspended);
- status (running, idle, needs you) and its pending attention items (kind, conversation, age);
- board counts per column;
- branch.

Source it from the peek's existing data (H7, WS35-17), not a parallel aggregator. Keep the output compact, because agents call it often.

**Done when** a Hub chat can answer "what's blocking X?" and "what's live?" from this tool alone. Tested with the vitest tool harness (see the WS31-5 memory notes on loading KLERON_TOOLS).

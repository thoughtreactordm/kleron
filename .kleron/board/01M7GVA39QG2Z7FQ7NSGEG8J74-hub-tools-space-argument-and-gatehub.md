---
taskId: 01M7GVA39QG2Z7FQ7NSGEG8J74
title: 'Hub tools: space argument and gateHub'
status: in-review
priority: high
labels:
  - p3
workstream: WS35
workstreamId: WS35-21
order: 23
created: '2026-11-16T00:15:01.429Z'
updated: '2026-11-16T00:27:42.767Z'
---
P3-a in [[spec-hub]] (H30, H31, H32, H33 reads).

**Problem:** a Hub chat has no `spaceRoot` (`chatDbRouting.ts` returns undefined), so `toolRoot` (`src/main/kleron-tools/core.ts`) falls back to `getPmRoot()`. A card cut from the Hub lands in whichever space was last visible.

**Scope**
- Registry resolver: a space id or name maps to a `SpaceEntry`. An ambiguous name fails with the matches, and an unknown one fails with the list.
- Board, wiki and workstream tools gain an optional `space` argument, resolved through `toolRoot` / `kanbanFor(ctx)` / `wikiFor(ctx)` / `workstreamsFor(ctx)`.
- In Hub-scope chats a space-scoped call **without** `space` fails with the list of spaces, and there is no `getPmRoot()` fallback. Space chats keep their pinned root and ignore the argument.
- Reads work on inactive spaces too: per-root services built on demand from their `.kleron/` files (H33).
- No deletes from the Hub: card and doc delete tools refuse in Hub scope (H32).
- `gateHub` predicate in `gate.ts`, true only for Hub-scope chats; Familiar never gets it (H31). Ships in every mode (H14).

**Done when**
- A Hub chat can't write to an unnamed space.
- Names and ids both resolve.
- Reads on an inactive space work.
- Tests cover the resolver and the gate.

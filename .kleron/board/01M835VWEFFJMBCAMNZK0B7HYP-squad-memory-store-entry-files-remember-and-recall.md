---
taskId: 01M835VWEFFJMBCAMNZK0B7HYP
title: 'Squad memory store: entry files, remember and recall tools, cap in main'
status: todo
priority: high
labels:
  - familiar
  - squad
  - p2
  - memory
workstream: WS37
workstreamId: WS37-19
effort: high
order: 102
created: '2026-11-23T03:05:49.770Z'
updated: '2026-11-23T03:05:49.770Z'
---
[[spec-familiar-squad]] §9, §10 (R19, U23, U24, U25).

## Do
- **Store (U23):** one markdown file per entry at `~/.kleron/familiars/memory/<scope>/<id>.md`.
  - Frontmatter holds `type`, `scope`, `keys`, `summary`, `usedAt` and `createdAt`. The body is the markdown body.
  - Read and write it next to the domain-file loader. Reuse the `MemoryEntry` type already in shared.
  - Handle files you edit by hand: a bad frontmatter skips that entry with a warning and never breaks the job.
- **Match:** a pure function takes a Familiar, a space and the card's keys (workstream, labels, touched paths) and returns the entries in scope, ordered "about you" first, then by `usedAt`. An entry with no keys always matches within its scope.
- **`kleron_squad_remember` (U24):** add, update and retire.
  - Main enforces the cap of 50 per Familiar. At the cap, an add is refused with "merge or retire one first".
  - A `you`-scope write doesn't land. It raises a `memory` ask in Needs you, and accepting it writes the file.
- **`kleron_squad_recall` (U25):** returns entry bodies by id and bumps `usedAt`.
- Both tools are squad-only, like the other `kleron_squad_*` tools.

## Done when
- Unit tests cover matching, the cap, retiring, the `you`-scope ask and hand-edited files.
- A job can remember an entry, recall it and see `usedAt` move.

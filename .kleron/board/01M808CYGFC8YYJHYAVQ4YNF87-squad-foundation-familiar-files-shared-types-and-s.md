---
taskId: 01M808CYGFC8YYJHYAVQ4YNF87
title: 'Squad foundation: Familiar files, shared types and squad settings'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
workstream: WS37
workstreamId: WS37-1
effort: high
order: 1
created: '2026-11-21T23:52:22.796Z'
updated: '2026-11-22T01:38:48.346Z'
---
[[spec-familiar-squad]] §2, §5, §10 (R7, R18, R21, R29, U9).

Everything later cards build on: the domain file format, its loader, the shared types and the settings.

## Do
- Shared types in `src/shared/familiar/squad.ts`: `Familiar`, `SquadTrigger`, `Job`, `JobState`, `SquadAsk` (§10).
- Loader for `~/.kleron/familiars/<id>.md`:
  - Parse the frontmatter (id, name, avatar `{ species, color, accent }`, outcome, on, triggers, agent) and the playbook body.
  - Watch the folder.
  - An invalid file shows as broken in the squad list. It never throws.
- Seed **Vivi** (orange frog, amber accent; Development) and **Cid** (slate owl; Project management) on first load, both on. Write their P1 playbooks (§2). P1 triggers are `agent-todo`, `schedule` and messages only; events come in P3.
- Built-ins are removable. Keep a record of removed built-ins so the squad list can restore them (U9).
- Settings keys in `schema.ts`, with tier metadata (minTier `advanced`):
  - `squad.maxDomains` (10)
  - `squad.maxConcurrent` (2)
  - `squad.allowanceUsdPerWeek`
  - `squad.quotaReserve` (0.8)
  - `squad.maxTries` (3)
  - `squad.jobTimeoutMinutes`
  - `squad.routingConfidence`

  These are defaults with no ceilings (R7). UI wiring comes in the Squad settings card.
- Main-only service. Familiars never write these files (R3).

## Done when
- Vivi and Cid appear on first launch.
- Hand-editing a file updates the loaded squad live.
- A broken file is reported, not fatal.
- Tests cover parsing, seeding and the removed-built-in record.

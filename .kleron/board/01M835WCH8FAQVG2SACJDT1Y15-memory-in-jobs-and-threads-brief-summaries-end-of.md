---
taskId: 01M835WCH8FAQVG2SACJDT1Y15
title: >-
  Memory in jobs and threads: brief summaries, end-of-job nudge, silent
  retirement
status: todo
priority: high
labels:
  - familiar
  - squad
  - p2
  - memory
workstream: WS37
workstreamId: WS37-22
dependsOn:
  - 01M835VWEFFJMBCAMNZK0B7HYP
effort: medium
order: 105
created: '2026-11-23T03:06:06.245Z'
updated: '2026-11-23T03:06:06.245Z'
---
[[spec-familiar-squad]] §4, §9 (U16, U25, U26, U28).

## Do
- **Brief (U25):** the U16 job brief gets a Memory section listing the matched entries as `id · type · summary` lines, up to about 1.5k tokens, with a line pointing to `kleron_squad_recall` for bodies.
  - Entries that don't fit are counted, not listed.
- **Nudge (U24, U26):** the end-of-job checkpoint nudge asks the Familiar to remember what it learned.
  - It also lists entries unused for 20 or more jobs and asks the Familiar to merge or retire them. You get no ask.
  - Count jobs per Familiar for "unused", not by time.
- **Threads (U28):** a Familiar's ongoing Hub thread loads the same scoped summaries on each session start, including after compaction. It also gets the remember and recall tools.
- **Harness memory (§9):** the nudge says never to copy repo conventions into squad memory. It proposes an `AGENTS.md`/`CLAUDE.md` edit instead.

## Done when
- A job's brief shows its matched entries, and an over-budget set is cut at about 1.5k tokens.
- Telling Vivi in its thread "always use pnpm here" makes a space entry that the next Vivi job sees.

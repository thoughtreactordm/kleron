---
taskId: 01M66WN8SZECZVH93CYXJSF9Y7
title: >-
  The brief as prose: a model-written narrative, technical details behind a
  disclosure, and a date-aware time range
status: todo
priority: medium
labels:
  - familiar
  - ui
  - models
  - p2.8
workstream: WS31
workstreamId: WS31-70
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
  - 01M66WJ54NADD7875KZ6BQHXD1
effort: high
order: 34
created: '2026-10-30T17:10:29.948Z'
updated: '2026-10-30T17:10:29.948Z'
---
Spec: [[spec-familiar]] §5.10 "As built (WS31-19)" (amended 2026-10-30). Decided at the 2026-10-30 review: model prose plus Details.

## Why
The brief is an overwhelming wall of technical bullets rather than an account of the work. `produceBrief` (`src/main/familiar/brief.ts`) writes one section per access with bold headings and `- ` bullets (`list()`: Done / Failed / Parked / Interrupted), plus directives, approvals, in review and spend blocks, then contributor sections (upkeep, catalog, chains). The only prose is `summarizeBrief`: one sentence of at most 30 words (`SUMMARY_MAX` 280).

The time range is also wrong across days. `Covers ${describeSlot(since, until)} to ${describeSlot(until, until)}` passes `until` as "now" for the end label, so the end is always time-only, and a range from yesterday morning to this morning reads like "9am to 7am".

## Change
- **Narrative.** Replace the one-line summary with a short narrative written by the same tool-less, cheap-tier delegate path (`writing`, `maxTier: 'cheap'`, billed to `host:brief`). Give it the structured sections as fenced data. It writes 2–4 short paragraphs in Familiar's first-person voice (`familiarVoice.ts` tone):
  - what you asked for and why (the requests and directives worked, by intent),
  - what got done and the outcome,
  - what failed or parked, and why in plain words,
  - what's waiting on you.
  No bullet lists, no branch names, ids or dollar figures unless they matter to a decision. References use the object forms from WS31-68 (cards, docs, artifacts) so they render as chips.
- **Details.** The current deterministic sections move under a **Details** disclosure (`UCollapsible`) below the narrative, unchanged in content. Store the two parts separately (`briefs.narrative` beside the markdown, migration) so the tab and digest card can render them apart. Export writes both: the narrative, then a "Details" heading.
- **Fallback.** No model, a failed job, or the `host:brief` cap spent: write template prose from the same data (deterministic sentences, e.g. "I finished 3 of 4 WS31 cards. WS31-58 failed its checks twice and is parked."), not bullets.
- **Time range.** Format both ends with a day when the window crosses a calendar day ("Tue 28 Oct, 9:00 AM – Thu 30 Oct, 7:00 AM"; "yesterday 9:00 AM – today 7:00 AM" within a day), and time-only for both when it's one day. Put the formatter in `src/shared/familiar/wallClock.ts` beside `describeSlot`, with tests across midnight, multi-day and DST.
- **Surfaces.** The Brief tab and the feed's digest card show the narrative first and the Details disclosure after, through the Familiar markdown renderer.

## Acceptance
- A generated brief reads as prose with no bullets above Details, and the details are one click away.
- With delegates off, the brief still reads as prose.
- A brief covering two nights shows dates on both ends.
- Lint, typecheck and tests pass (`brief`, `wallClock`).

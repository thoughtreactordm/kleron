---
taskId: 01M66WPNPK1685QA1N1S9C9Z5Z
title: >-
  Schedules list and scheduling from chat: every schedule in one place, and a
  `when` on chat hand-offs
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - chat
  - p3
workstream: WS31
workstreamId: WS31-75
dependsOn:
  - 01M66WPDVMFDW561RZQ0NJ271Z
effort: medium
order: 39
created: '2026-10-30T17:11:15.920Z'
updated: '2026-10-31T00:33:54.424Z'
---
Spec: [[spec-familiar-p3]] P4, P5, §4.2 "From chat", §4.3. Open question 2 (section or tab) is settled on this card.

## Change
- **IPC.** `familiar:schedules` lists every `ScheduleSource`: name, owner (host or directive), kind (`brief`, `catalog`, `upkeep`, `request`, `deferred`), next fire, last fire and its request, paused. Actions `familiar:schedulePause`, `scheduleResume`, `scheduleRunNow`, `scheduleDelete` (recurring and deferred requests only).
- **UI.** A Schedules section (default: under Runs beside Chains; move to its own tab if it reads better). `UTable` with next fire, a kind badge, the directive, Pause/Resume, Run now, Edit (opens the directive's Schedule step, or the deferred request's time popover), Delete. Host sources (brief, catalog) link to their settings.
- **Palette.** "Familiar: Schedules".
- **Chat.** `kleron_familiar_handoff` gains `when?: RequestWhen`. From a chat agent, both `once` and `recurring` become proposal cards in the feed (P4); nothing is scheduled until you approve. The tool's description says so.

## Acceptance
- The list shows the brief, catalog refresh, upkeep jobs, a recurring request and a deferred one with correct next fire times; Pause stops a fire and Resume restores it.
- A chat agent's "re-run this every Monday" arrives as a proposal; approving schedules it.
- Lint, typecheck and tests pass.

---
taskId: 01M4RW0FRC210ZVWGRDPPGN4SN
title: 'Agents panel: tiered compact rows and sections for the narrow layout'
status: in-review
priority: medium
labels:
  - agents-panel
  - responsive
  - density
workstream: WS9
workstreamId: WS9-18
dependsOn:
  - 01M4RVZMXHGXJ60ZHCM06XKMR1
  - 01M4RVZZ77681BVDKS4ZSGKR65
order: 3
created: '2026-10-12T20:14:05.067Z'
updated: '2026-10-12T21:30:32.899Z'
---
Spec: [[spec-agents-panel-density]] (see "Narrow layout") · Findings **A1–A4, A11, B3, B5, C3** · Decisions **D1, D3, D4, D5, D8, D12** · Card 4 of 7 (after cards 2 and 3)

## Why
Every card gets the same 5–7 block treatment whatever its state. The panel is primarily a sidebar (~240–420px), so it needs to be glanceable: 1–2 lines per conversation.

## Scope
- Move the panel to `conversationGroups` and the section getters from card 2. One row per conversation. Rename or retarget `AgentRunCard` to take a `ConversationRunGroup`.
- Sections in order: **Needs input → Running → Idle → History → panel jobs** (D8).
- Make the panel the container: `@container/agents` (D1, B5).
- Row anatomy, per the spec's mockup:
  - **Line 1:** brand icon · title (`flex-1 min-w-0 truncate`) · attention pill (Needs input / Error / Timed out only, D5) · status dot with tooltip · trailing meta (relative time on Idle and History) · overflow menu.
  - **Line 2** (Needs input and Running only): primary model (mono, dimmed, truncates first, `+N` with a tooltip listing all models) · live duration · compact cost · branch (worktree runs only, never `(main)`, D12).
  - **Idle and History rows are one line.**
- Remove: the branch row, the metrics row, turns and files (D3), the agent label next to the model (A3), and the "Done" chip (A4).
- `runFormat.ts`: add a compact cost format (`<$0.01`, else 2dp), with the exact value in a tooltip (D4). Add a relative-time helper unless one already exists. Search first; e.g. the chat sidebar may have one.
- Panel header: `N running · M need input` instead of the total count (A11). Hide the parts that are zero.
- Keep the subagent and background-task blocks rendering as they are for now; card 5 collapses them. Remove their bordered box styling if that's trivial.

## Acceptance
- At 260px, an idle or history conversation takes one line and a running one takes two (plus subagents).
- A conversation with two models shows one row.
- Needs input rows sort above everything else.
- No color-only status anywhere.
- Lint and typecheck pass. Ask the user to verify in their dev instance (Kleron UI can't be previewed by agents).

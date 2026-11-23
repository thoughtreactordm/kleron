---
taskId: 01M808F7VACG29YH7MS9BSR1MP
title: Squad box in the Hub and pausing the squad or one Familiar
status: in-review
priority: medium
labels:
  - familiar
  - squad
  - p1
  - hub
  - ui
workstream: WS37
workstreamId: WS37-12
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: medium
order: 9
created: '2026-11-21T23:53:37.895Z'
updated: '2026-11-22T06:52:26.056Z'
---
[[spec-familiar-squad]] §5, §7 (R26, U3, U18). Mock: `scripts/mocks/squad` Hub tab (`MockSquadBox.vue`) and `squad2` tab D.

## Do
- **The Squad box** replaces `HubFamiliar` in the Hub's right column, below Needs you (U3). It holds:
  - a roster line per switched-on Familiar (avatar, name, what it's doing);
  - the next scheduled thing;
  - the weekly allowance meter;
  - the quota meter for the busiest subscription window;
  - **Pause squad**, plus a settings cog that opens the squad list (U7).

  No tallies; those live in the peek.
- **Pause (U18):**
  - Squad pause and per-Familiar pause, the latter from the peek or popover.
  - A running job parks at its next step, and nothing new starts.
  - While the squad is paused, a pause button sits above the Familiar tiles in the strip; clicking it resumes.
  - Pause state persists across restarts.
- **Waiting states:** a waiting reason (quota reserve or allowance) shows as a banner in the Squad box and the peek (mock tab D).
- **Off state (U12):** when Familiars are off, the box shows **Activate Familiars**. The first-run card wires up the modal.

## Done when
- Pausing the squad parks a running job and the strip shows the resume button.
- Resuming picks the job back up.
- The meters show real allowance and quota numbers.

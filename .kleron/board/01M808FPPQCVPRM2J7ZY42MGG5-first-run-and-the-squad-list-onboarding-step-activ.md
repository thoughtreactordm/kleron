---
taskId: 01M808FPPQCVPRM2J7ZY42MGG5
title: >-
  First run and the squad list: onboarding step, Activate Familiars, Squad
  settings tab
status: in-review
priority: medium
labels:
  - familiar
  - squad
  - p1
  - onboarding
  - settings
  - ui
workstream: WS37
workstreamId: WS37-14
dependsOn:
  - 01M808CYGFC8YYJHYAVQ4YNF87
  - 01M808F7VACG29YH7MS9BSR1MP
effort: medium
order: 0
created: '2026-11-21T23:53:53.109Z'
updated: '2026-11-22T17:39:45.111Z'
---
[[spec-familiar-squad]] §5, §10 (R7, U7, U9, U10, U12). Mock: `scripts/mocks/squad2` tabs A and B, `FirstRun.vue` and `AddFamiliar.vue` (first drafts).

## Do
- **"Meet your squad"** replaces the onboarding wizard's Familiar step (U10). It shows:
  - Vivi and Cid, each with an on switch, outcome and what it watches;
  - the "never" and "waits for you" lines;
  - the weekly allowance;
  - a branch-protection tip: render `BRANCH_PROTECTION_NOTE` (`shared/familiar/squad.ts`, from WS37-3).

  "Not now" leaves the Familiars off (U12). There's no migration text.
- **Activate Familiars** in the Squad box opens the same card as a `UModal`.
- **The squad list (U7)** opens from the Squad box's cog **and** from a new **Squad** tab in Settings. It shows:
  - each Familiar's on switch;
  - its domain and a Built in badge;
  - a menu: Open thread, Edit domain file, Change look, Reset to built-in, Remove;
  - a header menu with Restore removed built-ins (U9).
- **Caps (R7):** the Settings tab wires up every `squad.*` key, each with a description. The caps say plainly that they're defaults you can raise at your own risk. At the domain cap, the next switch is disabled with "Switch one off first, or raise the cap in Settings".
- **Change look** reuses `FamiliarAvatarPicker` per Familiar.
- **Not in P1:** "New Familiar" from a sentence (R11, U19) comes in P3; the button stays hidden until then.

## Done when
- A fresh profile meets the squad in onboarding.
- An existing profile with Familiars off can activate them from the Hub.
- Every `squad.*` setting is editable in the Squad tab.
- Removing and restoring a built-in works.

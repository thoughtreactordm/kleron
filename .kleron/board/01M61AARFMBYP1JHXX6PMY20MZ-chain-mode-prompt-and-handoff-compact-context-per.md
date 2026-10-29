---
taskId: 01M61AARFMBYP1JHXX6PMY20MZ
title: >-
  Chain-mode prompt and handoff: compact context per card, handoff notes,
  routing hints from effort
status: in-review
priority: high
labels:
  - familiar
  - models
  - p2.4
workstream: WS31
workstreamId: WS31-43
dependsOn:
  - 01M61AACFER1TCCRS5PQMJZHV3
effort: medium
order: 42
created: '2026-10-28T13:13:59.026Z'
updated: '2026-10-28T18:00:00.028Z'
---
**Goal:** Every card starts in a fresh session holding just enough context, and leaves a note for the next card. No transcripts, and no compaction across cards. Spec: [[spec-familiar-chains]] CH8, CH9, §4.5.

### Scope
- **Chain section in `prompt.ts`:** for runs with `recovery.chain`, it replaces the goal run's "ask to push and open a PR" task.
  - **Workstream:** its name and description, plus the wikilinks found in the description and the card body, listed by name only. Tell the agent to read what it needs and to digest long specs with `kleron_delegate`.
  - **Progress:**
    - one line per step (`WS31-28 merged abc1234 — <title>`, or `skipped — <reason>`)
    - `git log --oneline base..phase`, capped at 50 lines
    - this card's position and what comes after it, as titles only
  - **Handoffs:** the last 5 chain handoff notes in full. Older ones as one-line headlines (the first line of each note).
  - **Task:**
    - Implement this card only, and commit on the branch.
    - The host runs `<checks>` after you finish; run them yourself first.
    - Before ending, call `kleron_familiar_remember` with `handoff: true`: what you built, decisions later cards must respect, follow-ups. Keep it under ~150 words.
    - If you can't proceed, end with `kleron_task_blocked` and a reason.
    - Never push, open a PR, or move other cards.
  - Keep the section short and imperative. The prompt is the lever here, not tool descriptions (see the memory on Claude ignoring tool descriptions).
- **`kleron_familiar_remember`** gains an optional `handoff: boolean`. Inside a chain run, it writes the note with `chainId` and `taskId`.
  - Handoff notes are left out of the mandate-wide notes section, so they don't crowd out ordinary notes.
  - If a step merges without a handoff note, the host writes a one-line fallback from the commit subjects. No model call.
- **Routing hints** (`runRoute.ts`): for chain steps, map card effort to a tier.
  - `low` and `medium` → `standard`
  - `high`, `xhigh`, `max` and `ultracode` → `strong`
  - This sits on top of `GOAL_ROUTE_HINTS` and the existing priority lift. A card's preferred agent and effort still win (`runAgent.ts`).
- **Policy for chain steps:** `push` and `open-pr` are `never` for a chain step (the land run is the only one that asks). Enforce this in the run's policy; don't rely on the prompt.

### Verify
- Prompt snapshot tests for a chain step: the section is present, the push/PR task is absent, the handoff caps hold.
- Handoff scoping: mandate notes are unchanged, and the chain's notes appear only in its own steps.
- Routing tests: effort maps to tier, and the card's preferred agent overrides it.
- A chain step's attempted `git push` is denied by the gate.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.

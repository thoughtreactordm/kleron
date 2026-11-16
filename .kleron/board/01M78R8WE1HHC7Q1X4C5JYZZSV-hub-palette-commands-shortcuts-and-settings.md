---
taskId: 01M78R8WE1HHC7Q1X4C5JYZZSV
title: 'Hub palette commands, shortcuts and settings'
status: in-review
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-8
dependsOn:
  - 01M78R8PB3RGHMQSHFSXFYZR54
order: 1
created: '2026-11-12T20:48:00.447Z'
updated: '2026-11-14T19:11:08.894Z'
---
Spec: [[spec-hub]] (Navigation: Keyboard and palette, State). This is the standing policy: palette entries, shortcuts and settings keys ship with the feature.

None of this exists in the proofs. The only keyboard path today is the strip's Esc.

## Scope
- **Palette:** Go to Hub, Toggle Spaces strip (Fold/Unfold Spaces column in the Hub, matching the Spaces menu), Switch to space… (a sub-list of live and pinned spaces; picking an inactive pinned one opens it).
  - **Back to <space>** from the Hub, returning to the space still mounted behind it. The Spaces menu already offers it, and it works with one live space. The full Back to last space (switching between several live spaces) is P2.
- **Shortcuts:** bindings for Go to Hub (which also returns to the space when pressed in the Hub) and Toggle Spaces strip, chosen against the existing shortcut map with no collisions on any platform. Keyboard paths go straight to their destination, with no preview step.
- **Settings:**
  - `hub.stripOpen` in `src/shared/settings/schema.ts`, default `false`.
  - `hub.columnExpanded` (the Hub's Spaces column full or folded, the proof's `hubColumnExpanded`), default `true`, and the right column's collapse state, if WS35-6 didn't already add them.
  - In `metadata.ts` give each `tier: 'ungated'` with a reason comment (the Hub ships in every mode, H14).
  - Wire them into the matching tab in `src/renderer/src/components/settings/`.
- Add rows to the Tier decisions table in `spec-experience-modes` if a call there isn't obvious.

## Done when
- `__tests__/modes.test.ts` passes.
- The shortcuts show in the shortcut reference.
- Lint and typecheck pass.

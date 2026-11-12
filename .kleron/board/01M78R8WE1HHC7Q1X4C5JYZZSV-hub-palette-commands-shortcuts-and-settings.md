---
taskId: 01M78R8WE1HHC7Q1X4C5JYZZSV
title: 'Hub palette commands, shortcuts and settings'
status: todo
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-8
dependsOn:
  - 01M78R8PB3RGHMQSHFSXFYZR54
order: 69
created: '2026-11-12T20:48:00.447Z'
updated: '2026-11-12T20:48:00.447Z'
---
Spec: [[spec-hub]] (Navigation: Keyboard and palette, State). This is the standing policy: palette entries, shortcuts and settings keys ship with the feature.

## Scope
- **Palette:** Go to Hub, Toggle Spaces strip, Switch to space… (a sub-list of live and pinned spaces; picking an inactive pinned one opens it).
  - Back to last space is P2 (it needs several live spaces). Leave it out.
- **Shortcuts:** bindings for Go to Hub and Toggle Spaces strip, chosen against the existing shortcut map with no collisions on any platform. Keyboard paths go straight to their destination, with no preview step.
- **Settings:**
  - `hub.stripOpen` goes in `src/shared/settings/schema.ts`, default `false`. In `metadata.ts` give it `tier: 'ungated'` with a reason comment (the Hub ships in every mode, H14).
  - The collapse state of each Hub column goes there too if the previous card didn't already add it.
  - Wire them into the matching tab in `src/renderer/src/components/settings/`.
- Add rows to the Tier decisions table in `spec-experience-modes` if a call there isn't obvious.

## Done when
- `__tests__/modes.test.ts` passes.
- The shortcuts show in the shortcut reference.
- Lint and typecheck pass.

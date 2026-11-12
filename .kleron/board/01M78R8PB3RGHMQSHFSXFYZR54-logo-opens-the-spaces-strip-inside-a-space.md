---
taskId: 01M78R8PB3RGHMQSHFSXFYZR54
title: Logo opens the Spaces strip inside a space
status: todo
priority: high
labels:
  - p1
workstream: WS35
workstreamId: WS35-7
dependsOn:
  - 01M78R8EYN1M42W9V9YAYM6F7A
order: 68
created: '2026-11-12T20:47:54.209Z'
updated: '2026-11-12T20:47:54.209Z'
---
Spec: [[spec-hub]] (H15 to H18, Navigation).

The Kleron logo becomes the way to the Hub: clicking it shows the other spaces before you jump to one.

## Scope
- **Logo** (`Logo.vue` usages in `TopMenu.vue`, all three platform branches): becomes a button with tooltip "Spaces", a hover state, and `aria-expanded` bound to the strip. It stays in its current position. The About modal's large logo is untouched.
  - In a space, a click toggles the strip.
  - On the Hub, a click toggles the Spaces column between full width and the strip.
- **In-space strip**: mounts the `SpacesStrip` component from the previous card as a shell column on the window's left edge, outside Dockview.
  - It pushes the grid (narrows it) rather than overlaying it, so it never sits under the Preview or Artifact native views. Check that those views' bounds update when the strip opens and closes.
  - Transparent background, so `surface.canvas` shows through, with no divider. It must read as separate from the Explorer edge rail next to it in the Agentic and Designer presets.
  - Esc closes it while focus is inside.
  - The open state is remembered across space switches and restarts (settings key in the next card; default closed).
- The strip's Hub button routes to the Hub. A tile click switches space. The strip stays in the same place across the Hub ↔ space transition, so only the area to its right changes.
- Don't add `api.addPanel` or any Dockview edge group for this. It's shell chrome, not a panel.

## Done when
- Toggling the strip doesn't jank the terminals or editor (one reflow), and native views stay aligned.
- Checked in the user's dev instance on the Agentic and Minimal presets.
- Lint and typecheck pass.

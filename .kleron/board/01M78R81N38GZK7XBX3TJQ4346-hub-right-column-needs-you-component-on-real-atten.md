---
taskId: 01M78R81N38GZK7XBX3TJQ4346
title: 'Hub right column: Needs-you component on real attention items'
status: in-review
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-4
dependsOn:
  - 01M78R7N2280FYERKW5A04XJ0S
order: 10
created: '2026-11-12T20:47:33.026Z'
updated: '2026-11-14T05:22:51.226Z'
---
Spec: [[spec-hub]] (H7, Layout). Mockups: `docs/plans/hub-layouts/` (E's inbox).

The proof already built the Familiar half: `HubFamiliar.vue` reuses `FamiliarInbox` (Tell bar included) in a compact layout (the `FAMILIAR_COMPACT` injection, with `FamiliarPanel` forcing it off), opens Vivi's other tabs in a slideover, and shows a `PanelEmpty` with Open Settings when Familiar is off or couldn't start. **That disabled state is the chosen behaviour.** Keep it; the column doesn't hide when Familiar is off.

## Scope
- **Needs you component.** Pull the inline section out of `Hub.vue` into its own component. Hide it when the list is empty.
- **Real source.** The proof feeds it from the mock strip attention. In P1 the cross-space feed doesn't exist yet (P3), so drive it from the current space's open attention items (permission prompts, `ask_user`, Familiar approvals) from existing stores.
- **Item shape.** Change the proof's `{ space, label, at }` to `{ spaceId, kind, createdAt, … }`, so P3 only swaps the source. The masthead's "N need you" badge reads the same list.
- Keep the column's width (`clamp(22rem, 32%, 32rem)`). Narrow widths (the column is `hidden lg:flex`) are handled by the collapse card.
- The peek (H7, swapping the column when a space card is selected) is P2. Leave it out.
- The familiar is not gendered: say "Vivi" or "it" in all copy.

## Done when
- The feed, replies and Tell Vivi behave the same as in the Familiar panel.
- Needs you shows the current space's real items and clears when they're resolved.
- Lint and typecheck pass.

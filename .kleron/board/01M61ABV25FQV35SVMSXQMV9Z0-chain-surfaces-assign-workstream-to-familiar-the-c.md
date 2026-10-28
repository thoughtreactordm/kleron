---
taskId: 01M61ABV25FQV35SVMSXQMV9Z0
title: >-
  Chain surfaces: Assign workstream to Familiar, the Chains section, brief
  contributor, palette and settings
status: todo
priority: medium
labels:
  - familiar
  - ui
  - kanban
  - p2.4
workstream: WS31
workstreamId: WS31-46
dependsOn:
  - 01M61ABEBZD5J4KPZ7ZMBJP717
effort: high
order: 13
created: '2026-10-28T13:14:34.434Z'
updated: '2026-10-28T14:02:08.081Z'
---
**Goal:** You can hand Familiar a workstream from the board, and see where the chain stands without opening runs. Spec: [[spec-familiar-chains]] CH1, CH12, §4.8.

### Scope
- **Board:**
  - **Assign to Familiar…** goes on the workstream's context menu and in the Manage Workstreams detail view.
  - It opens a `UModal` form:
    - the mandate (active project mandates for this project)
    - label filters, include and exclude, as a typeahead like the kanban label filter
    - the run window
    - an optional chain $ cap
    - a preview of the eligible cards in order, with human-only cards marked, computed with `chainSelect`
  - **Release** goes in the same places.
  - Show an "Owned by Familiar" `UBadge` on the workstream header or chip.
  - Cards in an active step keep the existing Familiar assignee chip (WS31-12).
- **Familiar panel:** a **Chains** section at the top of the Runs tab.
  - Each episode shows: workstream, episode number, phase branch, status and `waitReason`, spend.
  - The step list shows each card as merged (sha), current, pending, skipped or human-only. Clicking a step opens its run.
  - Pause / Resume / Stop / Release buttons.
  - The runs table groups chain runs under their chain.
- **Brief:** a `BriefContributor` with a chain section: steps merged since the last brief, the current step, waits and parks, and anything waiting on you (approvals, the next-episode merge, human-only cards).
- **Palette:** **Familiar: Assign workstream…** (pick the workstream, then the same form) and **Familiar: Show chains**.
- **Settings:** a "Chains" group in `SettingsFamiliar.vue` with `familiar.chain.retries`, `familiar.chain.maxCoordinatorTurns` (stored now, used by the coordinator card) and `familiar.chain.checkTimeoutMinutes`, if the earlier cards haven't wired them already. All are `tier: 'ungated' // sub-setting of familiar.enabled`.
- Nuxt UI only. Reuse `KanbanCardPopover` patterns for per-card actions. No scoped CSS.

### Verify
- Assign from the board and from the palette creates an ownership. The preview order matches what the chain runs.
- The Chains section updates live through the `chains` topic. Pause, Resume, Stop and Release work.
- The brief shows the chain section.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.

---
taskId: 01KYDJXEE805BWWZWWNY6K6339
title: 'Preload bridge, open-handler, and ArtifactPanel registration'
status: in-review
priority: high
labels:
  - artifacts
  - preload
  - renderer
  - panels
workstream: WS14
workstreamId: WS14-3
dependsOn:
  - 01KYDJX1HQ8NNAVQCM59TA2T7N
effort: medium
order: 4
created: '2026-07-25T21:29:18.534Z'
updated: '2026-07-25T23:05:15.285Z'
---
Wire `kleron:open-artifact` through to a registered multi-instance panel. Spec: [[spec-artifacts]] §7.

Panel plumbing is already generic — `layout.addInstancePanel(baseId, opts)` (`src/renderer/src/stores/layout.ts:393`) handles unique-id generation, `{ instanceId }` params, positioning and constraints. **Do not write a bespoke `nextInstanceId()`**; the draft spec's plan for one is obsolete.

### Scope
- `onKleronOpenArtifact(cb)` in `src/preload/index.ts` + `src/preload/index.d.ts`, mirroring `onKleronOpenDoc` (`index.ts:1022`).
- `src/renderer/src/composables/useArtifactOpenHandlers.ts` mirroring `useWikiOpenHandlers.ts`; registered once in `App.vue`.
- `PANEL_METADATA.artifact` in `@shared/panels` with `multiInstance: true` and a right-side `defaultSlot`.
- Register `artifactPanel` in the `PanelHost.vue:43` components map. Stub `ArtifactPanel.vue` here — real renderers land in WS14-5/WS14-6.
- `src/renderer/src/composables/useArtifactPanel.ts` mirroring `useMediaPanel.ts`: instance-keyed `entries` map, reuse-else-spawn (re-opening a known `artifactId` activates the existing panel rather than duplicating).
- **Adjacent group, not a chat tab:** `addInstancePanel('artifact', { extraParams: { artifactId }, referenceId: 'chat', direction: 'right' })`.
- Standing policy: command palette entry, shortcut binding, and `artifacts.enabled` settings key wired into the settings tab (schema alone doesn't surface in UI).

### Verify
- Agent-triggered `kleron:open-artifact` opens a panel beside chat in its own group.
- Re-firing for the same `artifactId` focuses the existing panel; a different id spawns a second.
- Panel survives a layout save/restore cycle.
- `npm run lint && npm run typecheck`.

### Lifecycle
Gates WS14-5, WS14-6, WS14-7, WS14-11. Push → in-review.

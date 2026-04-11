# Wire builder:proposeEdit IPC + capability ladder dispatch

**Branch:** `phasex/wsd-propose-edit-ipc`
**Card:** https://www.notion.so/33c735a359b281b39dc7ec988c8bc329
**Phase:** Phase X — Builder Mode (WS-D: Live Edit Engine & Diff Gate)

## Summary

Implements the full proposeEdit IPC surface and the LiveEditEngine + blast-radius classifier that powers it. This branch delivers two WS-D cards in one merge: the engine/classifier card and the IPC wiring card.

- **LiveEditEngine** (`src/main/builder/liveEditEngine.ts`) — propose/apply/discard/undo/upgradeTier with tier gate logic. `resolvedTier <= activeTier` enforcement; architecture-tier edits hard-refused.
- **Blast-radius classifier** (`src/main/builder/blastRadiusClassifier.ts`) — Parses Vue SFC via `@vue/compiler-sfc`, routes edits to copy/styles/markup/data/logic per block. Multi-block edits collapse to highest tier. Classification failure hard-rejects.
- **IPC handler** (`src/main/ipc/builderProposeEditIpc.ts`) — Registers `builder:proposeEdit`, `applyProposal`, `discardProposal`, `refineProposal`, `undoLastProposal`, `upgradeTier` channels via `ipcMain.handle`. Uses `BuilderIpcEnvelope`/`BuilderIpcResult` protocol.
- **Preload bridge** (`src/preload/builder.ts`) — Extended `BuilderApi` with typed proposal lifecycle methods.
- **Shared types** (`src/shared/builder/types.ts`) — Added 6 new `BUILDER_CHANNELS` entries for the proposal lifecycle.
- **Tier upgrade logging** — Upgrades logged locally with selectionId, oldTier, newTier, timestamp.

## Files Changed

- `src/main/builder/liveEditEngine.ts` — New: LiveEditEngine class with propose/apply/discard/undo/upgradeTier
- `src/main/builder/blastRadiusClassifier.ts` — New: Vue SFC blast-radius classifier
- `src/main/ipc/builderProposeEditIpc.ts` — New: IPC handler registration for all 6 proposal channels
- `src/main/index.ts` — Register `registerBuilderProposeEditHandlers()` on app ready
- `src/preload/builder.ts` — Extend BuilderApi with proposal lifecycle methods
- `src/shared/builder/types.ts` — Add PROPOSE_EDIT, APPLY_PROPOSAL, DISCARD_PROPOSAL, REFINE_PROPOSAL, UNDO_LAST_PROPOSAL, UPGRADE_TIER channels

## Test Plan

- [ ] `npm run build` succeeds
- [ ] `npx eslint` passes on all new files
- [ ] Verify `BUILDER_CHANNELS` includes all 6 new proposal channels
- [ ] Verify `classifyBlastRadius` routes `<style>` edits to `styles` tier
- [ ] Verify `classifyBlastRadius` routes `<script>` edits to `logic` tier by default
- [ ] Verify multi-block edits collapse to the highest tier
- [ ] Verify architecture-tier edits throw `ArchitectureTierError`
- [ ] Verify `tierGate` is returned when `resolvedTier > activeTier`
- [ ] Verify `upgradeTier` rejects downgrades and insufficient upgrades

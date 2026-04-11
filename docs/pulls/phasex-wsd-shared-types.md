# Define proposeEdit / ApplyResult / ApplyState shared types + capability ladder module

**Branch:** `phasex/wsd-shared-types`
**Card:** https://www.notion.so/33c735a359b2811cba97cdc76fb9c467
**Phase:** Phase X — Builder Mode (WS-D: Live Edit Engine & Diff Gate)

## Summary

Adds the shared TypeScript types for the WS-D live edit engine and the capability ladder module, establishing the single source of truth for the proposeEdit tool surface and apply-path state machine.

- **proposeEdit types** — `ProposeEditInput`, `ProposeEditResult`, `ApplyResult`, `UndoResult`, `HmrOutcome`, `ApplyState`, `CapabilityTier`, `TierGate` exported from `src/shared/builder/types/proposeEdit.ts`. Shapes match WS-D spec §Architecture verbatim.
- **Capability ladder module** — `CAPABILITY_TIERS` (canonical ordered array) and `tierRank()` function exported from `src/shared/builder/capability/ladder.ts`. Tier ordering matches charter §3.5: copy → styles → markup → data → logic → architecture.

## Files Changed

- `src/shared/builder/types/proposeEdit.ts` — New file: all proposeEdit-related shared types (8 exports)
- `src/shared/builder/capability/ladder.ts` — New file: canonical tier list and tierRank() function

## Test Plan

- [ ] Verify `src/shared/builder/types/proposeEdit.ts` exports `ProposeEditInput`, `ProposeEditResult`, `ApplyResult`, `UndoResult`, `HmrOutcome`, `ApplyState`, `CapabilityTier`, `TierGate`
- [ ] Verify `src/shared/builder/capability/ladder.ts` exports `CAPABILITY_TIERS` and `tierRank()`
- [ ] Confirm `tierRank('copy') === 0` and `tierRank('architecture') === 5` (charter §3.5 order)
- [ ] Confirm `npm run typecheck` passes with no errors
- [ ] Confirm `npm run build` succeeds

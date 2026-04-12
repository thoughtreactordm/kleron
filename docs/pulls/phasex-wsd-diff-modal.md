# Build DiffModal.vue (floating, draggable, keyboard-driven, single global position)

**Branch:** `main`
**Card:** https://www.notion.so/33c735a359b281e396a2c489afcbfc92
**Phase:** Phase X — Builder Mode (WS-D: Live Edit Engine & Diff Gate)

## Summary

Implements the renderer-side DiffModal component — the keyboard-driven floating diff review surface that is the UX centerpiece of the Phase X live edit engine.

- **DiffModal.vue** (`src/renderer/src/components/builder/DiffModal.vue`) — Floating, teleported-to-body modal with draggable header, unified diff display, tier-upgrade banner (when `tierGate` is non-null), and keyboard shortcut capture (`y` apply, `n`/`Esc` discard, `e` refine, `o` open in CODE, `Enter` confirm tier upgrade). Focus is stolen on open and returned to the previous element on close. Compact layout targets no-scroll for single-hunk diffs.
- **useDiffModalPosition composable** (`src/renderer/src/composables/builder/useDiffModalPosition.ts`) — Manages the single global diff modal position with 300ms debounced persistence to `settings.json` at `builder.diffModal.position`. Supports flush-on-close and reset-to-center.
- **Settings schema** (`src/shared/settings/schema.ts`) — Added `builder.diffModal.position` key (`{ x: number; y: number }`, default `{ x: -1, y: -1 }` sentinel for "center on next open") to `SettingsSchema`, `SETTINGS_DEFAULTS`, and `SETTINGS_METADATA`.
- **Settings UI** (`src/renderer/src/views/Settings.vue`) — Wired position display and reset button into the Builder settings section per project convention.

## Files Changed

- `src/renderer/src/components/builder/DiffModal.vue` — New: floating diff modal component
- `src/renderer/src/composables/builder/useDiffModalPosition.ts` — New: debounced position persistence composable
- `src/shared/settings/schema.ts` — Add `builder.diffModal.position` setting key, default, and metadata
- `src/renderer/src/views/Settings.vue` — Add position reset UI in Builder section

## Test Plan

- [ ] Verify `DiffModal.vue` exists at `src/renderer/src/components/builder/DiffModal.vue`
- [ ] Verify keyboard `y` emits `apply` (only when `tierGate` is null)
- [ ] Verify keyboard `n` and `Esc` both emit `discard`
- [ ] Verify keyboard `e` emits `refine`
- [ ] Verify keyboard `o` emits `openInCode`
- [ ] Verify keyboard `Enter` emits `upgradeTier` when `tierGate` is non-null
- [ ] Verify focus is stolen to the modal on open (previous active element saved)
- [ ] Verify focus is returned to the previous element on close
- [ ] Verify dragging the header repositions the modal via pointer events
- [ ] Verify position is persisted to `settings.json` under `builder.diffModal.position` with debounce
- [ ] Verify position persistence is single global (not per-file or per-worktree)
- [ ] Verify tier-upgrade banner renders when `tierGate` prop is non-null
- [ ] Verify `y` is blocked (not emitted) when `tierGate` is non-null
- [ ] Verify single-hunk diffs fit without scrollbar (compact layout, `max-h-[80vh]`)
- [ ] Verify `builder.diffModal.position` appears in Settings.vue Builder section with reset button
- [ ] Verify `npm run build` succeeds with no type errors
- [ ] Verify `npx eslint` passes on all new files

# feat: Spec view with editor menus and two-panel layout

**Branch:** `phase1/spec-view` → `main`

## Summary

- **Spec store & persistence**: Adds spec store with file-based persistence for `.md` docs
- **UEditor integration**: Rich markdown editor with custom SpecToolbar, slash commands (`/`), and emoji picker (`:`)
- **Two-panel layout**: Resizable split (editor left, timeline right) with draggable handle
- **File explorer wiring**: Open `.md` files from file explorer into Spec editor; live refresh via `fs.watch`
- **Timeline**: stdout parser, spawn/exit events, store, and UI wired to terminal lifecycle
- **Sample spec**: Adds `docs/specs/test-spec.md` for quick testing

## What This Unlocks

Completes the Spec → Code workflow foundation. Users can author specs in the IDE, view them alongside the timeline, and reference them when dispatching agents in Phase 1+.

## Notes

- Slash menu items: Paragraph, headings 1–3, bullet/ordered/task lists, blockquote, code block, divider
- Emoji items grouped by Status, Progress, Ideas, Tech, People, Priority

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Spec view loads with empty state or `newDoc()` default
- [ ] Type `/` in editor → suggestion menu appears with blocks
- [ ] Type `:` in editor → emoji menu appears
- [ ] Drag resize handle → left/right panels resize correctly
- [ ] Open `.md` from file explorer → content loads in Spec editor

## Changes

| File                                                 | Change                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| `src/renderer/src/composables/useEditorMenuItems.ts` | New composable: suggestion + emoji items                                       |
| `src/renderer/src/views/Spec.vue`                    | UEditorDragHandle, UEditorSuggestionMenu, UEditorEmojiMenu, useEditorMenuItems |
| `docs/specs/test-spec.md`                            | Sample spec for testing                                                        |

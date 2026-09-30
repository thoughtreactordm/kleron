---
taskId: 01M3HW9Y5WV4XV48XZTZT735SJ
title: >-
  Migrate hand-rolled renderer error toasts and local failure helpers to
  notifyError
status: backlog
priority: medium
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-3
order: 120
created: '2026-09-27T16:48:51.883Z'
updated: '2026-09-27T16:48:51.883Z'
---
Around 42 renderer files call `useToast().add({ color: 'error', ... })` directly, with inconsistent icons, differing timeouts, and no shared deduplication. Local helpers such as `failToast` and `toastLayoutWarning` reimplement toast logic in isolation. This card migrates hand-rolled error toasts to `notifyError` (`src/renderer/src/utils/notifyError.ts`), retires the local helpers, and standardizes error titles, descriptions, and icons.

### Scope

- `src/renderer/src/composables/useOuroPaletteCommands.ts`: retire `failToast` (~line 61) in favor of `notifyError`.
- `src/renderer/src/stores/layout.ts`: retire `toastLayoutWarning` (~line 649) in favor of `notifyError` (warning-coloured toasts may need a `color` option on the helper).
- ~42 renderer files calling `useToast().add` with `color: 'error'` in `src/renderer/src/`:
  - Pinia stores (e.g. `stores/chat.ts`, `stores/git.ts`, `stores/settings.ts`, `stores/terminal.ts`).
  - Panel and modal components in `components/` (chat, kanban, wiki, ouro, settings, agents, explorer).
  - Renderer composables in `composables/`.
- Standardize icons to `i-lucide-circle-alert` (the `notifyError` default) or a relevant domain icon, and unify title and description formats.

### Acceptance

- [ ] `failToast` in `useOuroPaletteCommands.ts` and `toastLayoutWarning` in `layout.ts` are removed.
- [ ] Hand-rolled `useToast().add({ color: 'error', ... })` calls across the ~42 files are replaced with `notifyError`.
- [ ] Migrated call sites use the shared 3-second deduplication window.
- [ ] Icons and message structure are consistent across migrated components.

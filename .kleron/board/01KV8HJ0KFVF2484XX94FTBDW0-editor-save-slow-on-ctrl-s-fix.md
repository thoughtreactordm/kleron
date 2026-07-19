---
taskId: 01KV8HJ0KFVF2484XX94FTBDW0
title: Editor save slow on Ctrl+S (fix)
status: backlog
priority: high
labels:
  - editor
  - renderer
  - monaco
  - bug
workstream: WS8
workstreamId: WS8-2
effort: high
order: 2
created: '2026-06-16T15:42:17.711Z'
updated: '2026-06-16T15:42:17.711Z'
---
**Agent:** _tbd_ (effort: high) · fix Ctrl+S performance; format-on-save is blocking, scales with file size.

**Goal:** **Keep format-on-save enabled** but make **both Ctrl+S and blur-save paths fast + consistent**. Today: Ctrl+S path (`formatBeforeSave`) does sync whole-doc formatting (slow >500ms on large files); blur/window-focus path skips formatting (fast). Make formatting non-blocking (worker/idle) or **incremental** (changed ranges only).

### Scope
- `src/renderer/src/components/code/CodeTab.vue:205-234` — `doSave()` calls `formatBeforeSave(editor, model)` (~:222) when `editor.formatOnSave` is ON — synchronous Prettier full-document.
- `src/renderer/src/components/code/CodeTab.vue:338-342` — blur path (`onDidBlurEditorText`) calls `saveTab()` directly **without** formatting → fast.
- `src/renderer/src/monaco/prettierFormatter.ts:156-174` — `formatWithPrettier()` async, full-source; awaited in `formatBeforeSave` → UI freeze until plugins load + format completes. Full-doc replacement at `:223-244`.
- `src/renderer/src/stores/code.ts:234` — `saveTab()` coalesces concurrent saves; model is fine, issue is formatter latency in the critical path.

### Verify
- 500KB JS file: Ctrl+S keeps UI responsive (<100ms feedback); format completes off-main-thread or after write.
- Blur-save path unchanged (fast); both paths produce identical formatted output.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Critical bug; blocks ship. Fix strategies: (A) defer Prettier to idle + release model lock immediately; (B) Prettier web worker; (C) incremental (only changed ranges). Recommend C+A. Push → in-review. Context: [[pre-1-0-backlog-triage]].

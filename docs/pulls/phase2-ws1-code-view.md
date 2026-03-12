# Phase 2 WS1 — Code View with Monaco Editor

**Branch:** `phase2/ws1-code-view` → `main`

## Summary

Implement Code View with Monaco-based editors per Phase 2 orchestration. Replaces the Code.vue placeholder with a full tabbed editor: open files from the Explorer as CodeTabs, edit with Monaco (Ctrl+S save), close with unsaved-changes confirmation. Integrates with the existing Spec view via `useFileOpen` routing (.md → Spec, others → Code).

## Commits

1. **feat(code): add CodeTab type and languageFromExt util** — `CodeTab` interface and `languageFromExt()` for Monaco language IDs (ts/js/vue/json/md/css/html/py, etc.)
2. **feat(code): add code store for tab state** — Pinia `useCodeStore`: openFile, closeTab, setActive, markDirty, markSaved
3. **feat(code): add useFileOpen composable for file routing** — .md → Spec view; other files → Code view with new CodeTab
4. **feat(code): add CodeTab component with Monaco editor** — `VueMonacoEditor` per tab, Ctrl+S save, markDirty on change
5. **feat(code): add CodeView with tab strip and close-confirm** — UTabs, empty state, UModal for unsaved changes before close
6. **feat(code): wire FileExplorer and router to CodeView** — FileExplorer double-click opens files via useFileOpen; router /code → CodeView.vue; remove Code.vue placeholder

## Changes

| File                                           | Change                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/renderer/src/types/code.ts`               | New: `CodeTab` interface (id, filepath, title, language, content, savedContent, isDirty) |
| `src/renderer/src/utils/languageFromExt.ts`    | New: Maps file extensions to Monaco language IDs                                         |
| `src/renderer/src/stores/code.ts`              | New: Pinia store for tabs, activeTabId, openFile, closeTab, markDirty, markSaved         |
| `src/renderer/src/composables/useFileOpen.ts`  | New: Central routing — .md → Spec, else → Code view with new tab                         |
| `src/renderer/src/components/code/CodeTab.vue` | New: Monaco editor tab, Ctrl+S save                                                      |
| `src/renderer/src/views/CodeView.vue`          | New: Tab strip, empty state, close-confirm modal                                         |
| `src/renderer/src/components/FileExplorer.vue` | Wire double-click to useFileOpen, provide activeFilePath from codeStore                  |
| `src/renderer/src/router.ts`                   | /code route → CodeView.vue                                                               |
| `src/renderer/src/views/Code.vue`              | Removed (placeholder)                                                                    |

## What's not included

- Review view / diff handling (WS-4) — `useFileOpen` has a TODO stub
- LSP / language server integration

## Test Plan

- [ ] `npm run dev` starts without errors
- [ ] Code view shows empty state when no tabs open
- [ ] Double-click .ts/.vue/.json in Explorer → opens in Code view as new tab
- [ ] Double-click .md in Explorer → opens Spec view (unchanged)
- [ ] Edit file → tab shows ● for dirty; Ctrl+S saves and clears ●
- [ ] Close dirty tab → confirmation modal; Cancel keeps tab; Close discards
- [ ] Multiple tabs switch correctly; close tab selects adjacent

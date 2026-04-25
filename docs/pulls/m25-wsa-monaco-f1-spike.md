# Research: Unify Command Palette with Monaco F1

**Branch:** `m25/wsa-monaco-f1-spike`
**Card:** https://www.notion.so/34c735a359b2812f8cc3cdf6cef705de
**Phase:** M2.5 QoL Polish

## Summary

Research spike determining feasibility of unifying AllUrBase's command palette with Monaco Editor's F1 action list, plus screenshot capture for preview panel context cards and a CDP-native source mapping design spike.

- **Monaco F1 research document** — Investigated all five research questions (action injection both directions, single UI overlay, API surfaces, performance). Concluded "Fully feasible" via Approach A (inject Monaco actions into our palette). Drafted a 7-step implementation plan with ~2.5-3 dev-day estimate. Decision recorded: proceed in a future M2.5 phase.
- **Capture-phase shortcuts + Monaco action injection** — Wired `editor.getActions()` enumeration and registered preview-mode keyboard shortcut capture so Monaco actions can be discovered at runtime.
- **Screenshot capture toggle + on-demand capture** — Added `preview.captureScreenshots` sticky setting with toolbar camera toggle, on-demand `preview:capture-screenshot` command, and full LLM context pipeline (save PNG to temp, embed file path in serialized context, render in context card UI).
- **Source mapping fix** — Updated `buildPreviewText()` to use the editable element's source data (file/line/column/snippet) instead of the pointed element, which typically has no source binding.
- **Screenshot temp file cleanup** — Added startup cleanup of `%TEMP%/allurbase-screenshots/` to prevent orphan accumulation across sessions.
- **CDP-native source mapping design spike** — Wrote design doc for replacing the Vite plugin dependency with CDP-native + framework runtime introspection for zero-config source mapping of any web project.

## Files Changed

- `docs/m25/monaco-f1-research.md` — Research document: feasibility assessment, API analysis, 3 approaches evaluated, implementation plan
- `docs/spikes/cdp-native-source-mapping.md` — Design spike for CDP-native source mapping (Vue `__file`, React `_debugSource`, CSS source locations)
- `src/main/index.ts` — New `screenshot:saveTempFile` IPC handler (base64 data URI to PNG on disk) + startup cleanup of temp screenshot directory
- `src/preload/index.ts` — Exposed `screenshotSaveTempFile` bridge method
- `src/preload/index.d.ts` — Type declaration for `screenshotSaveTempFile`
- `src/shared/settings/schema.ts` — Added `preview.captureScreenshots` setting (type, default, metadata)
- `src/shared/commands.ts` — Added `preview:toggle-screenshot-capture` and `preview:capture-screenshot` command seeds
- `src/renderer/src/composables/useBuilder.ts` — Reads `captureScreenshots` setting to control `withScreenshot` flag; exposed `captureScreenshot()` method
- `src/renderer/src/composables/usePreviewCommands.ts` — Registered two new screenshot commands in the command palette
- `src/renderer/src/stores/contextCards.ts` — Added `patchMetadata()` action; `formatCard()` now includes `screenshotPath` and source mapping in serialized output
- `src/renderer/src/stores/code.ts` — Updated `buildPreviewText()` to accept both pointed and editable elements for source context
- `src/renderer/src/components/panels/PreviewPanel.vue` — Camera toggle button in toolbar; on-demand capture handler with disk persistence; event listener wiring
- `src/renderer/src/components/chat/ContextCardPreview.vue` — Renders screenshot image from `metadata.screenshotDataUri` above code content
- `src/renderer/src/components/chat/ContextCardChip.vue` — Shows screenshot thumbnail in chip when available
- `src/renderer/src/components/CommandPalette.vue` — Capture-phase shortcut support for Monaco action injection
- `src/renderer/src/App.vue` — Wiring for new composable lifecycle
- `src/renderer/src/views/Settings.vue` — "Capture Screenshots" toggle in Preview > Inspection section

## Test Plan

- [ ] Research document exists at `docs/m25/monaco-f1-research.md` with feasibility assessment
- [ ] Research document includes implementation plan with effort estimate
- [ ] Decision recorded in research document for future milestone reference
- [ ] Toggle camera icon in preview panel toolbar — setting persists across panel close/reopen
- [ ] With toggle ON, pick an element — context card shows screenshot image in preview popover
- [ ] With toggle OFF, pick an element — context card has no screenshot
- [ ] With toggle OFF, run `preview:capture-screenshot` from palette — screenshot captured on demand for current selection
- [ ] Screenshot file path appears in serialized context (verify LLM receives it)
- [ ] Context card chip shows screenshot thumbnail when screenshot exists
- [ ] "Capture Screenshots" toggle appears in Settings > Preview > Inspection
- [ ] Restart app — `%TEMP%/allurbase-screenshots/` is cleaned on startup
- [ ] Source mapping (file, line, snippet) appears in context card preview text when editable element has source binding

# WS5-3: Professor contextual surfacing and proactive tips

**Branch:** `0.9/ws5-3-professor-p3`
**Card:** `01KV8HTK24K6C3YM980XTV7RBC` — Professor P3 — contextual surfacing + proactive tips
**Phase:** 0.9 — Project Management Layer / WS5 Professor

## Summary

Adds just-in-time Professor lesson resurfacing on top of the P1 lesson store. Approved lessons can now be matched against active file, terminal command, or agent-provided topic context, then surfaced as low-friction UI guidance and agent-readable MCP output.

- **Contextual lesson matching** — Extends `ProfessorService` with deterministic tag/title/content scoring, confidence thresholds, and bounded result limits for `fileExt`, `command`, and `topic` context.
- **Ambient renderer surfacing** — Adds `useProfessorContext()` to watch active editor files and command-backed terminal tabs, then log new contextual tips, pin a `professor-tip` context card, and show a neutral auto-dismiss toast.
- **Agent access** — Adds `kleron_professor_contextual_tips` to the shared Kleron tool registry so both MCP-attached CLI agents and HTTP-agentic adapters can request top contextual matches with confidence and reasons.
- **Professor panel log** — Adds a Contextual Tips section with recent tips, confidence, matched terms, dismissed state, and a "Why this tip?" popover.
- **Typed bridge and settings copy** — Adds shared contextual Professor types, IPC/preload methods, context-card presentation metadata, and updates `professor.enabled` copy to cover contextual tips.

## Acceptance Coverage

- **Met** — Tagged lessons surface when a matching file extension is opened: file watchers query `findContextualLessons({ fileExt })`, log the result, pin a context card, and toast the tip.
- **Met** — Dismiss keeps the tip in the Professor panel: dismissal marks the in-memory log entry as dismissed instead of removing it.
- **Met** — Agent tool returns matches: `kleron_professor_contextual_tips` returns contextual matches with confidence and reasons.
- **Met** — Low-confidence tips are suppressed: the service applies a default confidence gate, and ambient UI uses a stricter threshold.

## Files Changed

- `src/shared/professor.ts` — Contextual query, match, and tip log shared contracts
- `src/main/services/ProfessorService.ts` — Contextual scoring, confidence gating, result limiting, and approved-lesson lookup
- `src/main/ipc/professorHandlers.ts` — `professor:contextual` renderer IPC handler
- `src/preload/index.ts` / `src/preload/index.d.ts` — Typed `professorFindContextualLessons` bridge
- `src/main/adapters/http-agentic/tools/kleronTools.ts` — `kleron_professor_contextual_tips` registry tool
- `src/renderer/src/composables/useProfessorContext.ts` — Ambient editor/terminal watcher, toast, context-card, and panel-log surfacing
- `src/renderer/src/stores/professor.ts` — Contextual tip log, dedupe, dismissal, and renderer lookup action
- `src/renderer/src/components/panels/ProfessorPanel.vue` — Contextual Tips section and "Why this tip?" popover
- `src/shared/contextCards.ts`, `src/renderer/src/stores/contextCards.ts`, `src/renderer/src/components/chat/ContextCardChip.vue`, `src/renderer/src/components/chat/ContextCardPreview.vue` — `professor-tip` context-card type, label, and icon
- `src/renderer/src/App.vue` — Main app lifecycle wiring for `useProfessorContext()`
- `src/shared/settings/types.ts`, `src/shared/settings/metadata.ts`, `src/renderer/src/components/settings/SettingsProjectManagement.vue` — Updated Professor setting description

## Test Plan

- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain in unrelated markdown/chat rendering files
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [x] `npm run build` — Electron main, preload, and renderer production builds pass
- [x] Confirm implementation covers card criteria by cross-checking Professor service matching, ambient surfacing, MCP registry tool, panel logging/dismissal, and low-confidence suppression paths

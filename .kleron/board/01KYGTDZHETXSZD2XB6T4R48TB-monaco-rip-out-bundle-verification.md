---
taskId: 01KYGTDZHETXSZD2XB6T4R48TB
title: Monaco rip-out + bundle verification
status: in-review
priority: medium
labels:
  - editor
  - renderer
  - codemirror
  - cleanup
workstream: WS15
workstreamId: WS15-10
dependsOn:
  - 01KYGTBDQJZGCNMRD4ZC94M2AF
  - 01KYGTBRWVQE6DQ988HY610441
  - 01KYGTD0F83XS1PRFD3N68Y01C
  - 01KYGTCF5J3SZRPED3PQP4PB0N
  - 01KYGTDCR4F8SXM6BJ1P3GVCMS
effort: medium
order: 6
created: '2026-07-27T03:38:23.661Z'
updated: '2026-07-28T15:23:48.488Z'
---
**Agent:** _tbd_ (effort: medium) · Monaco leaves the building; prove the experiment's weight claim.

**Goal:** Zero Monaco references remain; deps removed; bundle size and startup delta recorded in the spec. The branch ends in a no-two-engines state.

### Scope
- Remove deps: `monaco-editor`, `@guolao/vue-monaco-editor`, `monaco-themes`.
- Delete `src/renderer/src/monaco.ts`, `monaco-env.ts`, and all of `src/renderer/src/monaco/` (portable modules — formatterCoordinator/prettier/biome, wikiCompletionMatching, LSP converters — must already be relocated by earlier cards; this card only deletes, never rescues).
- Sweep remaining references: `src/renderer/src/main.ts` (monaco-env import), `env.d.ts` (worker types), `App.vue`, `useSettingsSearch`, `usePreview`, `useArtifactVersionActions`, `useWikiIndex`, `WikiToolbar.vue`, `TopMenu.vue`, `SettingsAppearance.vue`, `SettingsProjectManagement.vue`, main-process `SettingsService.ts`/`settingsHandlers.ts`/`store/schema.ts` — `grep -ri monaco src/` must return zero hits (comments included).
- Update `src/renderer/src/stores/__tests__/code.multiInstance.test.ts` and any test fixtures naming monaco.
- Record in [[spec-codemirror-editor]] §8: production bundle size and cold renderer startup, before (main) vs after (branch).
- CLAUDE.md stack section: Monaco → CodeMirror wording (this branch's copy).

### Verify
- `grep -ri monaco src/ package.json` → no functional hits.
- Full smoke of every editor entry point (spec §8 list): explorer, chat diff card, chat file reference, git, kanban, wiki toolbar, settings content, review bridge, palette file+command modes.
- `npm run dev` boots clean from the main checkout ([[runs-app-from-main-checkout]]); `npm run build` succeeds.
- `npm run lint && npm run typecheck` clean.

### Lifecycle / sign-off
Final card — depends on WS15-4/5/7/8/9. Push → in-review, then the go/no-go evaluation of the whole experiment happens against this end state. Context: [[spec-codemirror-editor]].

---
taskId: 01KYGTA2Y2MHXAT1HC7A7CKRNM
title: Native theme engine + curated syntax palettes
status: in-progress
priority: high
labels:
  - editor
  - renderer
  - codemirror
  - theme
workstream: WS15
workstreamId: WS15-2
dependsOn:
  - 01KYGT9DYA0PJMV4D23CDQ3TP9
effort: high
order: 1
created: '2026-07-27T03:36:16.065Z'
updated: '2026-07-27T16:30:48.635Z'
---
**Agent:** _tbd_ (effort: high) · the "stop looking like VS Code" card — native theme engine, match-UI by default.

**Goal:** Editor chrome (background, gutter, selection, cursor, panels, tooltips) derives from Kleron's Tailwind palette automatically; syntax tokens come from 3–4 hand-designed Kleron palettes with light/dark/dim/oled variants. Shiki maps to the same palettes so chat previews match the editor.

### Scope
- `codemirror/theme/chrome.ts` — derive `EditorView.theme` from neutral/primary via `twHex` (`src/renderer/src/utils/cssColor.ts`); reuse the role mapping from `buildMatchUIColors` in `src/renderer/src/monaco.ts` as the starting point. Honor oled/dim precedence exactly as `useThemeSync` does for xterm.
- `codemirror/theme/palettes.ts` — 3–4 curated `HighlightStyle` syntax palettes (working names: default, warm, cool, high-contrast), each with light/dark/dim/oled variants, designed against Lezer highlight tags. Use the frontend-design skill for the actual palette work — these must read as designed, not defaulted.
- New settings key `editor.syntaxPalette` in `src/shared/settings/` (schema first) + control in `src/renderer/src/components/settings/SettingsEditor.vue` + palette entry (standing policy).
- Rewire `src/renderer/src/composables/useThemeSync.ts`: `syncMonacoTheme` → `syncEditorTheme` (dispatches theme-compartment reconfigure to all registered views); update `syncShikiTheme` mapping so `MONACO_TO_SHIKI` becomes palette→Shiki-theme (or custom Shiki theme JSON generated from the palettes).
- Kill-list marker: `editor.theme` + `monaco-themes` stay functional until WS15-9/10 but get no new wiring.

### Verify
- Flip primary/neutral/oled/dim in Settings → editor chrome follows live, terminal + editor + chat previews visually coherent.
- All 4 palettes × light/dark/dim/oled render readable, distinct token colors in TS, Vue SFC, markdown, JSON samples.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-1. Push → in-review. Context: [[spec-codemirror-editor]] §4 theming decision.

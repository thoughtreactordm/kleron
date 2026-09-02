---
taskId: 01KYJ74VXTZBWKZ87S4P7JVE78
title: Light Mode audit + design pass
status: in-progress
priority: medium
labels:
  - theme
  - renderer
  - appearance
workstream: WS9
workstreamId: WS9-9
effort: high
order: 0
created: '2026-07-27T16:39:50.969Z'
updated: '2026-09-02T17:19:23.628Z'
---
Light mode is **largely supported but never exposed** — the renderer is built on Nuxt UI semantic utilities throughout, so most chrome would already render light, but nothing lets a user get there and several surfaces hardcode dark.

**Goal:** Expose light mode as a real, designed appearance option and fix everything that assumes dark.

### Known dark-hardcoding (audit starting points)
- `buildMatchUIColors` in `src/renderer/src/monaco.ts` — `bg = neutral-900`, `fg = neutral-100`, no light branch. (Dies with Monaco in WS15-10; the CodeMirror replacement `codemirror/theme/chrome.ts` ships a light branch in WS15-2.)
- `buildXtermTheme` in `src/renderer/src/composables/useThemeSync.ts` — same dark-only derivation; ANSI palettes in `src/shared/settings/ansiPalettes.ts` are tuned for dark backgrounds.
- `titlebarBgHex` in `useThemeSync.ts` — always neutral-900/950/black.
- No `dark` class is ever set on `<html>`; there is no `appearance.colorMode` setting. `ArtifactMermaidView.vue`'s `onDarkSurface()` probes background luminance and falls back to `true` with the comment "the app ships dark" — that probe is the current de-facto answer and several places would need a real setting instead.
- `html.oled` / `html.dim` blocks in `src/renderer/src/assets/main.css` assume a dark base.

### Scope
- New `appearance.colorMode` setting (`system` / `light` / `dark`) — schema first, then the Appearance settings tab + palette entry (standing policy). Decide dim/oled precedence in light mode (likely: both are dark-only modifiers and get suppressed).
- Toggle the `dark` class on `<html>` from `useThemeSync` and make every derivation above branch on it.
- Design pass, not just a switch: light-mode neutral/primary shade choices, borders, elevation, and the ANSI palette set need real design attention — the dark values do not invert mechanically.
- Full surface sweep: panels, chat cards, diff cards, kanban, wiki, terminal, editor, Vue Flow tokens in `main.css`.

### Verify
- Every panel and rich chat card readable and coherent in light; no hardcoded dark leaking through.
- Editor + terminal + Shiki previews follow the mode (CodeMirror palettes already ship light variants — see WS15-2).
- `npm run lint && npm run typecheck`.

### Notes
Raised while building WS15-2 (CodeMirror native theme engine). That card ships **light/dark/dim/oled** syntax palette variants on Michael's call, with variant resolution probing the rendered surface — so CodeMirror is ready the day this card exposes the switch. Context: [[spec-codemirror-editor]].

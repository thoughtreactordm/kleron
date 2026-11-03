---
taskId: 01M6HAK2GWP5JRHMDXYXNS02ZD
title: >-
  Strip codemirror-json-schema's bundled shiki v1 from the renderer
  (settings.json hover markdown)
status: in-review
priority: low
labels:
  - dependencies
  - supply-chain
  - editor
  - bundle-size
workstream: WS16
workstreamId: WS16-27
effort: medium
order: 1
created: '2026-11-03T18:26:22.361Z'
updated: '2026-11-03T19:06:58.046Z'
---
**Goal:** Keep `codemirror-json-schema` (decision in WS16-22) but drop the shiki v1 stack it drags in. That stack is the bulk of its exclusive cost and does nothing useful in Kleron.

### Why (numbers from WS16-22, measured 2026-11-03)
- `codemirror-json-schema@0.8.1` (the latest version; upstream last published 2025-04-21) depends on `shiki@^1` and `@shikijs/markdown-it@^1`. Kleron ships `shiki@^4`, so npm nests a second copy: **12 of the library's 33 exclusive packages**.
- `dist/utils/markdown.js` runs a module-level IIFE that calls `createHighlighterCore` and dynamic-imports the vitesse-light, vitesse-dark and javascript grammars. `settingsJson.ts` is imported eagerly from `src/renderer/src/main.ts`, so that IIFE runs at **every renderer boot**. In the current build that loads `javascript-DjnaZGH-.js` (208 KB) plus two vitesse themes (~15 KB each). Those are v1 duplicates of chunks the app already ships for shiki v4.
- In an isolated esbuild measurement, the shiki and markdown stack is **~328 KB minified** out of ~460 KB total for the library. **~254 KB** of that is nested, non-deduped v1 files.
- The highlighter can't work anyway. It imports `shiki/core` with no engine and no wasm loader, so a fenced code block would hit `ShikiError: Must invoke loadWasm first`. No settings description contains a code fence (`grep '```' src/shared/settings/` returns nothing).

### Scope
1. **Bundle:** in `electron.vite.config.ts` (renderer), alias `codemirror-json-schema`'s `./utils/markdown.js` to a local shim. The shim exports `renderMarkdown(md, inline)` using the app's own `markdown-it`, with no highlighter. Confirm hover, completion detail and validation messages still render markdown, then extend `settingsJson.spec.ts` to cover it.
2. **Disk/lockfile:** once the shim makes the shiki imports unreachable, add npm `overrides` so `codemirror-json-schema > shiki` resolves to `$shiki` (v4, already installed) and `@shikijs/markdown-it` to its v4 line. Verify `npm ls shiki` shows a single version and that the 12 nested packages are gone from `package-lock.json`.
3. **Optional, measure first:** split `initSettingsJsonSchema` / `isSettingsFile` out of `settingsJson.ts` so that `main.ts` no longer pulls the whole schema library into the boot `index` chunk. `createEditor.ts` would then load `settingsJsonExtensions` lazily. Only do this if the extension can be applied asynchronously without a flash of unlinted content.
4. **Optional:** open an upstream issue/PR asking for shiki to be an optional peer dependency or lazily imported.

### Out of scope
- Swapping `/json5` → `/json`. The installed tree doesn't change, the bundle only drops 5.7 KB, and JSON5 is required because `SettingsService.stripJsonComments` makes comments legal.
- Replacing the library (see WS16-22, Q3).

### Acceptance
- No `vitesse-*` or `javascript-*` shiki v1 chunk is referenced from the renderer's `index` chunk after `npm run build`.
- `npm ls shiki` shows one version.
- Settings.json completion, hover and squiggles are unchanged in the dev app (human-verify).
- `npm run lint && npm run typecheck` and `settingsJson.spec.ts` pass.

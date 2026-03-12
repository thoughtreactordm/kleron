# Phase 2 WS1 — Monaco Editor Spike

**Branch:** `phase2/ws1-monaco-spike` → `main`

## Summary

Install Monaco Editor and wire up the minimum infrastructure needed to drop a `<VueMonacoEditor>` component into Code View. No visible UI changes — this spike establishes the package choice, loader configuration, Web Worker setup, and CSP policy so the actual editor component can be built in the next work stream.

## Changes

### 1. Package selection — `@guolao/vue-monaco-editor` + `monaco-editor`

- Added `monaco-editor@^0.55.1` (the editor itself) and `@guolao/vue-monaco-editor@^1.6.0` (Vue 3 wrapper).
- `@guolao/vue-monaco-editor` is the correct Vue 3 equivalent of `@monaco-editor/react` — it uses `@monaco-editor/loader` internally and exposes `VueMonacoEditor` and `VueMonacoDiffEditor` components.
- Note: the orchestration spec referenced `@monaco-editor/vue` which does not exist on npm; this package is the right substitute.

### 2. `monaco-env.ts` — Worker environment bootstrap

- Sets `window.MonacoEnvironment.getWorker` before Monaco's pre-bundled JS loads.
- Workers are imported via Vite's `?worker` suffix, producing `blob:` URLs at build time — no CDN or external requests.
- Covers all built-in language workers: editor (fallback), TypeScript/JavaScript, JSON, CSS/SCSS/Less, HTML/Handlebars/Razor.
- **Must be imported first** in `main.ts` (before `monaco.ts`) because Monaco's pre-bundle captures `globalThis.MonacoEnvironment` at module-parse time.

### 3. `monaco.ts` — Loader configuration

- Calls `loader.config({ monaco })` to point the AMD loader at local `node_modules` instead of the default CDN.
- Satisfies Electron's offline and CSP requirements.
- Imported in `main.ts` immediately after `monaco-env.ts`.

### 4. CSP update — `src/renderer/index.html`

- Added `worker-src blob: 'self'` — required for Monaco's blob:-URL workers.
- Added `connect-src 'self' blob:` for worker communication.

### 5. `.gitignore` additions

- `out-*` and `src/renderer/out` / `src/renderer/out-*` — suppresses Vite/electron-vite incremental build artifacts from version control.

## What's not included

- No `<VueMonacoEditor>` component in the UI yet — this is infrastructure only.
- Language server / LSP integration is out of scope for this spike.

## Test Plan

- [ ] `npm run dev` starts without errors; no CSP violations in DevTools console
- [ ] Monaco worker scripts load (check Network tab — worker requests should return 200 from local)
- [ ] No `MonacoEnvironment` undefined warnings in console
- [ ] `npm run build` produces a clean bundle with no missing-worker warnings

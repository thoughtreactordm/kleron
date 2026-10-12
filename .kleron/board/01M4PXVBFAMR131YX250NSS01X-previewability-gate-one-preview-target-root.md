---
taskId: 01M4PXVBFAMR131YX250NSS01X
title: Previewability gate + one preview target root
status: in-review
priority: high
labels:
  - main
  - preview
  - mcp
  - bug
  - agents
workstream: WS18
workstreamId: WS18-6
effort: medium
order: 151
created: '2026-10-12T02:07:45.123Z'
updated: '2026-10-12T15:07:52.946Z'
---
**Agent:** _tbd_ (effort: medium) · stop agents reaching for the preview in projects that have nothing to preview.

**Goal:** Detection classifies a folder as `web`, `unknown`, `native` or `none`. Agents are steered toward the preview, and allowed to start it, only for `web` folders or folders with a user-saved preview config. Every preview entry point (panel, palette, Kanban, agent tools) targets the same folder.

### Scope
- **Classification (D1).** Add `previewable` and `reason` to `ProjectSupport` (`src/shared/preview/preview.ts`), set by `previewSupportDetection.ts`.
  - `native` signals: the `electron`, `electron-vite`, `electron-forge` and `electron-builder` deps, `electron.vite.config.*`, `@tauri-apps/*`, `src-tauri/`. Native beats web.
  - Keep the classifier pure and unit-tested. Fixtures:
    - Kleron's own `package.json` shape → `native`
    - kleron-site (Nuxt) → `web`
    - a CLI with `"start": "node dist/index.js"` → `unknown`
    - no `package.json` → `none`
- **One target root (D4).** Move the `usePreviewRoot.ts` rule into a pure shared helper: `(pmRoot, activeRepo, defaultCwd) → root`.
  - Main wraps it with `getActiveRepoPath()` / `getPmRoot()` (`services/projectState.ts`) and the `preview.defaultCwd` setting. The renderer wraps it with its stores.
  - Replace `getCurrentProjectPath()` in `kleron-tools/preview.ts`, including `previewSessionsForProject`.
  - Route `usePreviewCommands.ts` (start, stop, reload, switch-config, auto-start) and the `KanbanCardPopover.vue` start through `resolvePreviewRoot`.
- **Start gate (D2).** `kleron_preview_start` runs only when the target root has a saved preview config (`PreviewConfigService`) or `previewable === 'web'`.
  - Otherwise return an `isError` result naming the classification and reason, plus "the user can configure a preview command in Settings → Preview".
  - When a saved config exists, use its command, cwd and env, not the detected `devCommand`. Today the agent path appears to ignore config: confirm this first.
- **`kleron_preview_status`** adds `previewable`, `reason`, `framework`, `hasConfig` and `root`.
- **Steer (D3).** `ClaudeStreamSession.ts` adds `PREVIEW_GUIDANCE` only when the target root is `web` or has a saved config. Detection is fs-only, but keep it cheap on the spawn path (cache per root if it measures slow).
- **Tool descriptions.** Say "web app (dev server)" explicitly on start, status and screenshot; non-Claude brands follow descriptions, not the steer. Drop the `kleron_preview_scroll` mention in `gate.ts:50`.

### Verify
- **kleron folder active:** no preview steer in the spawned session's system prompt. `kleron_preview_start` refuses with `native` and a reason, and nothing is spawned.
- **kleron-site active:** the steer is present, and start runs `nuxt dev` in kleron-site, not kleron.
- **`preview.defaultCwd: pmRoot`:** the agent and the panel both target the PM root.
- Palette **Start** and the panel's **Play** bind the same session.
- Unit tests for the classifier and the resolver.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] §2.1, decisions D1–D4, findings A1–A8.

### Lifecycle / sign-off
No deps. Parallel-safe with WS18-9, which is renderer panel only. Touches `kleron-tools/preview.ts` and `ClaudeStreamSession.ts`, so it blocks WS18-7. Branch `ws18/previewability-gate`.

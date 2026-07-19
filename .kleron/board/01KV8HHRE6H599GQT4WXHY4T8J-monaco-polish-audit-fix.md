---
taskId: 01KV8HHRE6H599GQT4WXHY4T8J
title: Monaco polish (audit + fix)
status: backlog
priority: medium
labels:
  - editor
  - renderer
  - monaco
workstream: WS8
workstreamId: WS8-1
effort: high
order: 1
created: '2026-06-16T15:42:09.350Z'
updated: '2026-06-16T15:42:09.350Z'
---
**Agent:** _tbd_ (effort: high) · comprehensive audit & hardening of Monaco language features, editor polish.

**Goal:** Audit + fix three known pain points: **(1)** IntelliSense/language completions feel spotty for TS/JS (language service scope; plugin loading), **(2)** find/replace breadth/UX, **(3)** breadcrumbs/sticky-scroll visibility. Target: VS Code parity for basic navigation.

### Scope
- **IntelliSense:** `src/renderer/src/monaco/tsConfig.ts` — verify TS language service init + plugins registered; check project `tsconfig.json` wired to the worker. `src/renderer/src/monaco/modelRegistry.ts` — audit model lifecycle (closed models leaving stale language-service state?).
- **Find/Replace:** `src/renderer/src/components/code/CodeTab.vue:301-303` — audit search widget behavior (selection → pre-populate, case/regex/whole-word toggles).
- **Breadcrumbs/Sticky-Scroll:** `src/renderer/src/components/code/CodeTab.vue:138-195` — inspect `monacoOptions.stickyScroll` + breadcrumb rendering; verify not clipped/occluded.
- Walk the Monaco code for TODO/FIXME on editor features.

### Verify
- TS file: param hints, dot-completion, smooth symbol completions (no lag >500ms).
- Find widget: select → Ctrl+F pre-fills; Ctrl+H replace; toggles work.
- Nested file: breadcrumbs visible + sticky-scroll reveals context.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Unblocks split view (5a). No hard blocker. Push → in-review. Context: [[pre-1-0-backlog-triage]].

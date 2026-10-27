---
taskId: 01M5XAZXX4P19KB11R6Z6YFG7B
title: >-
  Rename components/TerminalPanel.vue to clear the unplugin-vue-components name
  conflict
status: triage
priority: low
labels:
  - cleanup
  - terminal
  - build-warning
triageKind: suggestion
workstream: WS16
workstreamId: WS16-26
order: 13
created: '2026-10-27T00:08:34.978Z'
updated: '2026-10-27T00:08:34.978Z'
---
Found reading dev logs (2026-10-26).

### Symptoms
Every dev start logs:

```
[unplugin-vue-components] component "TerminalPanel"(src/renderer/src/components/panels/TerminalPanel.vue) has naming conflicts with other components, ignored.
```

### Cause
Nuxt UI's Vite plugin runs unplugin-vue-components over `src/renderer/src/components/**` with `directoryAsNamespace: false`, so two files claim the name `TerminalPanel`:

- `src/renderer/src/components/TerminalPanel.vue`: the pane inside a terminal group. It wins auto-import (`src/renderer/components.d.ts`).
- `src/renderer/src/components/panels/TerminalPanel.vue`: the Dockview panel. It is ignored.

Nothing resolves wrong today. The only `<TerminalPanel>` tag (`TerminalPaneGroup.vue:63`) imports the pane explicitly (`:107`), and the dock panel is only used through explicit imports (`layout/PanelHost.vue:25`, `layout/PopoutShell.vue:88`). But a future bare `<TerminalPanel>` tag would silently bind to the pane, not the panel.

### Fix
Rename `components/TerminalPanel.vue` to `TerminalPane.vue`, which matches `TerminalPaneGroup`, and update the import and tag in `TerminalPaneGroup.vue`. Do not exclude directories from the scan: that would drop every other auto-imported component under them.

### Acceptance
- [ ] `npm run dev` no longer logs the naming-conflict warning.
- [ ] Terminal panes and popout terminals still render. `npm run lint && npm run typecheck` pass.

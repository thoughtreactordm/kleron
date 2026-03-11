# Phase 0 scaffold — project standup + manual layout

## Summary

This PR delivers the complete Phase 0 scaffold for AllUrBase: a functional
Electron + Vue 3 IDE shell with all the structural pieces in place for Phase 1
agent work to begin.

- **Pinia store + TypeScript data shapes** — `Project`, `FileNode`, and
  `RecentProject` types established; app-wide store tracking current project,
  explorer visibility, terminal panel state, and panel height.
- **IPC bridges** — `dialog:openFolder`, `fs:readDirectory`, and
  `window:setTitle` handlers in the main process; all exposed through the
  preload context bridge with typed declarations.
- **Router + nav guard** — Vue Router with three main routes (`/`, `/chat`,
  `/code`), a welcome route, and a settings route. Nav guard redirects to
  `/welcome` when no project is open.
- **Welcome screen** — Open Folder and New Project actions call the IPC
  bridge and transition into the project view.
- **App layout** — Fixed full-viewport layout using `UDashboardGroup` /
  `UDashboardPanel`. Left sidebar for the file explorer, center column with
  router view above and terminal panel below, vertical resize handle on the
  terminal panel (clamped 120–500 px).
- **File Explorer** — Fully implemented sidebar with recursive lazy-load
  `FileTreeNode`, file-type icons, project path display, and an Insights mode
  placeholder. `Ctrl+Shift+E` / `Ctrl+B` both toggle the panel.
- **Terminal panel** — Scaffolded chrome (tab strip, close button); xterm
  integration deferred to Phase 1. `Ctrl+\`` toggles the panel.
- **Top menu bar** — All menu bar items wired to real actions (File > Open,
  View > toggle explorer/terminal, Settings, etc.). Mode tabs (SPEC / CHAT /
  CODE) hidden on welcome and settings routes. `Ctrl+,` toggles Settings.
  Keyboard shortcut hints (`kbds`) displayed inline in all wired dropdown items.
- **Settings view** — Two-column layout with five sections (General,
  Appearance, Agents, MCP, Keyboard Shortcuts); section content deferred to
  Phase 1.
- **Window title** — Native title updates to the open project folder name via
  the `window:setTitle` IPC bridge.
- **Tooling** — `path-browserify` added for renderer-side path parsing;
  `semver` override; vite `optimizeDeps` pre-bundling to silence cold-start
  warnings; ESLint `no-undef` disabled (covered by TypeScript); VSCode
  launch/settings/extension recommendations committed.

## Commits

| Commit    | Task  | Description                                                        |
| --------- | ----- | ------------------------------------------------------------------ |
| `994af9d` | P0-1  | Pinia store setup                                                  |
| `5171712` | P0-2  | TypeScript data shapes (FileNode, Project, RecentProject)          |
| `92cdff3` | P0-3  | IPC bridge for `dialog:openFolder`                                 |
| `a1a230d` | P0-4  | IPC bridge for `fs:readDirectory`                                  |
| `53dc766` | P0-5  | Router refactor + nav guard + Welcome/Settings stubs               |
| `8bad33b` | P0-6  | Welcome screen with Open Folder flow                               |
| `2101aa5` | P0-7  | App.vue layout restructure + FileExplorer/TerminalPanel stubs      |
| `0de771a` | P0-8  | FileExplorer and file tree implementation                          |
| `9201274` | P0-9  | TerminalPanel scaffold                                             |
| `5616646` | P0-10 | TopMenu — functional File/Edit/View/Go menus                       |
| `2af5e26` | P0-11 | Settings view scaffold                                             |
| `a093e90` | P0-12 | `window:setTitle` IPC bridge                                       |
| `c0f44ad` | P0-13 | App layout polish + resizable terminal panel                       |
| `401f082` | —     | Tooling: vite optimizeDeps, eslint, path-browserify, VSCode config |
| `c73e5b3` | —     | Remove Home.vue — superseded by Welcome and Spec views             |
| `61a4ff4` | —     | gitignore: add `*.tsbuildinfo` and `.claude/settings.local.json`   |
| `2e9ee19` | —     | fix: move explorer shortcuts to App.vue; add Ctrl+Shift+E          |
| `b7e8e30` | —     | feat: keyboard shortcuts — Ctrl+O, Ctrl+Shift+N, kbds in menus     |
| `7b69268` | —     | fix: show Ctrl+Shift+E for File Explorer; widen dropdown to w-56   |

## Test plan

- [ ] `npm run dev` launches the Electron window at 1440×920 with title "allUrBase"
- [ ] Welcome screen appears on first launch (no project open)
- [ ] File > Open / "Open Folder" button opens the native folder picker and
      loads the project into the file explorer
- [ ] File explorer shows the project tree; clicking a directory lazy-loads its
      children; file icons vary by extension
- [ ] `Ctrl+Shift+E` and `Ctrl+B` both toggle the file explorer sidebar
- [ ] `Ctrl+\`` toggles the terminal panel; drag handle resizes it
- [ ] `Ctrl+O` and `Ctrl+Shift+N` open the native folder picker
- [ ] Mode tabs (SPEC / CHAT / CODE) appear only when a project is open
- [ ] `Ctrl+,` toggles the Settings view (navigates there and back); gear
      icon and back arrow also work
- [ ] Dropdown menu items show keyboard shortcut badges (kbds) aligned right
- [ ] Settings sections switch correctly in the sidebar nav
- [ ] View menu checkmarks reflect explorer/terminal open state
- [ ] Window title updates to the open project folder name
- [ ] `npm run lint` passes with no errors
- [ ] `npm run typecheck` passes with no errors

## Phase 1 prerequisites satisfied

- IPC surface defined for file system and dialog operations
- Store shape stable enough for chat agent and terminal integration
- Router routes reserved for `/`, `/chat`, `/code`
- TerminalPanel chrome ready for xterm.js drop-in

# Directory Structure

## Layout

```
allurbase/
├── src/
│   ├── main/                    # Electron main process
│   │   ├── index.ts             # Entry point — BrowserWindow creation, app lifecycle
│   │   ├── env.d.ts
│   │   ├── git/
│   │   │   └── gitService.ts    # Git operations (status, diff, log, stage, commit)
│   │   ├── ipc/
│   │   │   ├── gitHandlers.ts   # IPC handlers for git operations
│   │   │   ├── settingsHandlers.ts  # IPC handlers for settings read/write
│   │   │   └── storeHandlers.ts     # IPC handlers for electron-store
│   │   ├── services/
│   │   │   └── SettingsService.ts   # settings.json read/write/watch
│   │   └── store/
│   │       ├── index.ts         # electron-store instance
│   │       └── schema.ts        # electron-store schema
│   │
│   ├── preload/                 # Contextbridge preload
│   │   ├── index.ts             # exposes window.api to renderer
│   │   └── index.d.ts           # TypeScript types for window.api
│   │
│   ├── renderer/                # Vue 3 SPA (renderer process)
│   │   ├── index.html
│   │   ├── auto-imports.d.ts    # unplugin-auto-import generated types
│   │   ├── components.d.ts      # unplugin-vue-components generated types
│   │   └── src/
│   │       ├── main.ts          # Vue app bootstrap (createApp, plugins, mount)
│   │       ├── App.vue          # Root component — layout shell (sidebar, main, terminal)
│   │       ├── router.ts        # Vue Router routes
│   │       ├── monaco.ts        # Monaco editor factory/configuration
│   │       ├── monaco-env.ts    # Monaco web worker environment setup
│   │       ├── reviewBridgeHandler.ts  # Review agent output bridge
│   │       ├── assets/
│   │       │   ├── main.css     # Global CSS / Tailwind base
│   │       │   └── app_icon.png
│   │       ├── components/      # Shared/layout components
│   │       │   ├── FileExplorer.vue
│   │       │   ├── FileTreeNode.vue
│   │       │   ├── TerminalPanel.vue
│   │       │   ├── TerminalTab.vue
│   │       │   ├── Timeline.vue
│   │       │   ├── TopMenu.vue
│   │       │   ├── SpecToolbar.vue
│   │       │   ├── KeyboardShortcutsSettings.vue
│   │       │   ├── code/
│   │       │   │   └── CodeTab.vue
│   │       │   ├── layout/
│   │       │   │   └── BottomBar.vue
│   │       │   └── review/
│   │       │       └── ReviewTab.vue
│   │       ├── composables/     # Reusable Vue composables
│   │       │   ├── useAgentConfig.ts
│   │       │   ├── useCommandRegistry.ts
│   │       │   ├── useDialog.ts
│   │       │   ├── useEditorMenuItems.ts
│   │       │   ├── useFileOpen.ts
│   │       │   ├── useFileSystem.ts
│   │       │   ├── useKickoff.ts
│   │       │   ├── useReviewBridge.ts
│   │       │   ├── useShortcuts.ts
│   │       │   ├── useSpecFiles.ts
│   │       │   └── useThemeSync.ts
│   │       ├── stores/          # Pinia stores
│   │       │   ├── app.ts       # Project open/close, sidebar/terminal panel state
│   │       │   ├── chat.ts      # Chat agent messages and state
│   │       │   ├── code.ts      # Code editor tabs, active file
│   │       │   ├── git.ts       # Git status, staged/unstaged files
│   │       │   ├── reviewStore.ts
│   │       │   ├── settings.ts  # Settings (Pinia) — source: SettingsService via IPC
│   │       │   ├── spec.ts      # Spec editor state
│   │       │   ├── terminal.ts  # Terminal tabs, PTY sessions
│   │       │   └── timeline.ts  # Agent activity timeline events
│   │       ├── types/           # TypeScript domain types
│   │       │   ├── index.ts     # Re-exports
│   │       │   ├── agent.ts
│   │       │   ├── chat.ts
│   │       │   ├── code.ts
│   │       │   ├── fs.ts
│   │       │   ├── git.ts
│   │       │   ├── project.ts
│   │       │   ├── review.ts
│   │       │   ├── spec.ts
│   │       │   ├── terminal.ts
│   │       │   └── timeline.ts
│   │       ├── utils/
│   │       │   ├── cssColor.ts        # Color manipulation for theming
│   │       │   ├── languageFromExt.ts # File extension → Monaco language
│   │       │   └── stdoutParser.ts    # Agent stdout stream parsing
│   │       └── views/           # Route-level view components
│   │           ├── Chat.vue
│   │           ├── CodeView.vue
│   │           ├── ReviewView.vue
│   │           ├── Settings.vue
│   │           ├── Spec.vue
│   │           ├── VersionControl.vue
│   │           └── Welcome.vue
│   │
│   └── shared/                  # Cross-process shared code (main + renderer)
│       ├── commands.ts          # Command registry seed (COMMAND_SEED, Command type)
│       ├── menuSchema.ts        # App menu schema
│       ├── shortcuts.ts         # Keyboard shortcut definitions
│       └── settings/
│           ├── index.ts         # Settings module re-export
│           ├── schema.ts        # Settings schema (source of truth for all keys)
│           └── ansiPalettes.ts  # Terminal ANSI color palette definitions
│
├── electron.vite.config.ts      # electron-vite build configuration
├── tsconfig.json                # Root TypeScript config (references)
├── eslint.config.mjs            # ESLint flat config
├── package.json
└── .planning/                   # GSD planning artifacts (not shipped)
    └── codebase/                # This directory
```

## Key Locations

| What                  | Where                                             |
| --------------------- | ------------------------------------------------- |
| App entry (main)      | `src/main/index.ts`                               |
| App entry (renderer)  | `src/renderer/src/main.ts`                        |
| Root Vue component    | `src/renderer/src/App.vue`                        |
| Vue routes            | `src/renderer/src/router.ts`                      |
| IPC surface (preload) | `src/preload/index.ts` + `src/preload/index.d.ts` |
| Settings schema       | `src/shared/settings/schema.ts`                   |
| Command definitions   | `src/shared/commands.ts`                          |
| Pinia stores          | `src/renderer/src/stores/`                        |
| Vue composables       | `src/renderer/src/composables/`                   |
| Domain types          | `src/renderer/src/types/`                         |
| Build config          | `electron.vite.config.ts`                         |

## Naming Conventions

- **Vue components**: `PascalCase.vue`
- **Composables**: `useCamelCase.ts`
- **Stores**: `camelCase.ts` (exported as `use{Name}Store`)
- **Types**: `camelCase.ts` (domain-named, e.g., `git.ts`, `terminal.ts`)
- **IPC handler files**: `{domain}Handlers.ts`
- **Views** (route-level): `PascalCase.vue` in `views/`
- **Shared code**: `camelCase.ts` in `src/shared/`
- **Path alias**: `@shared/` → `src/shared/` (configured in tsconfig + electron-vite)
